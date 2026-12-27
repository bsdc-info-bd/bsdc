package bd.info.bsdc.app.core.push

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import bd.info.bsdc.app.core.database.PendingOutboxMessageEntity
import bd.info.bsdc.app.core.sync.MessengerOutboxFlusher
import bd.info.bsdc.app.core.sync.SyncScheduler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.UUID

/**
 * Handles Android lock-screen RemoteInput replies through the same durable outbox as the
 * conversation screen. The stable client id is created before the first network attempt, so a
 * lost response, process death, or reconnect cannot create a second logical message.
 */
class NotificationReplyReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != PushNotificationRouter.ACTION_INLINE_REPLY) return
        val results = RemoteInput.getResultsFromIntent(intent) ?: return
        val replyText = results.getCharSequence(PushNotificationRouter.REMOTE_INPUT_KEY)
            ?.toString()?.trim().orEmpty()
        if (replyText.isEmpty()) return

        val conversationId = intent.getStringExtra(PushNotificationRouter.EXTRA_CONVERSATION_ID)
            ?.trim()
            ?.takeIf { UUID_REGEX.matches(it) } ?: return
        val notifId = intent.getIntExtra(PushNotificationRouter.EXTRA_NOTIFICATION_ID, 0)
        val deps = context.applicationContext as? PushRuntimeDependencies ?: return

        val pendingResult = goAsync()
        val job = SupervisorJob()
        val scope = CoroutineScope(job + Dispatchers.IO)
        scope.launch {
            try {
                val clientId = UUID.randomUUID().toString()
                val db = deps.provideDatabase()
                db.outboxMessageDao().upsert(
                    PendingOutboxMessageEntity(
                        clientMessageId = clientId,
                        conversationId = conversationId,
                        replyToMessageId = null,
                        body = replyText.take(8_000),
                        kind = "text",
                        status = "PENDING",
                        retryCount = 0,
                        createdAtEpochMs = System.currentTimeMillis(),
                    ),
                )

                val sent = MessengerOutboxFlusher(
                    supabase = deps.provideSupabaseRestClient(),
                    database = db,
                ).flushClient(clientId)
                val delivered = sent.getOrNull() == true
                if (sent.isFailure) SyncScheduler.triggerOutboxFlush(context, clientId)

                if (notifId != 0) {
                    val canNotify = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                        ContextCompat.checkSelfPermission(
                            context,
                            Manifest.permission.POST_NOTIFICATIONS,
                        ) == PackageManager.PERMISSION_GRANTED
                    if (canNotify) {
                        val publicAck = NotificationCompat.Builder(
                            context,
                            PushNotificationRouter.CHANNEL_MESSENGER,
                        )
                            .setSmallIcon(R.drawable.ic_stat_bsdc)
                            .setColor(ContextCompat.getColor(context, R.color.bsdc_notification_accent))
                            .setContentText(if (delivered) "Reply sent" else "Reply queued")
                            .setAutoCancel(true)
                            .build()
                        val ack = NotificationCompat.Builder(
                            context,
                            PushNotificationRouter.CHANNEL_MESSENGER,
                        )
                            .setSmallIcon(R.drawable.ic_stat_bsdc)
                            .setColor(ContextCompat.getColor(context, R.color.bsdc_notification_accent))
                            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                            .setPublicVersion(publicAck)
                            .setContentText(
                                if (delivered) "Sent: $replyText" else "Queued offline: $replyText",
                            )
                            .setAutoCancel(true)
                            .build()
                        NotificationManagerCompat.from(context).notify(notifId, ack)
                    }
                }
            } finally {
                job.cancel()
                pendingResult.finish()
            }
        }
    }

    private companion object {
        val UUID_REGEX = Regex(
            "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
        )
    }
}
