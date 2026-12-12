package bd.info.bsdc.app.feature.badge

import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.model.AppLanguage
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The apply form as one value.
 *
 * A form held as thirteen separate `remember` variables cannot be built by a
 * test, and every change would be a separate assignment to get wrong. As one
 * value a change is a `copy`, a test can construct the exact half-filled form a
 * member abandons, and [payload] is the single place that decides what the
 * database receives.
 *
 * Photographs of the identity document are not part of it: attaching one needs
 * the media pipeline, and both documents are optional as far as
 * `badge_submit_application` is concerned, so this is a complete and valid
 * request without them. The screen says so rather than implying an upload
 * happened.
 */
data class BadgeApplyForm(
    val planId: String = "",
    val fullName: String = "",
    val nidNumber: String = "",
    val dateOfBirth: String = "",
    val phoneNumber: String = "",
    val address: String = "",
    val occupation: String = "",
    val noteToReviewer: String = "",
    val senderNumber: String = "",
    val accountHolder: String = "",
    val txnId: String = "",
) {
    /**
     * The body `badge_submit_application` expects.
     *
     * No price and no term: the plan decides both, and a client that sent an
     * amount would be a client that could be edited into sending a smaller one.
     * The identity fields are normalised exactly as the server normalises them —
     * digits stripped of spaces and dashes, a `+880` prefix folded into a leading
     * zero — so what is validated here is what arrives there.
     */
    fun payload(): BadgeApplicationPayload = BadgeApplicationPayload(
        plan_id = planId.trim(),
        full_name = fullName.trim(),
        nid_number = BadgePolicy.tidyDigits(nidNumber),
        date_of_birth = dateOfBirth.trim(),
        phone_number = BadgePolicy.mobileStoredAs(phoneNumber.trim()),
        address = address.trim(),
        occupation = occupation.trim(),
        note_to_reviewer = noteToReviewer.trim(),
        sender_number = BadgePolicy.mobileStoredAs(senderNumber.trim()),
        account_holder = accountHolder.trim(),
        txn_id = txnId.trim(),
    )
}

/**
 * The parts of the badge screens that are logic rather than layout.
 *
 * No Compose, no Android and no network in here, so all of it is a unit test
 * rather than a screenshot somebody has to take on a device. That is the same
 * split the discover and market features make with their `*Logic` objects, and
 * the reason is the same: a rule that can only be checked by looking at a phone
 * is a rule that is checked once.
 */
object BadgeFormLogic {

    /**
     * Every message [BadgePolicy.validate] can return.
     *
     * [BadgeCopyTest] walks this list and also collects the keys a deliberately
     * broken form actually produces, so a rule added to the validator without a
     * sentence here fails a test instead of printing a key path next to a field.
     */
    val FIELD_ERROR_KEYS: List<String> = listOf(
        "badge.errors.planRequired",
        "badge.errors.planUnknown",
        "badge.errors.fullName",
        "badge.errors.nid",
        "badge.errors.dob",
        "badge.errors.phone",
        "badge.errors.sender",
        "badge.errors.accountHolder",
        "badge.errors.txn",
        "badge.errors.addressTooLong",
        "badge.errors.occupationTooLong",
        "badge.errors.noteTooLong",
        "badge.errors.urlTooLong",
    )

    /**
     * One date rendering for the badge screens: "11 January 2027", "১১ জানুয়ারী ২০২৭".
     *
     * Formatted in the device zone rather than UTC, because that is what the web
     * does and a member comparing the two should not be shown two different days
     * for one expiry. Blank rather than a placeholder when there is no date, so
     * a caller can omit the sentence instead of printing "until ".
     *
     * The digits are converted by [BanglaDigitFormatter] rather than left to the
     * locale. That is not a preference: `DateTimeFormatter` with `bn-BD` produces
     * Bengali month names and **Latin digits** on a JVM, so the first version of
     * this read "11 জানুয়ারী 2027" — a Bangla sentence with English numbers in it,
     * on a screen whose every other figure is Bengali. CI caught it, because the
     * test asserts on the script rather than on a spelling.
     *
     * The month name stays the platform's: CLDR spells January জানুয়ারী where the
     * web's date-fns spells it জানুয়ারি. One vowel sign, deliberately not
     * hand-corrected, because a table of month names maintained beside the
     * platform's own is a second source of truth that will drift.
     */
    fun dateLabel(raw: String?, language: AppLanguage): String {
        val instant = BadgePolicy.parseInstant(raw) ?: return ""
        val bangla = language == AppLanguage.BN
        val locale = if (bangla) Locale.forLanguageTag("bn-BD") else Locale.ENGLISH
        val formatted = instant.atZone(ZoneId.systemDefault())
            .format(DateTimeFormatter.ofPattern("d MMMM yyyy", locale))
        return if (bangla) BanglaDigitFormatter.toBanglaDigits(formatted) else formatted
    }

    /**
     * A validator key as a sentence a member can act on.
     *
     * [BadgePolicy.validate] answers in keys so that it can be tested without a
     * language and so that its vocabulary is provably the web form's. This is
     * where a key becomes Bangla or English.
     *
     * An unrecognised key falls back to a generic sentence rather than to the
     * key itself: a member cannot act on `badge.errors.somethingNew`, and the
     * test that walks [FIELD_ERROR_KEYS] is what keeps the fallback unused.
     */
    fun fieldError(key: String, language: AppLanguage): String {
        val bn = language == AppLanguage.BN
        return when (key) {
            "badge.errors.planRequired" ->
                if (bn) "একটি মেয়াদ বেছে নিন।" else "Choose a term."
            "badge.errors.planUnknown" ->
                if (bn) "এই মেয়াদটি এখন বিক্রি হচ্ছে না।" else "That term is not on offer right now."
            "badge.errors.fullName" ->
                if (bn) "পূর্ণ নাম ২ থেকে ৮০ অক্ষরের হতে হবে।"
                else "Enter your full name, 2 to 80 characters."
            "badge.errors.nid" ->
                if (bn) "জাতীয় পরিচয়পত্র নম্বর ১০, ১৩ বা ১৭ সংখ্যার হতে হবে।"
                else "The national ID must be 10, 13 or 17 digits."
            "badge.errors.dob" ->
                if (bn) "জন্মতারিখ সঠিক নয় অথবা ভবিষ্যতের।"
                else "That date of birth is not a real date in the past."
            "badge.errors.phone" ->
                if (bn) "সঠিক মোবাইল নম্বর দিন, যেমন ০১৭১২৩৪৫৬৭৮।"
                else "Enter a valid mobile number, such as 01712345678."
            "badge.errors.sender" ->
                if (bn) "যে নম্বর থেকে টাকা পাঠিয়েছেন, নম্বরটি সঠিক নয়।"
                else "That is not a valid sender number."
            "badge.errors.accountHolder" ->
                if (bn) "অ্যাকাউন্টের নাম ২ থেকে ৮০ অক্ষরের হতে হবে।"
                else "Enter the account holder name, 2 to 80 characters."
            "badge.errors.txn" ->
                if (bn) "ট্রান্সেকশন আইডি ৪ থেকে ৪০ অক্ষরের হতে হবে।"
                else "The transaction ID must be 4 to 40 characters."
            "badge.errors.addressTooLong" ->
                if (bn) "ঠিকানা সর্বোচ্চ ২০০ অক্ষর।" else "The address must be 200 characters or fewer."
            "badge.errors.occupationTooLong" ->
                if (bn) "পেশা সর্বোচ্চ ৮০ অক্ষর।" else "The occupation must be 80 characters or fewer."
            "badge.errors.noteTooLong" ->
                if (bn) "নোট সর্বোচ্চ ৫০০ অক্ষর।" else "The note must be 500 characters or fewer."
            "badge.errors.urlTooLong" ->
                if (bn) "ছবির ঠিকানাটি অনেক লম্বা।" else "That document address is too long."
            else ->
                if (bn) "জমা দেওয়ার আগে এই ঘরটি ঠিক করুন।" else "Check this field before submitting."
        }
    }

    /**
     * The rung a member lands on, and the one the offer screen marks as the
     * cheapest per month.
     *
     * Split out because "which of four terms is best value" is a claim about
     * money that should not depend on how a card happens to be laid out.
     */
    fun bestValuePlanId(plans: List<BadgePlanDto>): String =
        BadgePolicy.bestValuePlan(plans)?.id.orEmpty()

    /**
     * What this purchase would be worth, as a date, or an empty string.
     *
     * Empty while cover has already lapsed or nothing is chosen, because a first
     * purchase has no expiry to extend from and a screen that invented one would
     * be quoting a date the approval will not honour.
     */
    fun projectedCoverEnd(
        instructions: BadgeInstructionsDto?,
        monthsOfChosenPlan: Int?,
        language: AppLanguage,
    ): String {
        val plan = monthsOfChosenPlan ?: return ""
        if (!BadgePolicy.isCoverActive(instructions?.verified_until)) return ""
        val startsFrom = BadgePolicy.renewalStartsFrom(
            BadgeStatusDto(is_verified = true, verified_until = instructions?.verified_until),
        )
        return dateLabel(BadgePolicy.renewalEndsOn(startsFrom, plan).toString(), language)
    }
}
