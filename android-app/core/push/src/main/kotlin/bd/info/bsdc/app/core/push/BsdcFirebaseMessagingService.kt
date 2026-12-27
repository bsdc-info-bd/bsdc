package bd.info.bsdc.app.core.push

import android.Manifest
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import bd.info.bsdc.app.core.common.MessengerDestinationPolicy
import bd.info.bsdc.app.core.network.AppUiPreferences
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Handles FCM HTTP v1 pure-data HIGH-priority pushes across all 5 Android O+
 * channels with MessagingStyle grouping, RemoteInput inline lock-screen replies,
 * monochrome status bar iconography, public lockscreen visibility, and live
 * in-process PushEventBus broadcasting even across Doze / backgrounded states.
 *
 * The mesh sends a flat data-only envelope on every platform: the nine schema
 * keys (`type`, `worker_source`, `title`, `body`, `deep_link`, `channel_id`,
 * `collapse_key`, `timestamp`, `metadata_json`) plus the legacy aliases this
 * class already read (`url`, `kind`, `tag`, `topic`, …). The notification has
 * no `notification` block and no `android.notification`, so this service is
 * what draws it; there is no system-drawn duplicate.
 */
class BsdcFirebaseMessagingService : FirebaseMessagingService() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val deps = applicationContext as? PushRuntimeDependencies
        val uid = runCatching { FirebaseAuth.getInstance().currentUser?.uid }.getOrNull()
        if (deps == null || uid.isNullOrBlank()) {
            PushRegistrationSyncWorker.enqueueImmediate(applicationContext)
            return
        }
        serviceScope.launch {
            val res = runCatching {
                val lang = AppUiPreferences.getLanguage(applicationContext)
                deps.providePushRegistrationManager().registerRawToken(uid, token, lang)
            }
            if (res.isFailure) {
                PushRegistrationSyncWorker.enqueueImmediate(applicationContext)
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        PushChannelManager.ensureChannels(applicationContext)

        val data = message.data
        if (data.isEmpty() && message.notification == null) return

        // The flat payload's `title`/`body` are always present (as "" when a row
        // has none); a legacy `notification` block is still accepted for an old
        // sender, then the fallbacks.
        val title = PushNotificationRouter.titleOf(data).takeIf { it.isNotBlank() }
            ?: message.notification?.title?.takeIf { it.isNotBlank() }
            ?: "BSDC"
        val body = PushNotificationRouter.bodyOf(data).takeIf { it.isNotBlank() }
            ?: message.notification?.body?.takeIf { it.isNotBlank() }
            ?: ""
        val relativePath = PushNotificationRouter.sanitizeRelativePath(data)
        val kind = PushNotificationRouter.kindOf(data)
        val explicitChannel = data[PushNotificationRouter.KEY_CHANNEL_ID]
        val channelId = PushNotificationRouter.resolveChannelId(kind, relativePath, explicitChannel)
        // The collapse key is the flat schema's `collapse_key` (the sanitized
        // conversation/post topic), then the legacy tag.
        val tag = PushNotificationRouter.collapseKeyOf(data)
        val explicitConversationId = PushNotificationRouter.explicitConversationId(data)
        val extractedConversationId = PushNotificationRouter.extractConversationId(
            relativePath,
            explicitConversationId,
        )
        // Validate every raw alias before sanitization. Otherwise an unsafe URL can become
        // /notifications and appear to be a valid explicit-id fallback.
        val conversationConflict = PushNotificationRouter.hasMessengerDestinationConflict(data)
        val conversationId = if (conversationConflict) null else extractedConversationId
        val notificationIdPayload = (
            data[PushNotificationRouter.EXTRA_NOTIFICATION_ID]
                ?: PushNotificationRouter.metadataField(
                    data,
                    PushNotificationRouter.EXTRA_NOTIFICATION_ID,
                )
            ).takeIf { it.isNotBlank() }

        PushEventBus.emit(
            PushArrivalEvent(
                kind = if (conversationConflict) "invalid" else kind,
                path = if (conversationConflict) "/notifications" else relativePath,
                channelId = channelId,
                conversationId = conversationId,
                notificationId = notificationIdPayload,
                title = title,
                body = body,
            ),
        )

        // A new order rings the shop's alarm until it is accepted or stopped. The
        // alarm replaces the ordinary alert, so the same order does not ring twice.
        val alarmField = data["alarm"]
        if (!conversationConflict && alarmField == OrderAlarmService.ALARM_STOP) {
            OrderAlarmService.stop(applicationContext)
            return
        }
        if (!conversationConflict && PushNotificationRouter.isOrderAlarm(alarmField, relativePath)) {
            OrderAlarmService.start(applicationContext, notificationIdPayload, title, body)
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val notifId = PushNotificationRouter.stableNotificationId(tag, channelId, conversationId)

        // The open thread receives this arrival through PushEventBus/realtime. Avoid
        // a second sound and vibration for passive messages in that exact thread;
        // calls, missed calls, typing, and other conversations still alert normally.
        if (
            channelId == PushNotificationRouter.CHANNEL_MESSENGER &&
            PushEventBus.shouldSuppressNotification(kind, conversationId)
        ) {
            NotificationManagerCompat.from(this).cancel(notifId)
            return
        }

        val isInboxFallback = MessengerDestinationPolicy.isInboxFallback(relativePath)
        val launchPath = when {
            channelId == PushNotificationRouter.CHANNEL_MESSENGER && conversationConflict -> "/notifications"
            channelId == PushNotificationRouter.CHANNEL_MESSENGER &&
                !conversationId.isNullOrBlank() && isInboxFallback -> "/messages/$conversationId"
            else -> relativePath
        }
        val launchIntent = (packageManager.getLaunchIntentForPackage(packageName) ?: Intent()).apply {
            action = PushNotificationRouter.ACTION_OPEN_URL
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("deep_link", launchPath)
            putExtra("url", launchPath)
            putExtra("path", launchPath)
            putExtra("type", kind)
            putExtra("kind", kind)
            // A conflict has already nulled this value. Do not forward an explicit id with
            // the /notifications fallback: the router would otherwise accept it as legacy.
            conversationId?.let { putExtra(PushNotificationRouter.EXTRA_CONVERSATION_ID, it) }
        }
        val contentIntent = PendingIntent.getActivity(
            this,
            notifId,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val category = when (channelId) {
            PushNotificationRouter.CHANNEL_MESSENGER -> NotificationCompat.CATEGORY_MESSAGE
            PushNotificationRouter.CHANNEL_SOCIAL -> NotificationCompat.CATEGORY_SOCIAL
            PushNotificationRouter.CHANNEL_ORDERS,
            PushNotificationRouter.CHANNEL_VERIFY_ALERTS -> NotificationCompat.CATEGORY_STATUS
            else -> NotificationCompat.CATEGORY_RECOMMENDATION
        }

        val builder = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(R.drawable.ic_stat_bsdc)
            .setColor(ContextCompat.getColor(this, R.color.bsdc_notification_accent))
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(false)
            .setShowWhen(true)
            .setWhen(System.currentTimeMillis())
            .setCategory(category)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setPriority(
                if (channelId == PushNotificationRouter.CHANNEL_MESSENGER ||
                    channelId == PushNotificationRouter.CHANNEL_VERIFY_ALERTS ||
                    channelId == PushNotificationRouter.CHANNEL_ORDERS
                ) {
                    NotificationCompat.PRIORITY_HIGH
                } else {
                    NotificationCompat.PRIORITY_DEFAULT
                },
            )

        if (channelId == PushNotificationRouter.CHANNEL_MESSENGER && !conversationId.isNullOrBlank()) {
            val senderPerson = Person.Builder().setName(title).build()
            val style = NotificationCompat.MessagingStyle(senderPerson)
                .setConversationTitle(title)
                .addMessage(body, System.currentTimeMillis(), senderPerson)
            builder.setStyle(style)

            val remoteInput = RemoteInput.Builder(PushNotificationRouter.REMOTE_INPUT_KEY)
                .setLabel("Reply / উত্তর দিন")
                .build()
            val replyIntent = Intent(this, NotificationReplyReceiver::class.java).apply {
                action = PushNotificationRouter.ACTION_INLINE_REPLY
                putExtra(PushNotificationRouter.EXTRA_CONVERSATION_ID, conversationId)
                putExtra(PushNotificationRouter.EXTRA_NOTIFICATION_ID, notifId)
            }
            val replyPending = PendingIntent.getBroadcast(
                this,
                notifId + 7,
                replyIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
            )
            val replyAction = NotificationCompat.Action.Builder(
                android.R.drawable.ic_menu_send,
                "Reply",
                replyPending,
            ).addRemoteInput(remoteInput).build()
            builder.addAction(replyAction)
        } else {
            builder.setStyle(NotificationCompat.BigTextStyle().bigText(body))
        }

        NotificationManagerCompat.from(this).notify(notifId, builder.build())
    }
}
