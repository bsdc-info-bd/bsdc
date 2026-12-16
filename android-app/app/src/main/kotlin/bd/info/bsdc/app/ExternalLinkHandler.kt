package bd.info.bsdc.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.ui.graphics.toArgb
import bd.info.bsdc.app.core.designsystem.BsdcPalette
import java.net.URI

/**
 * Opens an external link only in response to an explicit in-app user action.
 *
 * Exported App Link and push intents must not automatically open arbitrary hosts
 * in a BSDC-branded Custom Tab: that can make a phishing URL appear endorsed by
 * BSDC. Callers pass links here only from an explicit “open external” action.
 */
internal object ExternalLinkHandler {
    /** Strict, Android-independent URL validation used before either browser path. */
    fun safeHttpsUri(rawUrl: String): URI? {
        val value = rawUrl.trim()
        if (value.isEmpty() || value.length > MAX_URL_LENGTH) return null
        if (value.any { it <= '\u001f' || it == '\u007f' || it == '\\' }) return null

        val uri = runCatching { URI(value) }.getOrNull() ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        if (uri.isOpaque || uri.host.isNullOrBlank() || uri.rawUserInfo != null) return null
        return uri
    }

    /** Returns false if the input is unsafe or neither browser launch path is available. */
    fun open(context: Context, rawUrl: String): Boolean {
        val uri = safeHttpsUri(rawUrl) ?: return false
        val androidUri = Uri.parse(uri.toASCIIString())
        val params = CustomTabColorSchemeParams.Builder()
            .setToolbarColor(BsdcPalette.LightGreen800.toArgb())
            .build()

        val openedInCustomTab = runCatching {
            CustomTabsIntent.Builder()
                .setDefaultColorSchemeParams(params)
                .setShowTitle(true)
                .build()
                .launchUrl(context, androidUri)
        }.isSuccess
        if (openedInCustomTab) return true

        return runCatching {
            val intent = Intent(Intent.ACTION_VIEW, androidUri)
            if (context !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            true
        }.getOrDefault(false)
    }

    private const val MAX_URL_LENGTH = 2048
}
