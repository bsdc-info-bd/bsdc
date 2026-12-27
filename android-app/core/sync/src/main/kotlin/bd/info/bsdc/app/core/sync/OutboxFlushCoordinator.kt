package bd.info.bsdc.app.core.sync

import bd.info.bsdc.app.core.database.PendingOutboxMessageEntity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** The durable states used by the messenger outbox. */
object OutboxFlushPolicy {
    const val MAX_AUTOMATIC_RETRIES: Int = 6

    fun isAutomaticRetry(message: PendingOutboxMessageEntity): Boolean =
        message.status in setOf("PENDING", "FAILED") &&
            message.retryCount < MAX_AUTOMATIC_RETRIES

    fun isInterrupted(message: PendingOutboxMessageEntity): Boolean = message.status == "SENDING"
}

data class OutboxFlushSummary(
    val attempted: Int = 0,
    val succeeded: Int = 0,
    val failed: Int = 0,
)

/**
 * Storage boundary for the outbox coordinator. The Room implementation lives beside the
 * Android adapter; tests can supply an in-memory store and verify the state transitions.
 */
interface OutboxFlushStore {
    /** A previous process may have died after the RPC committed but before removing its row. */
    suspend fun recoverInterrupted()
    suspend fun listFlushable(): List<PendingOutboxMessageEntity>
    suspend fun findByClientId(clientId: String): PendingOutboxMessageEntity?
    suspend fun markSending(clientId: String, retryCount: Int)
    suspend fun markFailed(clientId: String, retryCount: Int)
    suspend fun remove(clientId: String)
}

/**
 * Single-flight outbox state machine shared by foreground sends and background sync.
 *
 * The caller supplies the network operation. A stable clientMessageId is used for every attempt,
 * including an attempt after process death, so the backend's send_message_once contract remains
 * the final cross-process duplicate guard. Cancellation is never converted into a failed send:
 * the row is left for the next recovery pass instead.
 */
class OutboxFlushCoordinator(
    private val store: OutboxFlushStore,
    private val send: suspend (PendingOutboxMessageEntity) -> Unit,
    private val mutex: Mutex = Mutex(),
) {
    suspend fun flushAll(): OutboxFlushSummary = mutex.withLock {
        store.recoverInterrupted()
        val pending = store.listFlushable().filter { OutboxFlushPolicy.isAutomaticRetry(it) }
        var attempted = 0
        var succeeded = 0
        var failed = 0

        for (queued in pending) {
            // Another reconciliation may have removed this row while the queue was being read.
            val current = store.findByClientId(queued.clientMessageId) ?: continue
            if (!OutboxFlushPolicy.isAutomaticRetry(current)) continue
            attempted++
            if (sendOne(current).succeeded) succeeded++ else failed++
        }
        OutboxFlushSummary(attempted = attempted, succeeded = succeeded, failed = failed)
    }

    /** Flush one logical message. Manual retries may override the automatic retry ceiling. */
    suspend fun flushOne(clientId: String, force: Boolean = false): Result<Boolean> = mutex.withLock {
        store.recoverInterrupted()
        val current = store.findByClientId(clientId) ?: return@withLock Result.success(true)
        if (!force && !OutboxFlushPolicy.isAutomaticRetry(current)) {
            return@withLock Result.success(false)
        }
        val attempt = sendOne(current)
        return@withLock if (attempt.succeeded) {
            Result.success(true)
        } else {
            Result.failure(attempt.error ?: IllegalStateException("Outbox send failed"))
        }
    }

    private data class OutboxAttemptResult(val succeeded: Boolean, val error: Throwable? = null)

    private suspend fun sendOne(message: PendingOutboxMessageEntity): OutboxAttemptResult {
        store.markSending(message.clientMessageId, message.retryCount)
        return try {
            send(message)
            try {
                store.remove(message.clientMessageId)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Throwable) {
                // The RPC is already committed. Leave the row for the next idempotent
                // reconciliation rather than misreporting a network failure.
            }
            OutboxAttemptResult(succeeded = true)
        } catch (cancelled: CancellationException) {
            // SENDING is recovered on the next pass. Do not swallow coroutine cancellation.
            throw cancelled
        } catch (error: Throwable) {
            store.markFailed(message.clientMessageId, message.retryCount + 1)
            OutboxAttemptResult(succeeded = false, error = error)
        }
    }
}
