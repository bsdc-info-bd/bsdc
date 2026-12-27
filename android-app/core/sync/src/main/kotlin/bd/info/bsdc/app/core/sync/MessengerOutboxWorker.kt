package bd.info.bsdc.app.core.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException

/**
 * Connected-network recovery for durable Messenger rows.
 *
 * A single global request recovers rows left by process death. Sends also enqueue a request named
 * for their stable client id, so a new row is not lost when an older global flush is still running.
 * Repeating the same request uses [androidx.work.ExistingWorkPolicy.KEEP] at the scheduling site.
 */
class MessengerOutboxWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val provider = applicationContext as? BsdcSyncProvider ?: return Result.success()
        val clientId = inputData.getString(KEY_CLIENT_MESSAGE_ID)?.trim().orEmpty()
        return try {
            val service = provider.provideFeedPrefetchService()
            if (clientId.isEmpty()) {
                val summary = service.flushPendingOutbox()
                if (summary.failed > 0 && runAttemptCount < MAX_WORKER_RETRIES) {
                    Result.retry()
                } else {
                    Result.success()
                }
            } else {
                val sent = service.flushClient(clientId).getOrNull()
                when {
                    // false means the row is still queued but is not automatically retryable
                    // (normally the retry ceiling). Do not report a successful flush while
                    // leaving that durable row behind; a later manual retry can override it.
                    sent == null || sent == false ->
                        if (runAttemptCount < MAX_WORKER_RETRIES) Result.retry() else Result.failure()
                    else -> Result.success()
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Throwable) {
            if (runAttemptCount < MAX_WORKER_RETRIES) Result.retry() else Result.failure()
        }
    }

    companion object {
        const val KEY_CLIENT_MESSAGE_ID = "client_message_id"
        private const val MAX_WORKER_RETRIES = 2
    }
}
