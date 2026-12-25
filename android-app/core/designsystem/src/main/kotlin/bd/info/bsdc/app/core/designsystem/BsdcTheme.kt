package bd.info.bsdc.app.core.designsystem

import android.database.ContentObserver
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.produceState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.MotionPreference
import bd.info.bsdc.app.core.model.ThemeMode

val LocalReducedMotion = staticCompositionLocalOf { false }
val LocalMotionPreference = staticCompositionLocalOf { MotionPreference.FULL_3D }
val LocalAppLanguage = staticCompositionLocalOf { AppLanguage.BN }

@Composable
fun rememberPrefersReducedMotion(): Boolean {
    val context = LocalContext.current.applicationContext
    val animationScale = produceState(
        initialValue = readAnimationScale(context),
        key1 = context,
    ) {
        val resolver = context.contentResolver
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean, uri: Uri?) {
                value = readAnimationScale(context)
            }
        }
        resolver.registerContentObserver(
            Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE),
            false,
            observer,
        )
        value = readAnimationScale(context)
        awaitDispose { resolver.unregisterContentObserver(observer) }
    }
    return systemUsesReducedMotion(animationScale.value)
}

internal fun systemUsesReducedMotion(animationScale: Float): Boolean = animationScale <= 0f

private fun readAnimationScale(context: android.content.Context): Float =
    Settings.Global.getFloat(
        context.contentResolver,
        Settings.Global.ANIMATOR_DURATION_SCALE,
        1f,
    )

/**
 * BSDC ships one global white + emerald interface. The themeMode and
 * dynamicColor parameters remain source-compatible with older callers, but
 * legacy non-light values can never select another palette.
 */
@Composable
fun BsdcTheme(
    themeMode: ThemeMode = ThemeMode.LIGHT,
    dynamicColor: Boolean = false,
    language: AppLanguage = AppLanguage.BN,
    motionPreference: MotionPreference = MotionPreference.FULL_3D,
    content: @Composable () -> Unit,
) {
    // Keep the arguments in the public API while deliberately ignoring them.
    @Suppress("UNUSED_VARIABLE")
    val legacyThemeRequest = themeMode to dynamicColor
    val colorScheme = BsdcLightColorScheme
    val extendedColors = LightExtendedColors

    val systemReduced = rememberPrefersReducedMotion()
    val effectiveMotion = if (systemReduced) MotionPreference.REDUCED else motionPreference
    val reducedMotion = effectiveMotion == MotionPreference.REDUCED

    CompositionLocalProvider(
        LocalBsdcColors provides extendedColors,
        LocalReducedMotion provides reducedMotion,
        LocalMotionPreference provides effectiveMotion,
        LocalAppLanguage provides language,
    ) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = BsdcTypography,
            content = content,
        )
    }
}

object BsdcThemeTokens {
    val colors: BsdcExtendedColors
        @Composable
        @ReadOnlyComposable
        get() = LocalBsdcColors.current

    val reducedMotion: Boolean
        @Composable
        @ReadOnlyComposable
        get() = LocalReducedMotion.current

    val motionPreference: MotionPreference
        @Composable
        @ReadOnlyComposable
        get() = LocalMotionPreference.current

    val language: AppLanguage
        @Composable
        @ReadOnlyComposable
        get() = LocalAppLanguage.current
}
