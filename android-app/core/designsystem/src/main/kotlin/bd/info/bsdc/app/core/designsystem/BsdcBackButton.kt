package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.model.AppLanguage

/**
 * The one way back, on every screen.
 *
 * ## Why this exists
 * The app grew thirty-seven back affordances separately, and they drifted the
 * way separately-grown things drift: most carried `contentDescription = null`,
 * so a screen reader announced nothing at all on the control a blind member
 * most needs; the tap target was the glyph alone, well under the 48dp minimum,
 * on a control that sits at the exact thumb-reach edge where misses happen; and
 * over a cover photograph a bare white arrow has no guaranteed contrast against
 * whatever the photograph happens to contain.
 *
 * One composable makes those four properties impossible to regress per screen,
 * and [bd.info.bsdc.app.ui.BackNavigationContractTest] now fails the build if a
 * back glyph appears anywhere except in this file.
 *
 * ## What it guarantees
 * - **Size.** A 48dp disc carrying a 26dp glyph: the whole disc is the target,
 *   which is the Material minimum met by the visible control rather than by an
 *   invisible padding trick.
 * - **Label.** A real `contentDescription` in the language of the screen -
 *   "ফিরে যান" / "Back" - the same words the market screens already used for
 *   theirs, so nothing new is coined here. A caller whose arrow means something
 *   more specific than "back" passes [contentLabel] and keeps saying it.
 * - **Contrast.** The disc is the design system's glass token: an 80%-opaque
 *   surface with a hairline border, which holds its contrast over a plain bar
 *   and over a cover photograph alike, in light, dark and high-contrast themes.
 *   A bare glyph over an image is a contrast gamble; a surface under it is not.
 * - **Feedback.** Press runs the same [pressBounceScale] the rest of the app
 *   bounces with - a house spring, deeper than the default here because this
 *   control is bigger - plus a fill that deepens, so the hit is felt before the
 *   screen starts moving. Focus draws a 2dp brand ring, because a switch-access
 *   or keyboard member has to see the control they are on. The bounce is skipped
 *   under reduced motion by `pressBounceScale` itself; the fill change is a
 *   state, not a movement, so it stays.
 * - **Direction.** `Icons.AutoMirrored.Rounded.ArrowBack`, so an RTL layout
 *   flips the glyph with it.
 */
@Composable
fun BsdcBackButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    contentLabel: String? = null,
) {
    // BsdcTheme already provides the language of the tree, so the label needs
    // no parameter at any of this button's call sites.
    val language = BsdcThemeTokens.language
    val label = contentLabel ?: if (language == AppLanguage.BN) BACK_LABEL_BN else BACK_LABEL_EN
    val colors = BsdcThemeTokens.colors

    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val focused by interactionSource.collectIsFocusedAsState()

    Box(
        modifier = modifier
            .size(BACK_TARGET)
            .pressBounceScale(interactionSource, pressedScale = 0.92f)
            .clip(CircleShape)
            .background(if (pressed) colors.brandSoft else colors.glassBg)
            .border(
                border = BorderStroke(
                    width = if (focused) 2.dp else 1.dp,
                    color = if (focused) colors.brandStrong else colors.glassBorder,
                ),
                shape = CircleShape,
            )
            // The overload that accepts an interactionSource - needed so the
            // press and focus states above can watch this control - also demands
            // an indication, so the ripple is named rather than left default:
            // bounded, and clipped to the disc by the clip() earlier in the chain.
            .clickable(
                enabled = enabled,
                onClick = onClick,
                role = Role.Button,
                interactionSource = interactionSource,
                indication = ripple(bounded = true),
            )
            .semantics { this.contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
            contentDescription = null,
            modifier = Modifier.size(BACK_GLYPH),
            tint = MaterialTheme.colorScheme.onSurface,
        )
    }
}

/** The disc and the tap target are the same 48dp: the visible control is the target. */
private val BACK_TARGET = 48.dp

/** Deliberately larger than the 24dp default glyph: the arrow is the affordance. */
private val BACK_GLYPH = 26.dp

private const val BACK_LABEL_BN = "ফিরে যান"
private const val BACK_LABEL_EN = "Back"
