package bd.info.bsdc.app.feature.badge

import bd.info.bsdc.app.core.common.BdInputRules
import bd.info.bsdc.app.core.common.BdMoneyFormatter
import bd.info.bsdc.app.core.common.VerifiedBadgeRule
import bd.info.bsdc.app.core.model.AppLanguage
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeParseException

/**
 * The rules and arithmetic behind the badge screens. No Android, no network and
 * no state in here, so every rule is a unit test rather than a screenshot
 * somebody has to take on a device.
 *
 * Migration 0208 is the authority on every number below, and the validators
 * delegate to [BdInputRules] and [BdMoneyFormatter] shared core rules — one NID pattern,
 * one mobile pattern, one taka, rather than a second copy free to drift. A form
 * that accepts what the database will refuse only moves the failure somewhere
 * worse: after somebody has typed their NID twice.
 *
 * This mirrors `main-site/src/lib/badge/badge-types.ts` field for field, so the
 * two platforms cannot disagree about what a member is allowed to submit.
 */
object BadgePolicy {

    const val NAME_MIN = 2
    const val NAME_MAX = 80
    const val ADDRESS_MAX = 200
    const val OCCUPATION_MAX = 80
    const val NOTE_MAX = 500
    const val URL_MAX = 500

    /** A rejection needs a reason the member can act on. The server floor is five. */
    const val REVIEW_NOTE_MIN = 5

    /** The fields the apply form can complain about, in the order it shows them. */
    enum class Field {
        PLAN,
        FULL_NAME,
        NID,
        DATE_OF_BIRTH,
        PHONE,
        ADDRESS,
        OCCUPATION,
        NOTE,
        SENDER,
        ACCOUNT_HOLDER,
        TXN,
        NID_FRONT,
        NID_BACK,
    }

    /**
     * The four states a badge can be in, which is what every screen branches on:
     * still covered, covered but lapsing, lapsed, or never bought.
     */
    enum class BadgeState { ACTIVE, RENEWAL_DUE, EXPIRED, NONE }

    /** How urgently the countdown should read. Decided here, not in a composable. */
    enum class Urgency { CALM, SOON, URGENT }

    // -----------------------------------------------------------------------
    // The identity rules
    // -----------------------------------------------------------------------

    /** Strips the spaces and dashes the server strips before it validates. */
    fun tidyDigits(input: String): String = input.filterNot { it.isWhitespace() || it == '-' }

    /** How many digits the NID has, so the hint can say which lengths are accepted. */
    fun nidDigitCount(input: String): Int = tidyDigits(input).count { it.isDigit() }

    /**
     * Ten, thirteen or seventeen digits — the database's rule, applied after
     * stripping what the database strips. [BdInputRules.isNid] only trims the ends,
     * so a member who typed `1234-5678-90` would otherwise be told their own
     * NID is invalid while the server would have accepted it.
     */
    fun nidIsValid(input: String): Boolean = BdInputRules.isNid(tidyDigits(input))

    /** A Bangladeshi mobile, with or without the country prefix. */
    fun mobileIsValid(input: String): Boolean = BdInputRules.isBdMobile(input)

    /** The number that will actually be stored, so the member can see it normalised. */
    fun mobileStoredAs(input: String): String = BdInputRules.normaliseBdMobile(input)

    /** A bKash transaction ID: four to forty characters. */
    fun txnIsValid(input: String): Boolean = BdInputRules.isTxnId(input)

    /**
     * A real calendar date, not merely a parseable one. The date of birth is
     * optional on the server — validated only when supplied — and may not be in
     * the future, so an empty string is valid here and `'2030-01-01'` is not.
     */
    fun dobIsValid(input: String, today: LocalDate = LocalDate.now()): Boolean {
        val value = input.trim()
        if (value.isEmpty()) return true
        val parsed = try {
            LocalDate.parse(value)
        } catch (_: DateTimeParseException) {
            return false
        } catch (_: java.time.DateTimeException) {
            return false
        }
        return !parsed.isAfter(today)
    }

    /** A rejection reason the server will accept. */
    fun reviewNoteIsAcceptable(note: String): Boolean = note.trim().length >= REVIEW_NOTE_MIN

    /**
     * Validates the whole form against the rules `badge_submit_application`
     * enforces and returns the offending fields with the same i18n keys the web
     * form uses. An empty map means the server should accept it.
     *
     * [knownPlanIds] is the ladder as loaded: while it is still arriving a
     * chosen plan is not second-guessed, so the form never accuses a member of
     * picking a plan that does not exist merely because the plans have not
     * landed yet.
     */
    fun validate(
        input: BadgeApplicationPayload,
        knownPlanIds: Set<String> = emptySet(),
        today: LocalDate = LocalDate.now(),
    ): Map<Field, String> {
        val errors = LinkedHashMap<Field, String>()

        val planId = input.plan_id.trim()
        when {
            planId.isEmpty() -> errors[Field.PLAN] = "badge.errors.planRequired"
            knownPlanIds.isNotEmpty() && planId !in knownPlanIds ->
                errors[Field.PLAN] = "badge.errors.planUnknown"
        }

        val fullName = input.full_name.trim()
        if (fullName.length !in NAME_MIN..NAME_MAX) errors[Field.FULL_NAME] = "badge.errors.fullName"

        if (!nidIsValid(input.nid_number)) errors[Field.NID] = "badge.errors.nid"
        if (!dobIsValid(input.date_of_birth, today)) errors[Field.DATE_OF_BIRTH] = "badge.errors.dob"
        if (!mobileIsValid(input.phone_number)) errors[Field.PHONE] = "badge.errors.phone"
        if (!mobileIsValid(input.sender_number)) errors[Field.SENDER] = "badge.errors.sender"

        val holder = input.account_holder.trim()
        if (holder.length !in NAME_MIN..NAME_MAX) {
            errors[Field.ACCOUNT_HOLDER] = "badge.errors.accountHolder"
        }
        if (!txnIsValid(input.txn_id)) errors[Field.TXN] = "badge.errors.txn"

        // These the server truncates rather than refuses, so a member who pasted
        // too much is told before they silently lose the end of it.
        if (input.address.trim().length > ADDRESS_MAX) errors[Field.ADDRESS] = "badge.errors.addressTooLong"
        if (input.occupation.trim().length > OCCUPATION_MAX) {
            errors[Field.OCCUPATION] = "badge.errors.occupationTooLong"
        }
        if (input.note_to_reviewer.trim().length > NOTE_MAX) errors[Field.NOTE] = "badge.errors.noteTooLong"
        if (input.nid_front_url.trim().length > URL_MAX) errors[Field.NID_FRONT] = "badge.errors.urlTooLong"
        if (input.nid_back_url.trim().length > URL_MAX) errors[Field.NID_BACK] = "badge.errors.urlTooLong"

        return errors
    }

    /** Whether the form is ready to send. */
    fun isValid(
        input: BadgeApplicationPayload,
        knownPlanIds: Set<String> = emptySet(),
    ): Boolean = validate(input, knownPlanIds).isEmpty()

    // -----------------------------------------------------------------------
    // Money and the ladder
    // -----------------------------------------------------------------------

    /** One taka rendering for the whole feature: 12000 poisha is ৳120. */
    fun taka(poisha: Long, language: AppLanguage): String =
        BdMoneyFormatter.formatTaka(poisha, language == AppLanguage.BN)

    fun planLabel(plan: BadgePlanDto, language: AppLanguage): String =
        if (language == AppLanguage.BN) plan.label_bn.ifBlank { plan.label_en } else plan.label_en

    fun planPerk(plan: BadgePlanDto, language: AppLanguage): String =
        if (language == AppLanguage.BN) plan.perk_bn.ifBlank { plan.perk_en } else plan.perk_en

    /** The word on the badge itself: "Verified" / "যাচাইকৃত". */
    fun badgeWord(plan: BadgePlanDto, language: AppLanguage): String =
        if (language == AppLanguage.BN) plan.badge_bn.ifBlank { plan.badge_en } else plan.badge_en

    fun applicationLabel(application: BadgeApplicationDto, language: AppLanguage): String =
        if (language == AppLanguage.BN) application.label_bn.ifBlank { application.label_en }
        else application.label_en

    /**
     * How much of the list price the member does not pay, as a whole percentage.
     * Zero when a plan is not discounted, so a "save 0%" pill is never drawn.
     */
    fun discountPercent(plan: BadgePlanDto): Int {
        if (plan.list_price_poisha <= 0L || plan.price_poisha >= plan.list_price_poisha) return 0
        val saved = plan.list_price_poisha - plan.price_poisha
        return Math.round(saved * 100.0 / plan.list_price_poisha).toInt()
    }

    /** The plan with the lowest cost per month — the one the ladder is selling. */
    fun bestValuePlan(plans: List<BadgePlanDto>): BadgePlanDto? =
        plans
            .filter { it.months > 0 && it.per_month_poisha > 0L }
            .minByOrNull { it.per_month_poisha }

    /** Orders the ladder the way it is meant to be read: shortest term first. */
    fun sortedPlans(plans: List<BadgePlanDto>): List<BadgePlanDto> =
        plans.sortedWith(
            compareBy<BadgePlanDto> { it.sort }
                .thenBy { it.months }
                .thenBy { it.id },
        )

    // -----------------------------------------------------------------------
    // The state of a badge
    // -----------------------------------------------------------------------

    fun stateOf(status: BadgeStatusDto?): BadgeState {
        if (status == null) return BadgeState.NONE
        if (status.is_verified) {
            return if (status.renewal_due) BadgeState.RENEWAL_DUE else BadgeState.ACTIVE
        }
        // Not covered now: either the term ran out, or there never was one.
        return if (status.verified_until != null) BadgeState.EXPIRED else BadgeState.NONE
    }

    /**
     * The same question the database answers with `bsdc.badge_is_active`, from a
     * timestamp a row already carries — so a list of members can show badges
     * without a round trip per author.
     *
     * Delegates to [VerifiedBadgeRule], which is where the feed, the comment
     * thread, search and the recommendation card ask the same question. The
     * arithmetic used to live here; it moved because a glyph beside a name in
     * `:feature:feed` cannot reach `:feature:badge`, and two copies of one
     * expiry is how a platform ends up showing a check on one screen and a
     * "buy the badge" card on the next.
     */
    fun isCoverActive(verifiedUntil: String?, now: Instant = Instant.now()): Boolean =
        VerifiedBadgeRule.isCoverActive(verifiedUntil, now)

    /** How long a dismissed recommendation stays dismissed. The rule's, not a second copy. */
    val NUDGE_SNOOZE_DAYS: Long get() = VerifiedBadgeRule.NUDGE_SNOOZE_DAYS

    /**
     * Whether to recommend the badge to this member, for any surface that has a
     * cover and a stored dismissal to hand. Same rule the inbox card and the
     * profile card are drawn from — see [VerifiedBadgeRule.nudgeVisible].
     */
    fun nudgeVisible(
        cover: VerifiedBadgeRule.Cover?,
        dismissedAt: String?,
        now: Instant = Instant.now(),
    ): Boolean = VerifiedBadgeRule.nudgeVisible(cover, dismissedAt, now)

    /**
     * How much of the bought term has been used, 0.0 to 1.0, for the progress
     * ring. A member who was never covered gets 0 rather than NaN, and a clock
     * that disagrees with the server is clamped instead of drawing an impossible
     * ring.
     */
    fun coverUsedFraction(status: BadgeStatusDto?, now: Instant = Instant.now()): Double {
        val from = parseInstant(status?.verified_since) ?: return 0.0
        val until = parseInstant(status?.verified_until) ?: return 0.0
        val totalMillis = until.toEpochMilli() - from.toEpochMilli()
        if (totalMillis <= 0L) return 0.0
        val elapsed = now.toEpochMilli() - from.toEpochMilli()
        if (elapsed <= 0L) return 0.0
        return (elapsed.toDouble() / totalMillis).coerceIn(0.0, 1.0)
    }

    fun urgencyOf(daysRemaining: Int): Urgency = when {
        daysRemaining <= 3 -> Urgency.URGENT
        daysRemaining <= 7 -> Urgency.SOON
        else -> Urgency.CALM
    }

    /**
     * Parses what Postgres hands back — `2027-01-11T09:46:37.181+00:00` — and
     * also a `Z` suffix and a bare date, because a row read from an older
     * migration or a cached payload should not decide whether a badge shows.
     */
    fun parseInstant(raw: String?): Instant? = VerifiedBadgeRule.parseInstant(raw)

    // -----------------------------------------------------------------------
    // When a renewal would run to
    // -----------------------------------------------------------------------

    /**
     * The instant a renewal starts counting from: the current expiry while cover
     * is still running, and now once it has lapsed.
     *
     * This is not a convenience, it is the promise the renew screen is allowed to
     * make, and it is the same promise `badge_admin_decide_application` keeps
     * with `greatest(now(), verified_until)` under a row lock — so paying early
     * forfeits none of the days a member already bought. A screen that projected
     * from `now` unconditionally would quote a date the database then refuses to
     * honour, which is the one way this feature could tell somebody a lie about
     * money.
     */
    fun renewalStartsFrom(status: BadgeStatusDto?, now: Instant = Instant.now()): Instant {
        val until = parseInstant(status?.verified_until) ?: return now
        return if (until.isAfter(now)) until else now
    }

    /**
     * When that renewal would end: whole months on from the start, clamped the
     * way Postgres `make_interval` clamps, because the approval runs this same
     * arithmetic in the database and the two answers have to agree. 31 January
     * plus one month is 28 February — 29 in a leap year — and never 3 March.
     *
     * Done on a UTC calendar date so no device time zone can move the day, with
     * the time of day carried across unchanged.
     */
    fun renewalEndsOn(startsFrom: Instant, months: Int): Instant {
        val wholeMonths = if (months < 0) 0 else months
        val zoned = startsFrom.atZone(ZoneOffset.UTC)
        return zoned.toLocalDate()
            .plusMonths(wholeMonths.toLong())
            .atTime(zoned.toLocalTime())
            .toInstant(ZoneOffset.UTC)
    }

    // -----------------------------------------------------------------------
    // What the badge pays for
    // -----------------------------------------------------------------------

    /** The ranking the analytics explain: likes count three, comments five. */
    fun postScore(likes: Long, comments: Long, views: Long): Long = likes * 3 + comments * 5 + views

    /**
     * A sentence's worth of change between two windows, as a whole percentage,
     * for "up 12% on the last 30 days". Null when there is nothing to compare
     * against, so the UI omits the pill rather than claiming a rise from zero.
     */
    fun changePercent(current: Long, previous: Long): Int? {
        if (previous <= 0L) return null
        return Math.round((current - previous) * 100.0 / previous).toInt()
    }

    // -----------------------------------------------------------------------
    // What a member has spent
    // -----------------------------------------------------------------------

    /** Counts only what was approved, so a refusal is not a purchase. */
    fun approvedMonths(rows: List<BadgeApplicationDto>): Int =
        rows.filter { it.status == "approved" }.sumOf { it.months }

    fun approvedPoisha(rows: List<BadgeApplicationDto>): Long =
        rows.filter { it.status == "approved" }.sumOf { it.amount_poisha }

    /** The request still waiting, if there is one — the form's reason to wait. */
    fun pendingRequest(rows: List<BadgeApplicationDto>): BadgeApplicationDto? =
        rows.firstOrNull { it.status == "pending" }
}
