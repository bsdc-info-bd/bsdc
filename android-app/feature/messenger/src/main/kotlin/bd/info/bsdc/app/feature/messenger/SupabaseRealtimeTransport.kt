package bd.info.bsdc.app.feature.messenger

import bd.info.bsdc.app.core.network.BsdcHttpClientFactory
import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

private fun JsonObject?.string(key: String): String? =
    (this?.get(key) as? JsonPrimitive)?.contentOrNull

/**
 * Native Phoenix Channels WebSocket transport for Supabase Realtime (`realtime/v1/websocket`).
 * Streams Postgres change notifications (`messages`, `message_reactions`, `message_receipts`,
 * `message_pins`, `conversation_members`) and ephemeral `typing` broadcasts with automatic
 * heartbeat and backoff reconnection. Falls back cleanly to polling when offline.
 */
class SupabaseRealtimeTransport(
    private val okHttpClient: OkHttpClient,
    private val supabase: SupabaseRestClient,
) {
    private val json = BsdcHttpClientFactory.sharedJson
    private val refSeq = AtomicLong(1L)

    interface ThreadListener {
        fun onMessageChange()
        fun onMetaChange()
        fun onMembersChange()
        fun onTypingUsers(uids: List<String>)
        fun onPresenceUsers(uids: List<String>) {}
        fun onStatusChanged(status: LiveChannelStatus)
    }

    interface InboxListener {
        fun onInboxActivity()
        fun onStatusChanged(status: LiveChannelStatus)
    }

    data class LiveNotificationRecord(
        val id: String,
        val kind: String,
        val url: String,
        val body: String,
        val read: Boolean,
    )

    interface NotificationStreamListener {
        fun onNotificationChange()
        fun onNotificationInserted(record: LiveNotificationRecord) {}
        fun onStatusChanged(status: LiveChannelStatus)
    }

    interface ChannelHandle {
        fun signalTyping(typing: Boolean)
        fun close()
    }

    fun joinThread(
        conversationId: String,
        viewerUid: String,
        listener: ThreadListener,
    ): ChannelHandle {
        val config = supabase.backendConfig
        if (!config.isSupabaseConfigured) {
            listener.onStatusChanged(LiveChannelStatus.OFFLINE)
            return object : ChannelHandle {
                override fun signalTyping(typing: Boolean) {}
                override fun close() {}
            }
        }

        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val topic = RealtimeFrameProtocol.conversationTopic(conversationId)
        val typingSignals = ConcurrentHashMap<String, Long>()
        val presenceUsers = ConcurrentHashMap<String, Long>()
        var socket: WebSocket? = null
        var heartbeatJob: Job? = null
        var sweepJob: Job? = null
        var reconnectAttempt = 0
        var reconnectScheduled = false
        var socketGeneration = 0L
        var activeJoinRef: String? = null
        var typingActive = false
        var lastTypingSignalAt = 0L
        var closed = false

        fun emitTypers() {
            val now = System.currentTimeMillis()
            typingSignals.entries.removeIf { now - it.value >= 6_000L }
            val active = typingSignals.keys
                .filter { it != viewerUid }
                .sorted()
            listener.onTypingUsers(active)
        }

        fun clearEphemeralState() {
            typingSignals.clear()
            presenceUsers.clear()
            typingActive = false
            listener.onTypingUsers(emptyList())
            listener.onPresenceUsers(emptyList())
        }

        fun sendJson(ws: WebSocket?, obj: JsonObject) {
            ws?.send(obj.toString())
        }

        fun updatePresence(payload: JsonObject?, diff: Boolean) {
            val updated = if (diff) {
                RealtimePresenceProtocol.applyDiff(presenceUsers.keys.toSet(), payload)
            } else {
                RealtimePresenceProtocol.decodeState(payload) ?: return
            }
            val present = updated.filter { it != viewerUid }.toSet()
            presenceUsers.keys.retainAll(present)
            present.forEach { presenceUsers[it] = System.currentTimeMillis() }
            listener.onPresenceUsers(presenceUsers.keys.sorted())
        }

        fun sendPresenceTrack(ws: WebSocket?, joinRef: String?) {
            if (ws == null || joinRef == null) return
            val msg = buildJsonObject {
                put("topic", topic)
                put("event", "presence")
                put("ref", refSeq.getAndIncrement().toString())
                put("join_ref", joinRef)
                putJsonObject("payload") {
                    put("type", "presence")
                    put("event", "track")
                    putJsonObject("payload") {
                        put("uid", viewerUid)
                        put("at", System.currentTimeMillis())
                    }
                }
            }
            sendJson(ws, msg)
        }

        // Assigned before the first connect so socket callbacks always use one reconnect scheduler.
        var scheduleReconnect: (LiveChannelStatus) -> Unit = {}

        fun connect() {
            if (closed) return
            // Invalidate callbacks from the previous socket before cancelling it. This prevents
            // an old onClosed/onFailure pair from opening a second, concurrent connection.
            val generation = ++socketGeneration
            val joinRef = refSeq.getAndIncrement().toString()
            heartbeatJob?.cancel()
            socket?.cancel()
            socket = null
            activeJoinRef = null
            clearEphemeralState()
            listener.onStatusChanged(
                if (reconnectAttempt == 0) LiveChannelStatus.CONNECTING else LiveChannelStatus.RECONNECTING
            )
            scope.launch {
                if (closed || generation != socketGeneration) return@launch
                val token = runCatching { supabase.currentToken() }.getOrNull().orEmpty()
                if (closed || generation != socketGeneration) return@launch
                val wsBase = config.supabaseUrl.trim().trimEnd('/')
                    .replaceFirst("https://", "wss://")
                    .replaceFirst("http://", "ws://")
                val wsUrl = "$wsBase/realtime/v1/websocket?apikey=${config.supabasePublishableKey}&vsn=1.0.0"

                val req = Request.Builder().url(wsUrl).build()
                socket = okHttpClient.newWebSocket(
                    req,
                    object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            if (closed || generation != socketGeneration) {
                                webSocket.close(1000, "closed")
                                return
                            }
                            clearEphemeralState()
                            val joinPayload = buildJsonObject {
                                put("topic", topic)
                                put("event", "phx_join")
                                put("ref", joinRef)
                                put("join_ref", joinRef)
                                putJsonObject("payload") {
                                    if (token.isNotBlank()) put("access_token", token)
                                    putJsonObject("config") {
                                        put("private", true)
                                            putJsonObject("broadcast") {
                                                put("ack", false)
                                                put("self", false)
                                            }
                                            putJsonObject("presence") {
                                                put("key", viewerUid)
                                                put("enabled", true)
                                            }
                                        putJsonArray("postgres_changes") {
                                            add(buildJsonObject {
                                                put("event", "*")
                                                put("schema", "public")
                                                put("table", "messages")
                                                put("filter", "conversation_id=eq.$conversationId")
                                            })
                                            add(buildJsonObject {
                                                put("event", "*")
                                                put("schema", "public")
                                                put("table", "message_reactions")
                                            })
                                            add(buildJsonObject {
                                                put("event", "*")
                                                put("schema", "public")
                                                put("table", "message_receipts")
                                            })
                                            add(buildJsonObject {
                                                put("event", "*")
                                                put("schema", "public")
                                                put("table", "message_pins")
                                            })
                                            add(buildJsonObject {
                                                put("event", "*")
                                                put("schema", "public")
                                                put("table", "conversation_members")
                                                put("filter", "conversation_id=eq.$conversationId")
                                            })
                                        }
                                    }
                                }
                            }
                            sendJson(webSocket, joinPayload)
                            scope.launch {
                                delay(10_000L)
                                if (closed || generation != socketGeneration || reconnectScheduled ||
                                    activeJoinRef != null
                                ) return@launch
                                scheduleReconnect(LiveChannelStatus.OFFLINE)
                            }

                            heartbeatJob?.cancel()
                            heartbeatJob = scope.launch {
                                while (isActive && !closed && generation == socketGeneration) {
                                    delay(25_000L)
                                    if (closed || generation != socketGeneration) return@launch
                                    val hb = buildJsonObject {
                                        put("topic", "phoenix")
                                        put("event", "heartbeat")
                                        put("ref", refSeq.getAndIncrement().toString())
                                        putJsonObject("payload") {}
                                    }
                                    sendJson(webSocket, hb)
                                }
                            }
                        }

                        override fun onMessage(webSocket: WebSocket, text: String) {
                            if (closed || generation != socketGeneration) return
                            val root = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
                                ?: return
                            if (!RealtimeFrameProtocol.hasTopic(root, topic)) return
                            val event = RealtimeFrameProtocol.string(root, "event").orEmpty()
                            val payload = root["payload"] as? JsonObject

                            when (event) {
                                "phx_reply" -> {
                                    val reply = RealtimeFrameProtocol.reply(root)
                                    if (reply != null && reply.topic == topic && reply.ref == joinRef) {
                                        when (reply.status) {
                                            "ok" -> {
                                                reconnectAttempt = 0
                                                reconnectScheduled = false
                                                activeJoinRef = joinRef
                                                listener.onStatusChanged(LiveChannelStatus.LIVE)
                                                sendPresenceTrack(webSocket, joinRef)
                                            }
                                            "error" -> scheduleReconnect(LiveChannelStatus.OFFLINE)
                                        }
                                    }
                                }
                                "phx_close", "phx_error" -> scheduleReconnect(LiveChannelStatus.RECONNECTING)
                                "presence_state" -> updatePresence(payload, diff = false)
                                "presence_diff" -> updatePresence(payload, diff = true)
                                "presence" -> {
                                    val presenceEvent = payload.string("event")
                                    val isDiff = presenceEvent == "diff" ||
                                        payload?.containsKey("joins") == true ||
                                        payload?.containsKey("leaves") == true
                                    updatePresence(payload, diff = isDiff)
                                }
                                "postgres_changes" -> {
                                    val dataObj = payload?.get("data") as? JsonObject
                                    val table = dataObj.string("table").orEmpty()
                                    when (table) {
                                        "messages" -> listener.onMessageChange()
                                        "conversation_members" -> listener.onMembersChange()
                                        else -> listener.onMetaChange()
                                    }
                                }
                                "broadcast" -> {
                                    val bEvent = payload.string("event")
                                    if (bEvent == "typing") {
                                        val inner = payload?.get("payload") as? JsonObject
                                        val who = inner.string("uid")
                                        val now = System.currentTimeMillis()
                                        val at = (inner?.get("at") as? JsonPrimitive)?.longOrNull ?: now
                                        if (!who.isNullOrBlank() && who != viewerUid) {
                                            if (at <= 0L) {
                                                typingSignals.remove(who)
                                            } else {
                                                // A bad peer clock must not make a typer live forever.
                                                typingSignals[who] = if (at > now + 5_000L) now else at
                                            }
                                            emitTypers()
                                        }
                                    }
                                }
                            }
                        }

                        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                            if (closed || generation != socketGeneration) return
                            heartbeatJob?.cancel()
                            if (socket === webSocket) {
                                socket = null
                                activeJoinRef = null
                            }
                            scheduleReconnect(LiveChannelStatus.OFFLINE)
                        }

                        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                            if (closed || generation != socketGeneration) return
                            heartbeatJob?.cancel()
                            if (socket === webSocket) {
                                socket = null
                                activeJoinRef = null
                            }
                            scheduleReconnect(LiveChannelStatus.RECONNECTING)
                        }
                    },
                )
            }
        }

        scheduleReconnect = { status ->
            if (!closed && !reconnectScheduled) {
                reconnectScheduled = true
                heartbeatJob?.cancel()
                socket?.cancel()
                socket = null
                activeJoinRef = null
                reconnectAttempt++
                val scheduledGeneration = socketGeneration
                clearEphemeralState()
                listener.onStatusChanged(status)
                val backoff = (2_000L * reconnectAttempt).coerceAtMost(30_000L)
                scope.launch {
                    delay(backoff)
                    if (closed || scheduledGeneration != socketGeneration || !reconnectScheduled) return@launch
                    reconnectScheduled = false
                    connect()
                }
            }
        }

        sweepJob = scope.launch {
            while (isActive && !closed) {
                delay(1_500L)
                emitTypers()
            }
        }
        connect()

        return object : ChannelHandle {
            override fun signalTyping(typing: Boolean) {
                if (closed) return
                val now = System.currentTimeMillis()
                // Do not turn every keystroke into a socket frame. A final stop frame is always
                // sent when a typing session was active; offline closes simply drop the indicator.
                if (typing && typingActive && now - lastTypingSignalAt < 750L) return
                if (!typing && !typingActive) return
                typingActive = typing
                lastTypingSignalAt = now
                val currentSocket = socket ?: return
                val joinRef = activeJoinRef ?: return
                val msg = buildJsonObject {
                    put("topic", topic)
                    put("event", "broadcast")
                    put("ref", refSeq.getAndIncrement().toString())
                    put("join_ref", joinRef)
                    putJsonObject("payload") {
                        put("type", "broadcast")
                        put("event", "typing")
                        putJsonObject("payload") {
                            put("uid", viewerUid)
                            put("at", if (typing) now else 0L)
                        }
                    }
                }
                sendJson(currentSocket, msg)
            }

            override fun close() {
                closed = true
                socketGeneration++
                activeJoinRef = null
                heartbeatJob?.cancel()
                sweepJob?.cancel()
                scope.cancel()
                clearEphemeralState()
                val currentSocket = socket
                socket = null
                currentSocket?.close(1000, "screen closed")
            }
        }
    }

    fun joinInbox(viewerUid: String, listener: InboxListener): () -> Unit {
        val config = supabase.backendConfig
        if (!config.isSupabaseConfigured) {
            listener.onStatusChanged(LiveChannelStatus.OFFLINE)
            return {}
        }

        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val topic = RealtimeFrameProtocol.inboxTopic(viewerUid)
        var socket: WebSocket? = null
        var heartbeatJob: Job? = null
        var reconnectAttempt = 0
        var closed = false
        var joinRef: String? = null
        var socketGeneration = 0L
        var reconnectScheduled = false

        fun connect() {
            if (closed) return
            val generation = ++socketGeneration
            joinRef = refSeq.getAndIncrement().toString()
            heartbeatJob?.cancel()
            socket?.cancel()
            socket = null
            listener.onStatusChanged(
                if (reconnectAttempt == 0) LiveChannelStatus.CONNECTING else LiveChannelStatus.RECONNECTING
            )
            scope.launch {
                if (closed || generation != socketGeneration) return@launch
                val token = runCatching { supabase.currentToken() }.getOrNull().orEmpty()
                val wsBase = config.supabaseUrl.trim().trimEnd('/')
                    .replaceFirst("https://", "wss://")
                    .replaceFirst("http://", "ws://")
                val wsUrl = "$wsBase/realtime/v1/websocket?apikey=${config.supabasePublishableKey}&vsn=1.0.0"

                fun scheduleReconnect(status: LiveChannelStatus) {
                    if (closed || generation != socketGeneration || reconnectScheduled) return
                    reconnectScheduled = true
                    heartbeatJob?.cancel()
                    socket?.cancel()
                    socket = null
                    joinRef = null
                    listener.onStatusChanged(status)
                    reconnectAttempt++
                    val backoff = (2_000L * reconnectAttempt).coerceAtMost(30_000L)
                    scope.launch {
                        delay(backoff)
                        if (closed || generation != socketGeneration || !reconnectScheduled) return@launch
                        reconnectScheduled = false
                        connect()
                    }
                }

                socket = okHttpClient.newWebSocket(
                    Request.Builder().url(wsUrl).build(),
                    object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            if (closed || generation != socketGeneration) {
                                webSocket.close(1000, "closed")
                                return
                            }
                            val sentJoinRef = joinRef ?: refSeq.getAndIncrement().toString().also { joinRef = it }
                            val join = buildJsonObject {
                                put("topic", topic)
                                put("event", "phx_join")
                                put("ref", sentJoinRef)
                                put("join_ref", sentJoinRef)
                                putJsonObject("payload") {
                                    if (token.isNotBlank()) put("access_token", token)
                                    putJsonObject("config") {
                                        put("private", true)
                                        putJsonArray("postgres_changes") {
                                            add(buildJsonObject {
                                                put("event", "INSERT")
                                                put("schema", "public")
                                                put("table", "messages")
                                            })
                                            add(buildJsonObject {
                                                put("event", "*")
                                                put("schema", "public")
                                                put("table", "conversations")
                                            })
                                            add(buildJsonObject {
                                                put("event", "*")
                                                put("schema", "public")
                                                put("table", "conversation_members")
                                                put("filter", "uid=eq.$viewerUid")
                                            })
                                        }
                                    }
                                }
                            }
                            webSocket.send(join.toString())
                            scope.launch {
                                delay(10_000L)
                                if (closed || generation != socketGeneration || reconnectScheduled ||
                                    joinRef == null
                                ) return@launch
                                scheduleReconnect(LiveChannelStatus.OFFLINE)
                            }

                            heartbeatJob?.cancel()
                            heartbeatJob = scope.launch {
                                while (isActive && !closed && generation == socketGeneration) {
                                    delay(25_000L)
                                    if (closed || generation != socketGeneration) return@launch
                                    val hb = buildJsonObject {
                                        put("topic", "phoenix")
                                        put("event", "heartbeat")
                                        put("ref", refSeq.getAndIncrement().toString())
                                        putJsonObject("payload") {}
                                    }
                                    webSocket.send(hb.toString())
                                }
                            }
                        }

                        override fun onMessage(webSocket: WebSocket, text: String) {
                            if (closed || generation != socketGeneration) return
                            val root = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
                                ?: return
                            if (!RealtimeFrameProtocol.hasTopic(root, topic)) return
                            val event = RealtimeFrameProtocol.string(root, "event").orEmpty()
                            val reply = RealtimeFrameProtocol.reply(root)
                            if (reply != null) {
                                if (joinRef != null && reply.topic == topic && reply.ref == joinRef) {
                                    when (reply.status) {
                                        "ok" -> {
                                            reconnectAttempt = 0
                                            reconnectScheduled = false
                                            joinRef = null
                                            listener.onStatusChanged(LiveChannelStatus.LIVE)
                                        }
                                        "error" -> scheduleReconnect(LiveChannelStatus.OFFLINE)
                                    }
                                }
                            } else if (event == "postgres_changes") {
                                listener.onInboxActivity()
                            }
                        }

                        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                            scheduleReconnect(LiveChannelStatus.OFFLINE)
                        }

                        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                            scheduleReconnect(LiveChannelStatus.RECONNECTING)
                        }
                    },
                )
            }
        }

        connect()
        return {
            closed = true
            socketGeneration++
            heartbeatJob?.cancel()
            scope.cancel()
            socket?.close(1000, "closed")
            socket = null
        }
    }

    /**
     * Subscribes to Supabase Realtime `public.notifications` changes for `viewerUid`,
     * automatically refreshing Firebase JWT tokens and reconnecting on socket drops.
     */
    fun joinNotificationStream(
        viewerUid: String,
        listener: NotificationStreamListener,
    ): () -> Unit {
        val config = supabase.backendConfig
        if (!config.isSupabaseConfigured) {
            listener.onStatusChanged(LiveChannelStatus.OFFLINE)
            return {}
        }

        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val topic = RealtimeFrameProtocol.notificationsTopic(viewerUid)
        var socket: WebSocket? = null
        var heartbeatJob: Job? = null
        var authRefreshJob: Job? = null
        var reconnectAttempt = 0
        var closed = false
        var joinRef: String? = null
        var socketGeneration = 0L
        var reconnectScheduled = false

        fun connect() {
            if (closed) return
            val generation = ++socketGeneration
            joinRef = refSeq.getAndIncrement().toString()
            heartbeatJob?.cancel()
            authRefreshJob?.cancel()
            socket?.cancel()
            socket = null
            listener.onStatusChanged(
                if (reconnectAttempt == 0) LiveChannelStatus.CONNECTING else LiveChannelStatus.RECONNECTING
            )
            scope.launch {
                if (closed || generation != socketGeneration) return@launch
                val token = runCatching { supabase.currentToken() }.getOrNull().orEmpty()
                val wsBase = config.supabaseUrl.trim().trimEnd('/')
                    .replaceFirst("https://", "wss://")
                    .replaceFirst("http://", "ws://")
                val wsUrl = "$wsBase/realtime/v1/websocket?apikey=${config.supabasePublishableKey}&vsn=1.0.0"

                fun scheduleReconnect(status: LiveChannelStatus) {
                    if (closed || generation != socketGeneration || reconnectScheduled) return
                    reconnectScheduled = true
                    heartbeatJob?.cancel()
                    authRefreshJob?.cancel()
                    socket?.cancel()
                    socket = null
                    joinRef = null
                    listener.onStatusChanged(status)
                    reconnectAttempt++
                    val backoff = (2_000L * reconnectAttempt).coerceAtMost(30_000L)
                    scope.launch {
                        delay(backoff)
                        if (closed || generation != socketGeneration || !reconnectScheduled) return@launch
                        reconnectScheduled = false
                        connect()
                    }
                }

                socket?.cancel()
                socket = okHttpClient.newWebSocket(
                    Request.Builder().url(wsUrl).build(),
                    object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            if (closed || generation != socketGeneration) {
                                webSocket.close(1000, "closed")
                                return
                            }
                            val sentJoinRef = joinRef ?: refSeq.getAndIncrement().toString().also { joinRef = it }
                            val join = buildJsonObject {
                                put("topic", topic)
                                put("event", "phx_join")
                                put("ref", sentJoinRef)
                                put("join_ref", sentJoinRef)
                                putJsonObject("payload") {
                                    if (token.isNotBlank()) put("access_token", token)
                                    putJsonObject("config") {
                                        put("private", true)
                                        putJsonArray("postgres_changes") {
                                            add(buildJsonObject {
                                                put("event", "*")
                                                put("schema", "public")
                                                put("table", "notifications")
                                                put("filter", "uid=eq.$viewerUid")
                                            })
                                        }
                                    }
                                }
                            }
                            webSocket.send(join.toString())
                            scope.launch {
                                delay(10_000L)
                                if (closed || generation != socketGeneration || reconnectScheduled ||
                                    joinRef == null
                                ) return@launch
                                scheduleReconnect(LiveChannelStatus.OFFLINE)
                            }

                            heartbeatJob?.cancel()
                            heartbeatJob = scope.launch {
                                while (isActive && !closed && generation == socketGeneration) {
                                    delay(25_000L)
                                    if (closed || generation != socketGeneration) return@launch
                                    val hb = buildJsonObject {
                                        put("topic", "phoenix")
                                        put("event", "heartbeat")
                                        put("ref", refSeq.getAndIncrement().toString())
                                        putJsonObject("payload") {}
                                    }
                                    webSocket.send(hb.toString())
                                }
                            }

                            authRefreshJob?.cancel()
                            authRefreshJob = scope.launch {
                                while (isActive && !closed && generation == socketGeneration) {
                                    delay(45L * 60_000L)
                                    if (closed || generation != socketGeneration) return@launch
                                    val nextToken = runCatching { supabase.currentToken() }.getOrNull().orEmpty()
                                    if (nextToken.isNotBlank()) {
                                        val authMsg = buildJsonObject {
                                            put("topic", topic)
                                            put("event", "access_token")
                                            put("ref", refSeq.getAndIncrement().toString())
                                            put("join_ref", sentJoinRef)
                                            putJsonObject("payload") {
                                                put("access_token", nextToken)
                                            }
                                        }
                                        webSocket.send(authMsg.toString())
                                    }
                                }
                            }
                        }

                        override fun onMessage(webSocket: WebSocket, text: String) {
                            if (closed || generation != socketGeneration) return
                            val root = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
                                ?: return
                            if (!RealtimeFrameProtocol.hasTopic(root, topic)) return
                            val event = RealtimeFrameProtocol.string(root, "event").orEmpty()
                            val reply = RealtimeFrameProtocol.reply(root)
                            if (reply != null) {
                                if (joinRef != null && reply.topic == topic && reply.ref == joinRef) {
                                    when (reply.status) {
                                        "ok" -> {
                                            reconnectAttempt = 0
                                            reconnectScheduled = false
                                            joinRef = null
                                            listener.onStatusChanged(LiveChannelStatus.LIVE)
                                        }
                                        "error" -> scheduleReconnect(LiveChannelStatus.OFFLINE)
                                    }
                                }
                            } else if (event == "postgres_changes") {
                                val payload = root["payload"] as? JsonObject
                                val dataObj = payload?.get("data") as? JsonObject ?: payload
                                val changeType = dataObj.string("type")
                                    ?: dataObj.string("eventType")
                                val record = dataObj?.get("record") as? JsonObject
                                    ?: dataObj?.get("new") as? JsonObject
                                if (changeType.equals("INSERT", ignoreCase = true) && record != null) {
                                    val recId = record.string("id").orEmpty()
                                    val recKind = record.string("kind")
                                        ?: record.string("type").orEmpty()
                                    val recUrl = record.string("url")
                                        ?: record.string("target_url").orEmpty()
                                    val recBody = record.string("body").orEmpty()
                                    val isRead = record.string("read")?.toBooleanStrictOrNull()
                                        ?: (record.string("read_at") != null)
                                    listener.onNotificationInserted(
                                        LiveNotificationRecord(
                                            id = recId,
                                            kind = recKind,
                                            url = recUrl,
                                            body = recBody,
                                            read = isRead,
                                        ),
                                    )
                                }
                                listener.onNotificationChange()
                            }
                        }

                        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                            if (closed || generation != socketGeneration) return
                            heartbeatJob?.cancel()
                            authRefreshJob?.cancel()
                            if (socket === webSocket) {
                                socket = null
                                joinRef = null
                            }
                            scheduleReconnect(LiveChannelStatus.OFFLINE)
                        }

                        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                            if (closed || generation != socketGeneration) return
                            heartbeatJob?.cancel()
                            authRefreshJob?.cancel()
                            if (socket === webSocket) {
                                socket = null
                                joinRef = null
                            }
                            scheduleReconnect(LiveChannelStatus.RECONNECTING)
                        }
                    },
                )
            }
        }

        connect()
        return {
            closed = true
            socketGeneration++
            heartbeatJob?.cancel()
            authRefreshJob?.cancel()
            scope.cancel()
            socket?.close(1000, "closed")
            socket = null
        }
    }
}
