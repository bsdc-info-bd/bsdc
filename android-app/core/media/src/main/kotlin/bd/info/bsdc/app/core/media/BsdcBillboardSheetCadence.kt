package bd.info.bsdc.app.core.media

import android.content.Context
import java.util.UUID
import bd.info.bsdc.app.core.network.BsdcSecurePrefs

/**
 * Presentation cadence for the mobile billboard bottom sheet, mirroring the
 * web's billboard-sheet-cadence: at most [MAX_PER_SESSION] presentations per
 * app session, and never within [COOLDOWN_MS] of the reader closing a sheet.
 * Closing stays a presentation action only - nothing here suppresses the unit
 * itself, and a storage failure degrades to "allowed" so billboards are
 * never hidden by broken storage.
 */
object BsdcBillboardSheetCadence {
    const val MAX_PER_SESSION = 2
    const val COOLDOWN_MS: Long = 30 * 60 * 1000L

    private const val PREFS_NAME = "bsdc_billboard_sheet"
    private const val KEY_SESSION_ID = "sheet_session_id"
    private const val KEY_SESSION_SHOWS = "sheet_session_shows"
    private const val KEY_LAST_CLOSE = "sheet_last_close_ms"

    /** One cadence session per app process, like the web's browser session. */
    private val sessionId: String = UUID.randomUUID().toString()

    fun mayPresent(context: Context, nowMs: Long = System.currentTimeMillis()): Boolean =
        runCatching {
            val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
            if (prefs.getString(KEY_SESSION_ID, "").orEmpty() != sessionId) return@runCatching true
            val shows = prefs.getString(KEY_SESSION_SHOWS, "0").orEmpty().toIntOrNull() ?: 0
            if (shows >= MAX_PER_SESSION) return@runCatching false
            val lastClose = prefs.getString(KEY_LAST_CLOSE, "0").orEmpty().toLongOrNull() ?: 0L
            nowMs - lastClose >= COOLDOWN_MS
        }.getOrDefault(true)

    fun recordPresented(context: Context): Unit = runCatching {
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        val shows = (prefs.getString(KEY_SESSION_SHOWS, "0").orEmpty().toIntOrNull() ?: 0) + 1
        prefs.edit()
            .putString(KEY_SESSION_ID, sessionId)
            .putString(KEY_SESSION_SHOWS, shows.toString())
            .apply()
    }.getOrDefault(Unit)

    fun recordClosed(context: Context, nowMs: Long = System.currentTimeMillis()): Unit = runCatching {
        BsdcSecurePrefs.open(context, PREFS_NAME).edit()
            .putString(KEY_LAST_CLOSE, nowMs.toString())
            .apply()
    }.getOrDefault(Unit)
}
