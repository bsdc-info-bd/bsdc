package bd.info.bsdc.undal.core.alarm

import android.content.Intent
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Handles FCM HTTP v1 DATA-ONLY high-priority payloads even when app is killed/locked.
 */
class UndalFirebaseMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        when (data["event_type"]) {
            "INCOMING_ORDER_ALARM", "COD_LOCK_ALERT" -> {
                val intent = Intent(applicationContext, OrderAlarmForegroundService::class.java).apply {
                    putExtra(OrderAlarmForegroundService.EXTRA_ORDER_CODE, data["order_code"] ?: "URGENT")
                }
                ContextCompat.startForegroundService(applicationContext, intent)
            }
            "ORDER_CANCELLED", "COD_UNLOCKED" -> {
                val stop = Intent(applicationContext, OrderAlarmForegroundService::class.java).apply {
                    action = OrderAlarmForegroundService.ACTION_STOP_ALARM
                }
                startService(stop)
            }
        }
    }
}
