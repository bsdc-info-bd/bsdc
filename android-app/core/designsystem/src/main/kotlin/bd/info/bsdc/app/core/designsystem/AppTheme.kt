package bd.info.bsdc.app.core.designsystem

import androidx.compose.runtime.Composable
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.MotionPreference

/**
 * Light-only app entry point. [BsdcTheme] owns the single light palette, language, and
 * reduced-motion behavior. The Markdown editor deliberately uses the same light tokens.
 */
@Composable
fun AppTheme(
    language: AppLanguage = AppLanguage.BN,
    motionPreference: MotionPreference = MotionPreference.FULL_3D,
    content: @Composable () -> Unit,
) {
    BsdcTheme(
        language = language,
        motionPreference = motionPreference,
        content = content,
    )
}

/** Explicit light scheme for token-parity tests and hosts that need it directly. */
val AppLightColorScheme = BsdcLightColorScheme
