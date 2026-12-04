package bd.info.bsdc.undal.core.alarm

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat

/**
 * High-Priority Continuous Looping Order Alarm ForegroundService.
 * Uses AudioAttributes.USAGE_ALARM to override silent/vibrate modes until
 * the Vendor or Rider explicitly accepts or rejects the incoming order.
 */
class OrderAlarmForegroundService : Service() {
    private var mediaPlayer: MediaPlayer? = null
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP_ALARM) {
            stopAlarmAndSelf()
            return START_NOT_STICKY
        }

        val orderCode = intent?.getStringExtra(EXTRA_ORDER_CODE) ?: "NEW ORDER"
        ensureChannel()
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Undal Incoming Order: $orderCode")
            .setContentText("Tap immediately to accept or reject.")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOngoing(true)
            .build()

        startForeground(NOTIFICATION_ID, notification)
        acquireWakeLock()
        startLoopingAlarm()
        return START_STICKY
    }

    private fun acquireWakeLock() {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "undal:order_alarm_wl").apply {
            acquire(125_000L)
        }
    }

    private fun startLoopingAlarm() {
        mediaPlayer?.release()
        mediaPlayer = MediaPlayer.create(applicationContext, R.raw.undal_order_alarm)?.apply {
            setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            )
            isLooping = true
            start()
        } ?: MediaPlayer().apply {
            val alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            )
            setDataSource(applicationContext, alarmUri)
            isLooping = true
            prepare()
            start()
        }
    }

    private fun stopAlarmAndSelf() {
        mediaPlayer?.run { if (isPlaying) stop(); release() }
        mediaPlayer = null
        wakeLock?.run { if (isHeld) release() }
        wakeLock = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Undal Urgent Order Alarms",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Continuous alarm for incoming Undal orders"
                enableVibration(true)
            }
            nm.createNotificationChannel(channel)
        }
    }

    override fun onDestroy() {
        stopAlarmAndSelf()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val CHANNEL_ID = "undal_urgent_order_alarm"
        const val NOTIFICATION_ID = 9001
        const val ACTION_STOP_ALARM = "bd.info.bsdc.undal.STOP_ALARM"
        const val EXTRA_ORDER_CODE = "order_code"
    }
}
