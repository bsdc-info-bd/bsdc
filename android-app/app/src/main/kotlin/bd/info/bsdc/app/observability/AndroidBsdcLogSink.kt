package bd.info.bsdc.app.observability

import android.util.Log
import bd.info.bsdc.app.BuildConfig
import bd.info.bsdc.app.core.common.BsdcLogLevel
import bd.info.bsdc.app.core.common.BsdcLogRecord
import bd.info.bsdc.app.core.common.BsdcLogSink

/** Logcat adapter for already-sanitized structured events; raw URLs and exception text are absent. */
class AndroidBsdcLogSink : BsdcLogSink {
    override fun write(record: BsdcLogRecord) {
        val details = record.attributes.entries.joinToString(separator = " ") { (key, value) -> "$key=$value" }
        val line = if (details.isEmpty()) record.event else "${record.event} $details"
        val priority = when (record.level) {
            BsdcLogLevel.DEBUG -> Log.DEBUG
            BsdcLogLevel.INFO -> Log.INFO
            BsdcLogLevel.WARNING -> Log.WARN
            BsdcLogLevel.ERROR -> Log.ERROR
        }
        // Keep informational noise out of production Logcat; warning/error events are safe IDs only.
        if (!BuildConfig.DEBUG && priority < Log.WARN) return
        Log.println(priority, LOG_TAG, line)
    }

    private companion object {
        const val LOG_TAG = "BSDC"
    }
}
