package bd.info.bsdc.app.core.network

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** Presence state mirror matching Web `PresenceState` (`online` | `offline`). */
enum class BsdcPresenceState {
    ONLINE,
    OFFLINE,
}

/** Realtime link health telemetry matching Web `useRealtimeStatusStore`. */
data class BsdcRealtimeHealth(
    val status: String = "connecting",
    val latencyMs: Long? = null,
    val reconnectAttempts: Int = 0,
    val lastEventAtMs: Long? = null,
)

/**
 * Privacy-respecting presence & realtime health manager (Response 4 parity).
 *
 * Strictly enforces:
 *  - `showActivity == false` suppresses local online publishing and emits OFFLINE.
 *  - Any peer UID in `blockedUids` always resolves to OFFLINE.
 *  - Computes bounded jittered exponential backoff (1.5s -> 30s) mirroring Web.
 */
object BsdcPresenceManager {
    private val _peerStates = MutableStateFlow<Map<String, BsdcPresenceState>>(emptyMap())
    val peerStates: StateFlow<Map<String, BsdcPresenceState>> = _peerStates.asStateFlow()

    private val _blockedUids = MutableStateFlow<Set<String>>(emptySet())
    private val _showActivity = MutableStateFlow(true)
    val showActivity: StateFlow<Boolean> = _showActivity.asStateFlow()

    private val _health = MutableStateFlow(BsdcRealtimeHealth())
    val health: StateFlow<BsdcRealtimeHealth> = _health.asStateFlow()

    fun setShowActivity(enabled: Boolean) {
        _showActivity.value = enabled
    }

    fun setBlockedUids(uids: Set<String>) {
        _blockedUids.value = uids
    }

    fun shouldPublishPresence(viewerUid: String?): Boolean =
        !viewerUid.isNullOrBlank() && _showActivity.value

    fun updatePeerState(uid: String, state: BsdcPresenceState) {
        if (uid in _blockedUids.value) {
            _peerStates.update { it + (uid to BsdcPresenceState.OFFLINE) }
            return
        }
        _peerStates.update { it + (uid to state) }
    }

    fun stateFor(uid: String?): BsdcPresenceState {
        if (uid.isNullOrBlank() || uid in _blockedUids.value) return BsdcPresenceState.OFFLINE
        return _peerStates.value[uid] ?: BsdcPresenceState.OFFLINE
    }

    fun updateHealth(status: String, latencyMs: Long? = null, reconnectAttempts: Int? = null) {
        _health.update { prev ->
            prev.copy(
                status = status,
                latencyMs = latencyMs?.coerceIn(0L, 60_000L) ?: prev.latencyMs,
                reconnectAttempts = if (status == "live") 0 else (reconnectAttempts ?: prev.reconnectAttempts),
            )
        }
    }

    fun recordRealtimeEvent(nowMs: Long = System.currentTimeMillis()) {
        _health.update { it.copy(lastEventAtMs = nowMs) }
    }

    /** Bounded exponential backoff with ±25% jitter (1.5s -> 30s). */
    fun computeBackoffMs(attempt: Int, randomUnit: Double = Math.random()): Long {
        val safeAttempt = attempt.coerceIn(0, 8)
        val base = (1_500L shl safeAttempt).coerceAtMost(30_000L)
        val jitter = ((randomUnit * 0.5) - 0.25) * base.toDouble()
        return (base + jitter.toLong()).coerceAtLeast(1_000L)
    }
}
