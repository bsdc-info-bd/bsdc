package bd.info.bsdc.app.feature.badge

import bd.info.bsdc.app.core.model.AppLanguage
import java.lang.reflect.Modifier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The badge's copy, checked as data rather than looked at on a device.
 *
 * Nothing else in the build proves a translation exists. On the web the same
 * gap shipped a namespace of keys that no locale defined, and every screen
 * rendered the key path beside a form field while the whole suite stayed green:
 * a missing translation is not an error, it is a string that happens to contain
 * dots. These tests walk the copy object instead, so a sentence added to one
 * language and forgotten in the other fails here.
 */
class BadgeCopyTest {

    private val en = badgeStrings(AppLanguage.EN)
    private val bn = badgeStrings(AppLanguage.BN)

    /** The plain sentences, read off the data class rather than listed by hand. */
    private val stringFields = BadgeStrings::class.java.declaredFields.filter { field ->
        !Modifier.isStatic(field.modifiers) && field.type == String::class.java
    }

    @Test
    fun `every plain sentence exists in both languages`() {
        assertTrue("the copy object has no sentences to check", stringFields.size >= 50)
        for (field in stringFields) {
            field.isAccessible = true
            val english = field.get(en) as String
            val bangla = field.get(bn) as String
            assertTrue("${field.name} is blank in English", english.isNotBlank())
            assertTrue("${field.name} is blank in Bangla", bangla.isNotBlank())
        }
    }

    @Test
    fun `no Bangla sentence is left as the English one`() {
        // A translation that was never written is usually a copy of the source,
        // and a screen full of English in the Bangla app reads as a broken app
        // rather than as an untranslated one.
        for (field in stringFields) {
            field.isAccessible = true
            assertNotEquals(
                "${field.name} is identical in both languages",
                field.get(en),
                field.get(bn),
            )
        }
    }

    @Test
    fun `every sentence that takes an argument exists in both languages`() {
        // Exercised with real arguments, because a lambda field can be non-null
        // and still produce an empty string.
        val date = "11 January 2027"
        val pairs = listOf(
            "wasPrice" to (en.wasPrice("৳200") to bn.wasPrice("৳200")),
            "youSave" to (en.youSave("৳80") to bn.youSave("৳80")),
            "monthsOfCover" to (en.monthsOfCover(3) to bn.monthsOfCover(3)),
            "monthsOfCoverOne" to (en.monthsOfCover(1) to bn.monthsOfCover(1)),
            "alreadyVerified" to (en.alreadyVerified(date) to bn.alreadyVerified(date)),
            "stateActiveBody" to (en.stateActiveBody(date) to bn.stateActiveBody(date)),
            "stateRenewalBody" to (en.stateRenewalBody(date) to bn.stateRenewalBody(date)),
            "stateExpiredBody" to (en.stateExpiredBody(date) to bn.stateExpiredBody(date)),
            "daysLeft" to (en.daysLeft(9) to bn.daysLeft(9)),
            "coverProgressLabel" to (en.coverProgressLabel(date) to bn.coverProgressLabel(date)),
            "lifetimeValue" to (en.lifetimeValue(6, "৳600") to bn.lifetimeValue(6, "৳600")),
            "paymentIntro" to (en.paymentIntro("01700000000", "৳120") to bn.paymentIntro("01700000000", "৳120")),
            "senderHint" to (en.senderHint("01712345678") to bn.senderHint("01712345678")),
            "receiptBody" to (en.receiptBody("৳120", 1) to bn.receiptBody("৳120", 1)),
            "requestedOn" to (en.requestedOn(date) to bn.requestedOn(date)),
            "coverRange" to (en.coverRange(date, date) to bn.coverRange(date, date)),
        )
        for ((name, sentence) in pairs) {
            assertTrue("$name is blank in English", sentence.first.isNotBlank())
            assertTrue("$name is blank in Bangla", sentence.second.isNotBlank())
            assertNotEquals("$name is identical in both languages", sentence.first, sentence.second)
        }
    }

    @Test
    fun `no Bangla sentence carries a Latin digit in it`() {
        // Found by CI rather than by reading it: DateTimeFormatter with bn-BD
        // produces a Bengali month name and Latin digits, so the first version of
        // the date read "11 জানুয়ারী 2027" — a Bangla sentence with English
        // numbers inside it. The same mistake is available at every interpolated
        // count, so the whole copy object is walked rather than the one string
        // that happened to be caught.
        //
        // A bKash number and a mobile number are deliberately not in this list:
        // those arrive from the database as digits a member has to type into
        // somebody else's app, and the web shows them as stored. Converting them
        // here would make the two platforms disagree about a number that has to
        // match a payment.
        val offenders = mutableListOf<String>()
        for (field in stringFields) {
            field.isAccessible = true
            if ((field.get(bn) as String).any { it in '0'..'9' }) offenders.add(field.name)
        }
        val banglaDate = BadgeFormLogic.dateLabel("2027-01-11T09:46:37Z", AppLanguage.BN)
        val counts = listOf(
            "monthsOfCover" to bn.monthsOfCover(3),
            "daysLeft" to bn.daysLeft(9),
            "lifetimeValue" to bn.lifetimeValue(12, "৳১০৮০"),
            "receiptBody" to bn.receiptBody("৳১২০", 6),
            "requestedOn" to bn.requestedOn(banglaDate),
            "coverRange" to bn.coverRange(banglaDate, banglaDate),
            "coverProgressLabel" to bn.coverProgressLabel(banglaDate),
            "alreadyVerified" to bn.alreadyVerified(banglaDate),
        )
        for ((name, text) in counts) {
            if (text.any { it in '0'..'9' }) offenders.add(name)
        }
        assertEquals("Bangla copy showing Latin digits: $offenders", emptyList<String>(), offenders)

        // And the mirror image: an English sentence must not arrive in Bengali
        // script, which is what a mis-set locale would produce.
        assertTrue(
            "the English date carries Bengali script",
            BadgeFormLogic.dateLabel("2027-01-11T09:46:37Z", AppLanguage.EN)
                .none { it.code in 0x0980..0x09FF },
        )
    }

    @Test
    fun `a month of cover is not pluralised as though there were several`() {
        // One is the rung almost everybody buys first.
        assertEquals("1 month of cover", en.monthsOfCover(1))
        assertEquals("3 months of cover", en.monthsOfCover(3))
        assertNotEquals(bn.monthsOfCover(1), bn.monthsOfCover(3))
    }

    @Test
    fun `every key the validator can return has a sentence in both languages`() {
        val produced = keysFromABrokenForm()
        assertEquals(
            "a rule exists without a sentence, or a sentence exists without a rule",
            BadgeFormLogic.FIELD_ERROR_KEYS.toSet(),
            produced,
        )
        val genericEnglish = BadgeFormLogic.fieldError("badge.errors.neverWritten", AppLanguage.EN)
        val genericBangla = BadgeFormLogic.fieldError("badge.errors.neverWritten", AppLanguage.BN)
        for (key in BadgeFormLogic.FIELD_ERROR_KEYS) {
            val english = BadgeFormLogic.fieldError(key, AppLanguage.EN)
            val bangla = BadgeFormLogic.fieldError(key, AppLanguage.BN)
            assertTrue("$key is blank in English", english.isNotBlank())
            assertTrue("$key is blank in Bangla", bangla.isNotBlank())
            assertNotEquals("$key fell through to the generic sentence", genericEnglish, english)
            assertNotEquals("$key fell through to the generic sentence", genericBangla, bangla)
            assertNotEquals("$key is identical in both languages", english, bangla)
            // The validator's sentences live in BadgeFormLogic, not in the copy
            // object, so the digit rule is checked here as well as there.
            assertTrue("$key shows a Latin digit in Bangla: $bangla", bangla.none { it in '0'..'9' })
        }
    }

    /** What an empty form and an over-long form produce between them. */
    private fun keysFromABrokenForm(): Set<String> {
        val ladder = setOf("monthly", "yearly")
        val empty = BadgePolicy.validate(BadgeApplyForm().payload(), knownPlanIds = ladder)

        val overlong = BadgePolicy.validate(
            BadgeApplicationPayload(
                plan_id = "not-on-offer",
                full_name = "Rafi Ahmed",
                nid_number = "1234567890",
                date_of_birth = "2031-01-01",
                phone_number = "01712345678",
                address = "a".repeat(BadgePolicy.ADDRESS_MAX + 1),
                occupation = "b".repeat(BadgePolicy.OCCUPATION_MAX + 1),
                note_to_reviewer = "c".repeat(BadgePolicy.NOTE_MAX + 1),
                sender_number = "01712345678",
                account_holder = "Rafi Ahmed",
                txn_id = "TXN1234567",
                nid_front_url = "d".repeat(BadgePolicy.URL_MAX + 1),
                nid_back_url = "e".repeat(BadgePolicy.URL_MAX + 1),
            ),
            knownPlanIds = ladder,
        )

        return (empty.values + overlong.values).toSet()
    }

    @Test
    fun `a complete form produces no keys, so the sentence map is not filling a gap`() {
        val complete = BadgeApplyForm(
            planId = "monthly",
            fullName = "Rafi Ahmed",
            // Seventeen digits once the spaces go: a smart-card number with its
            // birth-year prefix. Fourteen — the year plus a ten-digit number —
            // is the shape people type and the shape the server refuses, which is
            // why the first version of this test failed in CI rather than here.
            nidNumber = "1998 1234 5678 90123",
            dateOfBirth = "1998-04-01",
            phoneNumber = "+8801712345678",
            address = "Sylhet",
            occupation = "Engineer",
            noteToReviewer = "",
            senderNumber = "01712345678",
            accountHolder = "Rafi Ahmed",
            txnId = "TXN1234567",
        )
        val payload = complete.payload()
        assertEquals(emptyMap<BadgePolicy.Field, String>(), BadgePolicy.validate(payload, setOf("monthly")))
        // Normalised on the way out, exactly as the server normalises on the way
        // in: the digits without their spaces, the mobile without its prefix.
        assertEquals("19981234567890123", payload.nid_number)
        assertEquals("01712345678", payload.phone_number)
    }

    @Test
    fun `a date is read in the language of the screen, and a missing one is blank`() {
        val english = BadgeFormLogic.dateLabel("2027-01-11T09:46:37.181+00:00", AppLanguage.EN)
        val bangla = BadgeFormLogic.dateLabel("2027-01-11T09:46:37.181+00:00", AppLanguage.BN)
        assertTrue(
            "the English date did not render: $english",
            english.contains("January") && english.contains("2027"),
        )
        // Asserted on script, not on a month spelling: CLDR and date-fns do not
        // agree about January in Bangla, and a test that bet on one of them would
        // fail on a platform update for a reason that is not this code.
        assertTrue(
            "the Bangla date kept Latin digits in it: $bangla",
            bangla.none { it in '0'..'9' },
        )
        assertTrue(
            "the Bangla date carries no Bengali script: $bangla",
            bangla.any { it.code in 0x0980..0x09FF },
        )
        assertTrue(
            "the English date carries Bengali script: $english",
            english.none { it.code in 0x0980..0x09FF },
        )
        assertNotEquals(english, bangla)

        // Blank rather than a placeholder: a caller omits the sentence instead of
        // printing "Cover until " with nothing after it.
        assertEquals("", BadgeFormLogic.dateLabel(null, AppLanguage.EN))
        assertEquals("", BadgeFormLogic.dateLabel("   ", AppLanguage.EN))
        assertEquals("", BadgeFormLogic.dateLabel("not-a-date", AppLanguage.BN))
    }

    @Test
    fun `a refusal a member can act on is named, and anything else is left alone`() {
        assertEquals(
            "You already have a payment waiting for review.",
            badgeServerError("Error: already have a verification payment waiting for review", AppLanguage.EN),
        )
        assertTrue(
            badgeServerError("transaction ID has already been used", AppLanguage.BN)?.isNotBlank() == true,
        )
        assertNotEquals(
            badgeServerError("Choose a plan that is currently on offer", AppLanguage.EN),
            "Choose a plan that is currently on offer",
        )
        // An unrecognised refusal is passed through as the server wrote it:
        // replacing it with a generic sentence would hide the specific one a
        // member can actually act on.
        assertNull(badgeServerError("something the database has not said before", AppLanguage.EN))
        assertNull(badgeServerError(null, AppLanguage.EN))
        assertNull(badgeServerError("   ", AppLanguage.BN))
    }

    @Test
    fun `a projected end date is only quoted when there is cover to extend`() {
        val covered = BadgeInstructionsDto(
            already_verified = true,
            verified_until = "2099-01-11T00:00:00Z",
        )
        // No term chosen: nothing to project, and inventing one would quote a
        // date the approval has not agreed to.
        assertEquals("", BadgeFormLogic.projectedCoverEnd(covered, null, AppLanguage.EN))
        // Cover already lapsed: the next purchase starts today, which is not a
        // projection of the old term.
        assertEquals(
            "",
            BadgeFormLogic.projectedCoverEnd(
                BadgeInstructionsDto(verified_until = "2020-01-11T00:00:00Z"),
                12,
                AppLanguage.EN,
            ),
        )
        assertEquals("", BadgeFormLogic.projectedCoverEnd(null, 12, AppLanguage.EN))

        val twelve = BadgeFormLogic.projectedCoverEnd(covered, 12, AppLanguage.EN)
        assertTrue("the projection did not render: $twelve", twelve.contains("2100"))
        // Extending from the expiry, not from today: a far-future cover date is
        // what makes this assertion meaningful.
        assertNotEquals(twelve, BadgeFormLogic.projectedCoverEnd(covered, 1, AppLanguage.EN))
    }
}
