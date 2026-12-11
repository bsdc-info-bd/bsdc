package bd.info.bsdc.app.feature.badge

import bd.info.bsdc.app.core.common.VerifiedBadgeRule
import bd.info.bsdc.app.core.model.AppLanguage
import java.time.Instant
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The badge's rules, exercised without a device or a network.
 *
 * Every expectation here is a rule migration 0208 enforces, so a test that
 * passes while the database disagrees is a bug in the test. The plan prices are
 * the ones the migration seeds.
 */
class BadgePolicyTest {

    private val monthly = BadgePlanDto(
        id = "monthly", sort = 1, months = 1,
        price_poisha = 12_000, list_price_poisha = 20_000,
        per_month_poisha = 12_000, saved_poisha = 8_000,
        label_en = "1 month", label_bn = "১ মাস",
        perk_en = "Verified badge, priority in feed", perk_bn = "ভেরিফাইড ব্যাজ, ফিডে অগ্রাধিকার",
        badge_en = "Verified", badge_bn = "যাচাইকৃত",
    )

    private val ladder = listOf(
        monthly,
        monthly.copy(id = "quarterly", sort = 2, months = 3, price_poisha = 33_000,
            list_price_poisha = 60_000, per_month_poisha = 11_000, label_en = "3 months"),
        monthly.copy(id = "half-year", sort = 3, months = 6, price_poisha = 60_000,
            list_price_poisha = 120_000, per_month_poisha = 10_000, label_en = "6 months"),
        monthly.copy(id = "yearly", sort = 4, months = 12, price_poisha = 108_000,
            list_price_poisha = 240_000, per_month_poisha = 9_000, label_en = "12 months"),
    )

    private val filled = BadgeApplicationPayload(
        plan_id = "monthly",
        full_name = "Rifat Ahmed",
        nid_number = "1234567890",
        date_of_birth = "1998-04-01",
        phone_number = "01712345678",
        address = "Sylhet, Bangladesh",
        occupation = "Software engineer",
        note_to_reviewer = "Happy to provide more documents.",
        sender_number = "01712345678",
        account_holder = "Rifat Ahmed",
        txn_id = "BKSH0001",
    )

    private val covered = BadgeStatusDto(
        is_verified = true,
        verified_since = "2026-12-11T09:00:00.000+00:00",
        verified_until = "2027-01-11T09:00:00.000+00:00",
        days_remaining = 31,
        lifetime_months = 1,
        lifetime_poisha = 12_000,
    )

    // -----------------------------------------------------------------------
    // Identity
    // -----------------------------------------------------------------------

    @Test
    fun `nid accepts ten thirteen and seventeen digits and nothing between`() {
        assertTrue(BadgePolicy.nidIsValid("1234567890"))
        assertTrue(BadgePolicy.nidIsValid("1998123456789"))
        assertTrue(BadgePolicy.nidIsValid("19981234567890123"))
        assertFalse(BadgePolicy.nidIsValid("12345"))
        assertFalse(BadgePolicy.nidIsValid("12345678901"))
        assertFalse(BadgePolicy.nidIsValid("123456789012"))
        assertFalse(BadgePolicy.nidIsValid("abcdefghij"))
        assertFalse(BadgePolicy.nidIsValid(""))
    }

    @Test
    fun `nid strips the spaces and dashes a member types, as the server does`() {
        // The server strips before it validates, so the client must too: without
        // this a correctly typed NID is called wrong on the handset and accepted
        // by the database, which reads as the form lying.
        assertTrue(BadgePolicy.nidIsValid("1234-5678-90"))
        assertTrue(BadgePolicy.nidIsValid("1234 5678 90"))
        assertEquals("1234567890", BadgePolicy.tidyDigits("1234-5678 90"))
        assertEquals(13, BadgePolicy.nidDigitCount("1998-1234-5678-9"))
    }

    @Test
    fun `mobile accepts the country prefix and normalises it away`() {
        assertTrue(BadgePolicy.mobileIsValid("01712345678"))
        assertTrue(BadgePolicy.mobileIsValid("+8801712345678"))
        assertTrue(BadgePolicy.mobileIsValid("8801712345678"))
        assertFalse(BadgePolicy.mobileIsValid("01212345678"))
        assertFalse(BadgePolicy.mobileIsValid("1712345678"))
        assertEquals("01712345678", BadgePolicy.mobileStoredAs("+8801712345678"))
    }

    @Test
    fun `transaction id is four to forty characters`() {
        assertTrue(BadgePolicy.txnIsValid("BKSH0001"))
        assertFalse(BadgePolicy.txnIsValid("AB"))
        assertFalse(BadgePolicy.txnIsValid("x".repeat(41)))
    }

    @Test
    fun `date of birth is optional but never in the future`() {
        val today = LocalDate.of(2026, 12, 11)
        assertTrue(BadgePolicy.dobIsValid("", today))
        assertTrue(BadgePolicy.dobIsValid("1998-04-01", today))
        assertTrue(BadgePolicy.dobIsValid("2026-12-11", today))
        assertFalse(BadgePolicy.dobIsValid("2026-12-12", today))
        // Not merely parseable: the thirtieth of February is not a birthday.
        assertFalse(BadgePolicy.dobIsValid("1998-02-30", today))
        assertTrue(BadgePolicy.dobIsValid("2024-02-29", today))
        assertFalse(BadgePolicy.dobIsValid("2023-02-29", today))
        assertFalse(BadgePolicy.dobIsValid("01/04/1998", today))
        assertFalse(BadgePolicy.dobIsValid("not-a-date", today))
    }

    // -----------------------------------------------------------------------
    // The form
    // -----------------------------------------------------------------------

    @Test
    fun `a complete form reports nothing`() {
        assertEquals(emptyMap<BadgePolicy.Field, String>(), BadgePolicy.validate(filled, setOf("monthly")))
        assertTrue(BadgePolicy.isValid(filled, setOf("monthly")))
    }

    @Test
    fun `an empty form reports every problem at once`() {
        // One pass, not one complaint per submit: a member should not discover
        // the seventh problem after fixing the first six.
        val blank = BadgeApplicationPayload(
            plan_id = "", full_name = "", nid_number = "12", phone_number = "no",
            sender_number = "", account_holder = "", txn_id = "AB",
        )
        val errors = BadgePolicy.validate(blank, setOf("monthly"))
        assertEquals("badge.errors.planRequired", errors[BadgePolicy.Field.PLAN])
        assertEquals("badge.errors.fullName", errors[BadgePolicy.Field.FULL_NAME])
        assertEquals("badge.errors.nid", errors[BadgePolicy.Field.NID])
        assertEquals("badge.errors.phone", errors[BadgePolicy.Field.PHONE])
        assertEquals("badge.errors.sender", errors[BadgePolicy.Field.SENDER])
        assertEquals("badge.errors.accountHolder", errors[BadgePolicy.Field.ACCOUNT_HOLDER])
        assertEquals("badge.errors.txn", errors[BadgePolicy.Field.TXN])
        assertTrue(errors.size >= 7)
    }

    @Test
    fun `a plan that is not on offer is refused, but not while the ladder is loading`() {
        assertEquals(
            "badge.errors.planUnknown",
            BadgePolicy.validate(filled.copy(plan_id = "lifetime"), setOf("monthly"))[BadgePolicy.Field.PLAN],
        )
        assertNull(BadgePolicy.validate(filled.copy(plan_id = "lifetime"), emptySet())[BadgePolicy.Field.PLAN])
    }

    @Test
    fun `over-long fields the server truncates are flagged before they are cut`() {
        val errors = BadgePolicy.validate(
            filled.copy(
                address = "x".repeat(201),
                occupation = "y".repeat(81),
                note_to_reviewer = "z".repeat(501),
            ),
        )
        assertEquals("badge.errors.addressTooLong", errors[BadgePolicy.Field.ADDRESS])
        assertEquals("badge.errors.occupationTooLong", errors[BadgePolicy.Field.OCCUPATION])
        assertEquals("badge.errors.noteTooLong", errors[BadgePolicy.Field.NOTE])
    }

    @Test
    fun `a rejection reason has to be a reason`() {
        assertFalse(BadgePolicy.reviewNoteIsAcceptable("no"))
        assertFalse(BadgePolicy.reviewNoteIsAcceptable("   no  "))
        assertTrue(BadgePolicy.reviewNoteIsAcceptable("The receipt does not match."))
    }

    // -----------------------------------------------------------------------
    // Money and the ladder
    // -----------------------------------------------------------------------

    @Test
    fun `the discount is read off the list price, never trusted from a stored figure`() {
        assertEquals(40, BadgePolicy.discountPercent(monthly))
        assertEquals(55, BadgePolicy.discountPercent(ladder.last()))
        assertEquals(0, BadgePolicy.discountPercent(monthly.copy(price_poisha = 20_000)))
        assertEquals(0, BadgePolicy.discountPercent(monthly.copy(list_price_poisha = 0)))
    }

    @Test
    fun `the yearly plan is the best value because its month is cheapest`() {
        assertEquals("yearly", BadgePolicy.bestValuePlan(ladder)?.id)
        assertNull(BadgePolicy.bestValuePlan(emptyList()))
        assertNull(BadgePolicy.bestValuePlan(listOf(monthly.copy(months = 0, per_month_poisha = 0))))
    }

    @Test
    fun `the ladder is ordered by sort, then term, then id`() {
        val shuffled = listOf(ladder[3], ladder[1], ladder[0], ladder[2])
        assertEquals(
            listOf("monthly", "quarterly", "half-year", "yearly"),
            BadgePolicy.sortedPlans(shuffled).map { it.id },
        )
        val tied = listOf(
            monthly.copy(id = "b", sort = 1, months = 6),
            monthly.copy(id = "a", sort = 1, months = 6),
        )
        assertEquals(listOf("a", "b"), BadgePolicy.sortedPlans(tied).map { it.id })
        // Sorting must not reorder the caller's list.
        val original = mutableListOf(ladder[2], ladder[0])
        BadgePolicy.sortedPlans(original)
        assertEquals("half-year", original[0].id)
    }

    @Test
    fun `money is rendered once, by the marketplace formatter`() {
        assertEquals("৳120", BadgePolicy.taka(12_000, AppLanguage.EN))
        assertEquals("৳120.50", BadgePolicy.taka(12_050, AppLanguage.EN))
        // Bangla digits in a Bangla UI, from the same implementation the shops use.
        assertEquals("৳১২০", BadgePolicy.taka(12_000, AppLanguage.BN))
    }

    @Test
    fun `labels fall back to English rather than rendering blank in Bangla`() {
        assertEquals("১ মাস", BadgePolicy.planLabel(monthly, AppLanguage.BN))
        assertEquals("1 month", BadgePolicy.planLabel(monthly, AppLanguage.EN))
        val untranslated = monthly.copy(label_bn = "", perk_bn = "", badge_bn = "")
        assertEquals("1 month", BadgePolicy.planLabel(untranslated, AppLanguage.BN))
        assertEquals("Verified", BadgePolicy.badgeWord(untranslated, AppLanguage.BN))
        assertTrue(BadgePolicy.planPerk(monthly, AppLanguage.BN).isNotBlank())
    }

    // -----------------------------------------------------------------------
    // State
    // -----------------------------------------------------------------------

    @Test
    fun `a badge is active, lapsing, lapsed, or never bought`() {
        assertEquals(BadgePolicy.BadgeState.ACTIVE, BadgePolicy.stateOf(covered))
        assertEquals(BadgePolicy.BadgeState.RENEWAL_DUE, BadgePolicy.stateOf(covered.copy(renewal_due = true)))
        assertEquals(BadgePolicy.BadgeState.EXPIRED, BadgePolicy.stateOf(covered.copy(is_verified = false)))
        assertEquals(
            BadgePolicy.BadgeState.NONE,
            BadgePolicy.stateOf(covered.copy(is_verified = false, verified_until = null, verified_since = null)),
        )
        assertEquals(BadgePolicy.BadgeState.NONE, BadgePolicy.stateOf(null))
    }

    @Test
    fun `cover is live exactly while the timestamp is in the future`() {
        val now = Instant.parse("2026-12-11T12:00:00Z")
        assertTrue(BadgePolicy.isCoverActive("2027-01-11T09:00:00.000+00:00", now))
        assertFalse(BadgePolicy.isCoverActive("2026-12-11T11:59:59.000+00:00", now))
        assertFalse(BadgePolicy.isCoverActive(null, now))
        assertFalse(BadgePolicy.isCoverActive("", now))
        assertFalse(BadgePolicy.isCoverActive("not-a-date", now))
    }

    @Test
    fun `the cover ring is a fraction, and clamps a disagreeing clock`() {
        // A thirty-day window, so the halfway point is exact rather than 15/31.
        val thirtyDays = covered.copy(
            verified_since = "2026-12-11T09:00:00.000+00:00",
            verified_until = "2027-01-10T09:00:00.000+00:00",
        )
        val half = BadgePolicy.coverUsedFraction(thirtyDays, Instant.parse("2026-12-26T09:00:00Z"))
        assertEquals(0.5, half, 0.0000001)
        assertEquals(0.0, BadgePolicy.coverUsedFraction(covered, Instant.parse("2026-12-11T09:00:00Z")), 0.0000001)
        assertEquals(1.0, BadgePolicy.coverUsedFraction(covered, Instant.parse("2028-01-01T00:00:00Z")), 0.0000001)
        assertEquals(0.0, BadgePolicy.coverUsedFraction(null), 0.0000001)
        assertEquals(0.0, BadgePolicy.coverUsedFraction(covered.copy(verified_since = null)), 0.0000001)
        // A row whose expiry precedes its start would otherwise divide by a
        // negative and draw an impossible ring.
        val inverted = covered.copy(
            verified_since = "2027-01-11T09:00:00.000+00:00",
            verified_until = "2026-12-11T09:00:00.000+00:00",
        )
        assertEquals(0.0, BadgePolicy.coverUsedFraction(inverted), 0.0000001)
    }

    @Test
    fun `the countdown bands so the colour is not decided in a composable`() {
        assertEquals(BadgePolicy.Urgency.CALM, BadgePolicy.urgencyOf(31))
        assertEquals(BadgePolicy.Urgency.SOON, BadgePolicy.urgencyOf(7))
        assertEquals(BadgePolicy.Urgency.SOON, BadgePolicy.urgencyOf(4))
        assertEquals(BadgePolicy.Urgency.URGENT, BadgePolicy.urgencyOf(3))
        assertEquals(BadgePolicy.Urgency.URGENT, BadgePolicy.urgencyOf(0))
    }

    @Test
    fun `timestamps parse in the shape Postgres returns, and fail soft otherwise`() {
        assertEquals(
            Instant.parse("2027-01-11T09:46:37.181Z"),
            BadgePolicy.parseInstant("2027-01-11T09:46:37.181+00:00"),
        )
        assertEquals(Instant.parse("2027-01-11T09:46:37Z"), BadgePolicy.parseInstant("2027-01-11T09:46:37Z"))
        assertEquals(Instant.parse("2027-01-11T00:00:00Z"), BadgePolicy.parseInstant("2027-01-11"))
        assertNull(BadgePolicy.parseInstant("nonsense"))
        assertNull(BadgePolicy.parseInstant(null))
        assertNull(BadgePolicy.parseInstant("   "))
    }

    // -----------------------------------------------------------------------
    // What the badge pays for, and what it cost
    // -----------------------------------------------------------------------

    @Test
    fun `the ranking is likes times three plus comments times five plus views`() {
        assertEquals(150L, BadgePolicy.postScore(10, 4, 100))
        assertEquals(0L, BadgePolicy.postScore(0, 0, 0))
        // A comment is worth more than a like, and both beat a view.
        assertTrue(BadgePolicy.postScore(0, 1, 0) > BadgePolicy.postScore(0, 0, 4))
        assertTrue(BadgePolicy.postScore(1, 0, 0) > BadgePolicy.postScore(0, 0, 2))
    }

    @Test
    fun `a change is only claimed when there is something to compare against`() {
        assertEquals(20, BadgePolicy.changePercent(120, 100))
        assertEquals(-50, BadgePolicy.changePercent(50, 100))
        assertNull(BadgePolicy.changePercent(50, 0))
        assertNull(BadgePolicy.changePercent(50, -5))
    }

    @Test
    fun `only approvals count as months bought and poisha spent`() {
        val rows = listOf(
            application("a1", "approved", months = 1, amount = 12_000),
            application("a2", "approved", months = 12, amount = 108_000),
            application("a3", "rejected", months = 3, amount = 33_000),
            application("p", "pending", months = 6, amount = 60_000),
        )
        assertEquals(13, BadgePolicy.approvedMonths(rows))
        assertEquals(120_000L, BadgePolicy.approvedPoisha(rows))
        assertEquals(0, BadgePolicy.approvedMonths(emptyList()))
        assertEquals("p", BadgePolicy.pendingRequest(rows)?.id)
        assertNull(BadgePolicy.pendingRequest(rows.take(2)))
    }

    private fun application(id: String, status: String, months: Int, amount: Long) =
        BadgeApplicationDto(id = id, status = status, months = months, amount_poisha = amount)

    // -----------------------------------------------------------------------
    // When a renewal would run to
    //
    // The database performs this arithmetic in `badge_admin_decide_application`
    // with `make_interval`, so these expectations are the server's, transcribed.
    // A projection that disagrees is a quoted date the approval will not honour.
    // -----------------------------------------------------------------------

    @Test
    fun `a renewal starts from the expiry that is still running, not from now`() {
        val now = Instant.parse("2026-12-11T12:00:00Z")
        val covered = BadgeStatusDto(
            is_verified = true,
            verified_until = "2027-01-11T12:00:00Z",
            verified_since = "2026-12-11T12:00:00Z",
        )
        assertEquals(
            Instant.parse("2027-01-11T12:00:00Z"),
            BadgePolicy.renewalStartsFrom(covered, now),
        )
    }

    @Test
    fun `a renewal starts from now once cover has lapsed`() {
        val now = Instant.parse("2026-12-11T12:00:00Z")
        val lapsed = BadgeStatusDto(is_verified = false, verified_until = "2026-11-01T00:00:00Z")
        assertEquals(now, BadgePolicy.renewalStartsFrom(lapsed, now))
    }

    @Test
    fun `a renewal starts from now for a member who never bought cover`() {
        val now = Instant.parse("2026-12-11T12:00:00Z")
        assertEquals(now, BadgePolicy.renewalStartsFrom(null, now))
        assertEquals(now, BadgePolicy.renewalStartsFrom(BadgeStatusDto(), now))
    }

    @Test
    fun `whole months are added and the time of day is kept`() {
        val start = Instant.parse("2026-12-11T09:46:37Z")
        assertEquals(
            Instant.parse("2027-01-11T09:46:37Z"),
            BadgePolicy.renewalEndsOn(start, 1),
        )
        assertEquals(
            Instant.parse("2027-12-11T09:46:37Z"),
            BadgePolicy.renewalEndsOn(start, 12),
        )
    }

    @Test
    fun `a month that is too short clamps the day instead of spilling into the next one`() {
        // Postgres make_interval(months => 1) on 31 January lands on the last day
        // of February. Rolling into March would quote a term nobody bought.
        assertEquals(
            Instant.parse("2027-02-28T00:00:00Z"),
            BadgePolicy.renewalEndsOn(Instant.parse("2027-01-31T00:00:00Z"), 1),
        )
        assertEquals(
            Instant.parse("2024-02-29T00:00:00Z"),
            BadgePolicy.renewalEndsOn(Instant.parse("2024-01-31T00:00:00Z"), 1),
        )
        // A leap day renewed for a year lands on the last day of a shorter month.
        assertEquals(
            Instant.parse("2025-02-28T00:00:00Z"),
            BadgePolicy.renewalEndsOn(Instant.parse("2024-02-29T00:00:00Z"), 12),
        )
    }

    @Test
    fun `a renewal of zero or negative months changes nothing`() {
        val start = Instant.parse("2026-12-11T09:46:37Z")
        assertEquals(start, BadgePolicy.renewalEndsOn(start, 0))
        assertEquals(start, BadgePolicy.renewalEndsOn(start, -6))
    }

    @Test
    fun `the cover and recommendation questions are the shared rule's answers`() {
        val now = Instant.parse("2026-06-01T12:00:00Z")

        // BadgePolicy delegates rather than deciding: a badge screen and a feed
        // glyph that disagree about one member is the failure this pairing
        // exists to prevent, and the feed cannot import this feature to ask it.
        assertEquals(
            VerifiedBadgeRule.isCoverActive("2027-01-11T09:46:37Z", now),
            BadgePolicy.isCoverActive("2027-01-11T09:46:37Z", now),
        )
        assertTrue(BadgePolicy.isCoverActive(now.plusSeconds(1).toString(), now))
        assertFalse(BadgePolicy.isCoverActive(now.toString(), now))
        assertFalse(BadgePolicy.isCoverActive(null, now))

        assertEquals(VerifiedBadgeRule.NUDGE_SNOOZE_DAYS, BadgePolicy.NUDGE_SNOOZE_DAYS)
        assertEquals(VerifiedBadgeRule.parseInstant("2027-01-11"), BadgePolicy.parseInstant("2027-01-11"))

        val lapsed = VerifiedBadgeRule.Cover(now.minusSeconds(86_400).toString())
        val live = VerifiedBadgeRule.Cover(now.plusSeconds(86_400).toString())
        assertTrue(BadgePolicy.nudgeVisible(lapsed, null, now))
        assertFalse(BadgePolicy.nudgeVisible(lapsed, now.minusSeconds(3_600).toString(), now))
        assertTrue(BadgePolicy.nudgeVisible(lapsed, now.minusSeconds(15L * 86_400).toString(), now))
        assertFalse(BadgePolicy.nudgeVisible(live, null, now))
        assertFalse(BadgePolicy.nudgeVisible(null, null, now))
    }
}
