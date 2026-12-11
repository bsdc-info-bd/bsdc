package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Verified
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.VerifiedBadgeRule
import bd.info.bsdc.app.core.model.AppLanguage
import java.time.Instant

/**
 * The check beside a name, and the card that offers the badge.
 *
 * ## Why these live in the design system
 * The glyph is drawn wherever a member's name is drawn — the feed card, the
 * channel card, a post header, a comment, a search result — and those screens
 * live in `:feature:feed` and `:feature:discover`, neither of which depends on
 * `:feature:badge`, nor should it: a mark next to an author's name is not
 * badge-screen business. The recommendation card has the same problem from the
 * other side, because it appears in the notifications inbox and on a member's
 * own profile, again two features that know nothing of the badge one. Both
 * therefore live beside [BsdcBackButton] and [BsdcAvatar], and both take their
 * decision from [VerifiedBadgeRule] in `:core:common`, which is the one place
 * the arithmetic exists — the same rule the web applies in
 * `badge-types.ts` and the database applies in `bsdc.badge_is_active`.
 *
 * ## What the glyph guarantees
 * - **It is never wrong about an expiry.** It renders nothing at all unless the
 *   cover is live *now*, decided from the timestamp the approval wrote rather
 *   than from a boolean a caller set earlier. A glyph that outlived its own
 *   expiry would be the one way this mark could tell a lie.
 * - **It is heard, not seen only.** The icon carries a real `contentDescription`
 *   — "Verified" / "যাচাইকৃত", the words the badge pill already uses — so a
 *   TalkBack member hears the mark once, in the language of the screen, instead
 *   of hearing nothing beside a name that sighted readers see annotated.
 * - **It is the house green.** `brandStrong` is the palette's per-theme brand
 *   colour, already chosen for contrast in light, dark and high-contrast; the
 *   web draws the same mark green-700 against green-300.
 * - **It sizes to the name it sits beside.** 14dp beside body text, 20dp beside
 *   a heading: the caller passes the size, the glyph keeps the proportions.
 */
@Composable
fun BsdcVerifiedGlyph(
    verifiedUntil: String?,
    modifier: Modifier = Modifier,
    size: Dp = VERIFIED_GLYPH_SIZE,
) {
    if (!VerifiedBadgeRule.isCoverActive(verifiedUntil)) return
    val colors = BsdcThemeTokens.colors
    val bangla = BsdcThemeTokens.language == AppLanguage.BN
    Icon(
        imageVector = Icons.Rounded.Verified,
        contentDescription = VerifiedBadgeRule.glyphLabel(bangla),
        tint = colors.brandStrong,
        modifier = modifier.size(size),
    )
}

/**
 * The recommendation: one card, two surfaces, one rule.
 *
 * Nothing in the app ever *suggested* the badge. The offer screens made it
 * findable — a member who went looking could buy one — and this makes it
 * offered: a card at the top of the notifications inbox, and the same card on a
 * member's own profile heading, where they are looking at the name that would
 * carry the check. Not on somebody else's profile, because a nudge there asks a
 * visitor to buy a cover they do not lack.
 *
 * The card decides its own visibility from [VerifiedBadgeRule.nudgeVisible], so
 * the two surfaces cannot disagree: neither of them contains a condition. A
 * caller supplies what it knows — the member's own cover, wrapped so an
 * unloaded profile is distinguishable from a member who was never covered, and
 * the stored dismissal — and the rule answers.
 *
 * This is a recommendation, not a notification: no row is written to `my_inbox`
 * and nothing is scheduled. The dismissal is a preference of this device rather
 * than a fact about the member, so each surface reads and writes it through the
 * app's UI preference store — this module deliberately does not know which one
 * that is, because a design system that reached into storage would not be one.
 *
 * @param cover the member's own cover, or null while their profile has not
 *   loaded — which suppresses the card rather than showing it.
 * @param dismissedAt when they last chose "not now", or null if they never have.
 */
@Composable
fun BsdcVerifiedNudgeCard(
    cover: VerifiedBadgeRule.Cover?,
    dismissedAt: String?,
    onSeePlans: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    now: Instant = Instant.now(),
) {
    if (!VerifiedBadgeRule.nudgeVisible(cover, dismissedAt, now)) return
    val bangla = BsdcThemeTokens.language == AppLanguage.BN
    val colors = BsdcThemeTokens.colors

    BsdcCard(modifier = modifier) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(
                imageVector = Icons.Rounded.Verified,
                // The title beside it says what the card is about, so the icon is
                // decoration here rather than a second announcement of the same word.
                contentDescription = null,
                tint = colors.brandStrong,
                modifier = Modifier.size(NUDGE_GLYPH_SIZE),
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = VerifiedBadgeRule.nudgeTitle(bangla),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = VerifiedBadgeRule.nudgeBody(bangla),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Spacer(modifier = Modifier.height(12.dp))
        // Two labelled buttons rather than a button and an unlabelled X: the
        // choice on offer is "see the plans" against "not now", and a dismiss
        // glyph would make a TalkBack member guess which of the two they are
        // about to take.
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            BsdcButton(
                label = VerifiedBadgeRule.nudgeAction(bangla),
                onClick = onSeePlans,
                modifier = Modifier.weight(1f),
            )
            BsdcButton(
                label = VerifiedBadgeRule.nudgeDismiss(bangla),
                onClick = onDismiss,
                secondary = true,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

/** Beside body text — a feed card's author line, a comment, a search result. */
val VERIFIED_GLYPH_SIZE = 14.dp

/** Beside a heading, where the profile already draws its 20dp legacy mark. */
val VERIFIED_GLYPH_HEADING_SIZE = 20.dp

private val NUDGE_GLYPH_SIZE = 22.dp
