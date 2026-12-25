package bd.info.bsdc.app.core.push

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

data class PushArrivalEvent(
    val kind: String,
    val path: String,
    val channelId: String,
    val conversationId: String?,
    val notificationId: String?,
    val title: String,
    val body: String,
    val receivedAtMs: Long = System.currentTimeMillis(),
)

/**
 * Process-local event bus so foreground Compose screens and unread notification
 * badges update instantaneously when FCM delivers a high-priority data push.
 */
object PushEventBus {
    private val mutableEvents = MutableSharedFlow<PushArrivalEvent>(extraBufferCapacity = 32)
    val events: SharedFlow<PushArrivalEvent> = mutableEvents.asSharedFlow()

    private val activeConversationLock = Any()
    private var activeConversationId: String? = null

    /** Marks the conversation currently visible in the foreground thread. */
    fun setActiveConversation(conversationId: String) {
        val normalized = conversationId.trim()
        if (normalized.isEmpty()) return
        synchronized(activeConversationLock) {
            activeConversationId = normalized
        }
    }

    /** Clears only the matching conversation, so an old screen cannot clear a new one. */
    fun clearActiveConversation(conversationId: String) {
        val normalized = conversationId.trim()
        synchronized(activeConversationLock) {
            if (activeConversationId == normalized) activeConversationId = null
        }
    }

    fun isActiveConversation(conversationId: String?): Boolean {
        if (conversationId.isNullOrBlank()) return false
        val normalized = conversationId.trim()
        return synchronized(activeConversationLock) {
            activeConversationId == normalized
        }
    }

    /**
     * Whether an arriving event is already visible in the open thread and should
     * not produce another sound/vibration. Calls and typing remain audible.
     */
    fun shouldSuppressNotification(kind: String, conversationId: String?): Boolean {
        if (conversationId.isNullOrBlank()) return false
        val normalized = conversationId.trim()
        val passive = when (kind.trim().lowercase()) {
            "message", "group_message", "reaction_message", "read_receipt" -> true
            else -> false
        }
        return passive && synchronized(activeConversationLock) {
            activeConversationId == normalized
        }
    }

    fun emit(event: PushArrivalEvent) {
        mutableEvents.tryEmit(event)
    }
}
