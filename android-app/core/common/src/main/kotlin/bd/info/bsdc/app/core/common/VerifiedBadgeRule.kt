package bd.info.bsdc.app.core.common

import bd.info.bsdc.app.core.model.MemberProfile
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeParseException

/**
 * The one answer to "is this member's paid verification covering right now?", and
 * the one answer to "should we recommend the badge to them?".
 *
 * This lives in `:core:common` rather than in `:feature:badge` because the
 * surfaces that need it cannot reach the badge feature: the feed, the comment
 * thread, search and the notifications inbox all draw a check beside a name or
 * offer the badge, and none of them depends on `:feature:badge` — nor should
 * they, since a glyph next to an author's name is not badge-screen business.
 * [bd.info.bsdc.app.feature.badge.BadgePolicy] delegates here, so the offer
 * screens and the glyph decide with the same arithmetic, and
 * `main-site/src/lib/badge/badge-types.ts` is the web's copy of exactly these
 * two rules. Three implementations of one expiry is how a platform ends up
 * showing a check next to a name on one screen and a "buy the badge" card on the
 * next.
 *
 * No Android, no network and no state: every rule here is a JVM unit test.
 */
object VerifiedBadgeRule {

    /**
     * How long a dismissed recommendation stays dismissed. A member who said
     * "not now" is not asked again for two weeks; after that the offer is fair
     * again, because a plan may have changed and they may have changed their
     * mind. The web's `NUDGE_SNOOZE_DAYS` is the same fourteen.
     */
    const val NUDGE_SNOOZE_DAYS = 14L

    /** The word the glyph says to a screen reader: "Verified" / "যাচাইকৃত". */
    const val GLYPH_LABEL_EN = "Verified"
    const val GLYPH_LABEL_BN = "যাচাইকৃত"

    // The four sentences of the recommendation. They live beside the rule that
    // decides when to show it so that the two surfaces which show it — the
    // notifications inbox and a member's own profile — cannot drift apart in
    // either the arithmetic or the words. The English and Bangla match
    // `badge.nudge.*` in `main-site/src/i18n/locales`.
    const val NUDGE_TITLE_EN = "Verified badge"
    const val NUDGE_TITLE_BN = "ভেরিফাইড ব্যাজ"
    const val NUDGE_BODY_EN = "See the plans and apply."
    const val NUDGE_BODY_BN = "প্ল্যান দেখুন এবং আবেদন করুন।"
    const val NUDGE_ACTION_EN = "See plans"
    const val NUDGE_ACTION_BN = "প্ল্যান দেখুন"
    const val NUDGE_DISMISS_EN = "Not now"
    const val NUDGE_DISMISS_BN = "এখন নয়"

    fun glyphLabel(bangla: Boolean): String = if (bangla) GLYPH_LABEL_BN else GLYPH_LABEL_EN

    fun nudgeTitle(bangla: Boolean): String = if (bangla) NUDGE_TITLE_BN else NUDGE_TITLE_EN

    fun nudgeBody(bangla: Boolean): String = if (bangla) NUDGE_BODY_BN else NUDGE_BODY_EN

    fun nudgeAction(bangla: Boolean): String = if (bangla) NUDGE_ACTION_BN else NUDGE_ACTION_EN

    fun nudgeDismiss(bangla: Boolean): String = if (bangla) NUDGE_DISMISS_BN else NUDGE_DISMISS_EN

    /**
     * Parses what Postgres hands back — `2027-01-11T09:46:37.181+00:00` — and
     * also a `Z` suffix and a bare date, because a cached row or an older payload
     * should not decide whether a badge shows. Null when there is nothing to
     * parse, which is the honest reading of a member who was never covered.
     */
    fun parseInstant(raw: String?): Instant? {
        val value = raw?.trim().orEmpty()
        if (value.isEmpty()) return null
        return try {
            OffsetDateTime.parse(value).toInstant()
        } catch (_: DateTimeParseException) {
            try {
                Instant.parse(value)
            } catch (_: DateTimeParseException) {
                try {
                    LocalDate.parse(value).atStartOfDay(ZoneOffset.UTC).toInstant()
                } catch (_: DateTimeParseException) {
                    null
                }
            }
        }
    }

    /**
     * The same question the database answers with `bsdc.badge_is_active`, from a
     * timestamp a row already carries — so a list of members can show checks
     * without a round trip per author. A cover that ends exactly now has ended:
     * the server's comparison is `verified_until > now()`, and a glyph that
     * outlived its own expiry would be the one way this feature tells a lie.
     */
    fun isCoverActive(verifiedUntil: String?, now: Instant = Instant.now()): Boolean {
        val until = parseInstant(verifiedUntil) ?: return false
        return until.isAfter(now)
    }

    /**
     * The member's own cover state, as far as the client knows it.
     *
     * A *null* [Cover] means the profile has not loaded, and a [Cover] whose
     * [verifiedUntil] is null means the member has never been covered. Those two
     * must stay distinguishable, because they get opposite answers: an unloaded
     * profile is never nudged, an unverified one is. On the web the same
     * distinction is `undefined` against `null` in one parameter, which Kotlin
     * cannot express — a nullable `String?` would collapse both cases into null
     * and quietly recommend a badge to a member whose live cover simply has not
     * arrived yet. So the loaded-ness lives in the wrapper, where no call site
     * can lose it by writing `profile?.verifiedUntil`.
     */
    data class Cover(val verifiedUntil: String?) {
        companion object {
            fun of(profile: MemberProfile?): Cover? = profile?.let { Cover(it.verifiedUntil) }
        }
    }

    /**
     * Whether to recommend the badge. Four rules, in the order they are asked:
     *
     * 1. No [Cover] at all means the profile has not loaded yet, not that the
     *    member lacks a badge — so show nothing.
     * 2. Live cover is never nudged: a paying member is not asked to pay again
     *    from the inbox. Renewal has its own screen and its own countdown.
     * 3. A dismissal that cannot be read — a blank value, a corrupted one, a
     *    preference store that failed — counts as *no* dismissal rather than as
     *    dismissed forever. Losing a "not now" costs one card; losing the offer
     *    costs the feature.
     * 4. Otherwise the snooze window decides: more than [NUDGE_SNOOZE_DAYS] since
     *    the dismissal, and the offer is fair again.
     *
     * A recommendation, not a notification: nothing is written to the server, no
     * row exists in `my_inbox`, and no scheduler delivers it. The card is drawn
     * from state the client already has.
     */
    fun nudgeVisible(
        cover: Cover?,
        dismissedAt: String?,
        now: Instant = Instant.now(),
    ): Boolean {
        if (cover == null) return false
        if (isCoverActive(cover.verifiedUntil, now)) return false
        val dismissed = parseInstant(dismissedAt) ?: return true
        val snoozeMillis = NUDGE_SNOOZE_DAYS * 24L * 60L * 60L * 1000L
        return now.toEpochMilli() - dismissed.toEpochMilli() > snoozeMillis
    }
}
