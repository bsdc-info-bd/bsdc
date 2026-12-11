package bd.info.bsdc.app.core.common

import bd.info.bsdc.app.core.common.VerifiedBadgeRule.Cover
import bd.info.bsdc.app.core.model.MemberProfile
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The badge rule every surface shares, tested on the JVM: no device, no emulator,
 * no screenshot anybody has to take by hand.
 *
 * These cases are the web's cases — `badge-types.test.ts` asserts the same six
 * shapes of `badgeNudgeVisible`, and `t118`/`t119` prove the column the rule
 * reads. The point of the file is that a rule with three copies drifts, and the
 * copies are only worth having while a test holds each one to the same answers.
 */
class VerifiedBadgeRuleTest {

    private val now: Instant = Instant.parse("2026-06-01T12:00:00Z")

    private fun daysFromNow(days: Long): String =
        now.plusSeconds(days * 24L * 60L * 60L).toString()

    @Test
    fun `a cover state that has not loaded is not a member without a badge`() {
        // A null Cover means "still loading", and a Cover whose verifiedUntil is
        // null means "never covered". The two get opposite answers, which is why
        // the loaded-ness lives in the wrapper rather than in a nullable String.
        assertFalse(VerifiedBadgeRule.nudgeVisible(cover = null, dismissedAt = null, now = now))
        assertFalse(VerifiedBadgeRule.nudgeVisible(cover = null, dismissedAt = daysFromNow(-40), now = now))
        assertTrue(VerifiedBadgeRule.nudgeVisible(cover = Cover(null), dismissedAt = null, now = now))
    }

    @Test
    fun `live cover is never nudged`() {
        assertFalse(VerifiedBadgeRule.nudgeVisible(Cover(daysFromNow(30)), null, now))
        assertFalse(VerifiedBadgeRule.nudgeVisible(Cover(daysFromNow(1)), daysFromNow(-400), now))
    }

    @Test
    fun `a lapsed or never-bought cover is offered`() {
        assertTrue(VerifiedBadgeRule.nudgeVisible(Cover(daysFromNow(-1)), null, now))
        assertTrue(VerifiedBadgeRule.nudgeVisible(Cover(""), null, now))
        assertTrue(VerifiedBadgeRule.nudgeVisible(Cover("not a timestamp"), null, now))
    }

    @Test
    fun `a dismissal snoozes the offer for fourteen days`() {
        assertEquals(14L, VerifiedBadgeRule.NUDGE_SNOOZE_DAYS)
        assertFalse(VerifiedBadgeRule.nudgeVisible(Cover(daysFromNow(-30)), daysFromNow(-2), now))
        assertFalse(VerifiedBadgeRule.nudgeVisible(Cover(daysFromNow(-30)), daysFromNow(-14), now))
        assertTrue(VerifiedBadgeRule.nudgeVisible(Cover(daysFromNow(-30)), daysFromNow(-15), now))
    }

    @Test
    fun `a dismissal that cannot be read counts as no dismissal`() {
        // Losing a "not now" costs one card. Treating garbage as dismissed
        // forever would cost the member the offer entirely.
        val lapsed = Cover(daysFromNow(-30))
        assertTrue(VerifiedBadgeRule.nudgeVisible(lapsed, "", now))
        assertTrue(VerifiedBadgeRule.nudgeVisible(lapsed, "   ", now))
        assertTrue(VerifiedBadgeRule.nudgeVisible(lapsed, "yesterday-ish", now))
    }

    @Test
    fun `a cover is read from a profile row, and no row means no cover`() {
        assertNull(Cover.of(null))
        assertEquals(Cover(null), Cover.of(MemberProfile(uid = "u1")))
        assertEquals(Cover("2027-01-11T09:46:37Z"), Cover.of(MemberProfile(uid = "u1", verifiedUntil = "2027-01-11T09:46:37Z")))
    }

    @Test
    fun `cover ends exactly now`() {
        // The server compares verified_until > now(), so an expiry of this very
        // instant has already ended and the check must not outlive it.
        assertFalse(VerifiedBadgeRule.isCoverActive(now.toString(), now))
        assertTrue(VerifiedBadgeRule.isCoverActive(now.plusSeconds(1).toString(), now))
        assertFalse(VerifiedBadgeRule.isCoverActive(null, now))
    }

    @Test
    fun `parses every shape postgres hands back`() {
        // The fraction survives: truncating it would make two different
        // expiries compare equal, and the comparison is the whole rule.
        assertEquals(
            Instant.parse("2027-01-11T09:46:37.181Z"),
            VerifiedBadgeRule.parseInstant("2027-01-11T09:46:37.181+00:00"),
        )
        assertEquals(Instant.parse("2027-01-11T09:46:37Z"), VerifiedBadgeRule.parseInstant("2027-01-11T09:46:37Z"))
        assertEquals(Instant.parse("2027-01-11T00:00:00Z"), VerifiedBadgeRule.parseInstant("2027-01-11"))
        assertEquals(Instant.parse("2027-01-11T09:46:37Z"), VerifiedBadgeRule.parseInstant("  2027-01-11T09:46:37Z  "))
        assertNull(VerifiedBadgeRule.parseInstant(null))
        assertNull(VerifiedBadgeRule.parseInstant(""))
        assertNull(VerifiedBadgeRule.parseInstant("verified"))
    }

    @Test
    fun `the glyph and the card both say something, in both languages`() {
        val sentences = listOf(
            VerifiedBadgeRule.glyphLabel(false) to VerifiedBadgeRule.glyphLabel(true),
            VerifiedBadgeRule.nudgeTitle(false) to VerifiedBadgeRule.nudgeTitle(true),
            VerifiedBadgeRule.nudgeBody(false) to VerifiedBadgeRule.nudgeBody(true),
            VerifiedBadgeRule.nudgeAction(false) to VerifiedBadgeRule.nudgeAction(true),
            VerifiedBadgeRule.nudgeDismiss(false) to VerifiedBadgeRule.nudgeDismiss(true),
        )
        sentences.forEach { (en, bn) ->
            assertTrue("blank English copy", en.isNotBlank())
            assertTrue("blank Bangla copy", bn.isNotBlank())
            // The failure this guards is the web's: an untranslated string that
            // renders as its own key path, or as the English beside a Bangla
            // reader, and nothing in the build notices.
            assertNotEquals("Bangla copy is the English copy: $en", en, bn)
        }
    }

    @Test
    fun `the words are the web's words`() {
        assertEquals("Verified badge", VerifiedBadgeRule.nudgeTitle(false))
        assertEquals("See the plans and apply.", VerifiedBadgeRule.nudgeBody(false))
        assertEquals("See plans", VerifiedBadgeRule.nudgeAction(false))
        assertEquals("Not now", VerifiedBadgeRule.nudgeDismiss(false))
        assertEquals("ভেরিফাইড ব্যাজ", VerifiedBadgeRule.nudgeTitle(true))
        assertEquals("প্ল্যান দেখুন এবং আবেদন করুন।", VerifiedBadgeRule.nudgeBody(true))
        assertEquals("প্ল্যান দেখুন", VerifiedBadgeRule.nudgeAction(true))
        assertEquals("এখন নয়", VerifiedBadgeRule.nudgeDismiss(true))
        assertEquals("Verified", VerifiedBadgeRule.glyphLabel(false))
        assertEquals("যাচাইকৃত", VerifiedBadgeRule.glyphLabel(true))
    }
}
