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
 * BSDC Android's only app theme. Crisp, airy, ultra-modern Light Theme powered by
 * Material 3 Expressive. Emerald/Forest Green is retained strictly as a brand accent
 * on a Slate-tinted canvas. Language and reduced-motion preferences remain independent
 * accessibility settings.
 *
 * The visual contract is defined in [BsdcExpressiveColorScheme], [BsdcLightTypography],
 * and [BsdcLightColors] — all in the light theme design system.
 */
@Composable
fun BsdcTheme(
    language: AppLanguage = AppLanguage.BN,
    motionPreference: MotionPreference = MotionPreference.FULL_3D,
    content: @Composable () -> Unit,
) {
    val systemReduced = rememberPrefersReducedMotion()
    val effectiveMotion = if (systemReduced) MotionPreference.REDUCED else motionPreference
    val reducedMotion = effectiveMotion == MotionPreference.REDUCED

    CompositionLocalProvider(
        LocalBsdcLightColors provides BsdcLightExtendedColorsInstance,
        LocalBsdcColors provides LightExtendedColors,
        LocalReducedMotion provides reducedMotion,
        LocalMotionPreference provides effectiveMotion,
        LocalAppLanguage provides language,
    ) {
        MaterialTheme(
            colorScheme = BsdcExpressiveColorScheme,
            typography = BsdcLightTypography,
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
