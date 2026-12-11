package bd.info.bsdc.app.core.network

import android.content.Context
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.MotionPreference
import bd.info.bsdc.app.core.model.ThemeMode

/**
 * Shared UI preference store accessible by `:app` (MainActivity) and `:core:push`
 * background workers/services so FCM registration, locales, theme, and Spatial
 * Emerald 2.0 motion tiers always match the user's choice.
 */
object AppUiPreferences {
    private const val PREFS_NAME = "bsdc_ui_prefs"
    private const val KEY_LANGUAGE = "app_language"
    private const val KEY_THEME_MODE = "theme_mode"
    private const val KEY_MOTION_PREF = "motion_preference"

    /**
     * When the member last dismissed the badge recommendation, as the ISO instant
     * it was dismissed at. The web keeps the same value under
     * `bsdc.badgeNudge.dismissedAt`, and
     * [bd.info.bsdc.app.core.common.VerifiedBadgeRule.NUDGE_SNOOZE_DAYS] decides
     * how long it lasts on both platforms.
     */
    private const val KEY_BADGE_NUDGE_DISMISSED_AT = "badge_nudge_dismissed_at"

    fun getLanguage(context: Context): AppLanguage {
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        val raw = prefs.getString(KEY_LANGUAGE, null)
        if (raw.equals("en", ignoreCase = true)) return AppLanguage.EN
        if (raw.equals("bn", ignoreCase = true)) return AppLanguage.BN
        val sysLang = context.resources.configuration.locales[0]?.language
        return if (sysLang == "en") AppLanguage.EN else AppLanguage.BN
    }

    fun setLanguage(context: Context, language: AppLanguage) {
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        prefs.edit().putString(KEY_LANGUAGE, language.tag).apply()
    }

    fun getThemeMode(context: Context): ThemeMode {
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        return when (prefs.getString(KEY_THEME_MODE, null)?.lowercase()) {
            "light" -> ThemeMode.LIGHT
            "dark" -> ThemeMode.DARK
            "high-contrast", "high_contrast" -> ThemeMode.HIGH_CONTRAST
            else -> ThemeMode.SYSTEM
        }
    }

    fun setThemeMode(context: Context, mode: ThemeMode) {
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        val raw = when (mode) {
            ThemeMode.SYSTEM -> "system"
            ThemeMode.LIGHT -> "light"
            ThemeMode.DARK -> "dark"
            ThemeMode.HIGH_CONTRAST -> "high-contrast"
        }
        prefs.edit().putString(KEY_THEME_MODE, raw).apply()
    }

    fun getMotionPreference(context: Context): MotionPreference {
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        return when (prefs.getString(KEY_MOTION_PREF, null)?.lowercase()) {
            "balanced" -> MotionPreference.BALANCED
            "reduced" -> MotionPreference.REDUCED
            else -> MotionPreference.FULL_3D
        }
    }

    fun setMotionPreference(context: Context, preference: MotionPreference) {
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        val raw = when (preference) {
            MotionPreference.FULL_3D -> "full3d"
            MotionPreference.BALANCED -> "balanced"
            MotionPreference.REDUCED -> "reduced"
        }
        prefs.edit().putString(KEY_MOTION_PREF, raw).apply()
    }

    /**
     * The stored dismissal, or null when there is none. A blank value is treated
     * as no dismissal: losing a "not now" costs the member one card, whereas
     * mistaking a blank for a permanent refusal costs them the offer entirely.
     */
    fun getBadgeNudgeDismissedAt(context: Context): String? {
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        return prefs.getString(KEY_BADGE_NUDGE_DISMISSED_AT, null)?.trim()?.takeIf { it.isNotEmpty() }
    }

    fun setBadgeNudgeDismissedAt(context: Context, dismissedAt: String) {
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        prefs.edit().putString(KEY_BADGE_NUDGE_DISMISSED_AT, dismissedAt.trim()).apply()
    }

    /** Clears the dismissal, so the next load offers the badge again. */
    fun clearBadgeNudgeDismissal(context: Context) {
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        prefs.edit().remove(KEY_BADGE_NUDGE_DISMISSED_AT).apply()
    }
}
