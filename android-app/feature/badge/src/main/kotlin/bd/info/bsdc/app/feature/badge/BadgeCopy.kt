package bd.info.bsdc.app.feature.badge

import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.model.AppLanguage

/**
 * Every sentence the badge screens say, in both languages, in one object.
 *
 * The rest of the app writes `if (bn) "বাংলা" else "English"` at the point of use,
 * which is fine for a screen with a handful of labels. This feature has three
 * screens' worth of them plus thirteen validation messages that have to agree
 * with the ones the web form shows and the ones migration 0208 raises, so they
 * live together where a test can read all of them at once.
 *
 * [BadgeCopyTest] asserts that nothing here is blank and that no Bangla sentence
 * is a copy of its English one. That is the failure mode this file exists to
 * prevent: on the web a missing translation renders as its own key path beside a
 * great many names, and nothing in the build notices.
 */
data class BadgeStrings(
    // Offer
    val offerTitle: String,
    val offerEyebrow: String,
    val offerHero: String,
    val bestValue: String,
    val perMonth: String,
    val wasPrice: (String) -> String,
    val youSave: (String) -> String,
    val monthsOfCover: (Int) -> String,
    val applyCta: String,
    val seeMyBadgeCta: String,
    val renewCta: String,
    val plansTitle: String,
    val plansSubtitle: String,
    val plansEmpty: String,
    val benefitsTitle: String,
    val benefitBadge: String,
    val benefitPriority: String,
    val benefitAnalytics: String,
    val howTitle: String,
    val howStep1: String,
    val howStep2: String,
    val howStep3: String,
    val helpCta: String,
    val noAutoRenewal: String,
    val alreadyVerified: (String) -> String,
    val pendingReview: String,
    val loadFailed: String,
    val retry: String,
    val signInToApply: String,

    // Status
    val statusTitle: String,
    val stateActiveTitle: String,
    val stateActiveBody: (String) -> String,
    val stateRenewalTitle: String,
    val stateRenewalBody: (String) -> String,
    val stateExpiredTitle: String,
    val stateExpiredBody: (String) -> String,
    val stateNoneTitle: String,
    val stateNoneBody: String,
    val daysLeft: (Int) -> String,
    val dayLeft: String,
    val coverProgressLabel: (String) -> String,
    val lifetimeLabel: String,
    val lifetimeValue: (Int, String) -> String,
    val seeRequestsCta: String,
    val signInForStatus: String,
    val signInForStatusBody: String,

    // Apply
    val applyTitle: String,
    val applyIntro: String,
    val planSection: String,
    val identitySection: String,
    val identityNote: String,
    val paymentSection: String,
    val paymentIntro: (String, String) -> String,
    val bikashNumberLabel: String,
    val bikashNumberMissing: String,
    val fullNameLabel: String,
    val nidLabel: String,
    val nidHint: String,
    val dobLabel: String,
    val dobHint: String,
    val phoneLabel: String,
    val addressLabel: String,
    val occupationLabel: String,
    val noteLabel: String,
    val noteHint: String,
    val senderLabel: String,
    val senderHint: (String) -> String,
    val holderLabel: String,
    val txnLabel: String,
    val txnHint: String,
    val submitCta: String,
    val submitting: String,
    val receiptTitle: String,
    val receiptBody: (String, Int) -> String,
    val receiptDone: String,
    val documentsOptional: String,
    val errorsTitle: String,
    val firstFix: String,

    // Shared by more than one screen
    val pendingBody: String,
    val badgeWord: String,
    val stateBadgeRenewalDue: String,
    val stateBadgeExpired: String,
    val stateBadgeNone: String,
    val timeLeftLabel: String,

    // History
    val historyTitle: String,
    val historyEmpty: String,
    val historyEmptyBody: String,
    val statePending: String,
    val stateApproved: String,
    val stateRejected: String,
    val requestedOn: (String) -> String,
    val noteFromReviewer: String,
    val coverRange: (String, String) -> String,
)

/**
 * The copy for one language.
 *
 * Prices are never assembled here: [BadgePolicy.taka] owns the one taka
 * rendering, so a sentence takes an already-formatted amount and cannot drift
 * into a second idea of what 12000 poisha looks like.
 */
fun badgeStrings(language: AppLanguage): BadgeStrings {
    val bn = language == AppLanguage.BN
    return if (bn) {
        BadgeStrings(
            offerTitle = "ভেরিফাইড ব্যাজ",
            offerEyebrow = "সদস্যপদ",
            offerHero = "নামের পাশে ভেরিফাইড ব্যাজ, ফিডে অগ্রাধিকার, আর এমন অ্যানালিটিক্স যা অন্যভাবে দেখা যায় না। বিকাশে টাকা পাঠান, একজন মানুষ যাচাই করবেন।",
            bestValue = "সেরা সাশ্রয়",
            perMonth = "প্রতি মাসে",
            wasPrice = { "আগের দাম $it" },
            youSave = { "সাশ্রয় $it" },
            monthsOfCover = { "${BanglaDigitFormatter.toBanglaDigits(it.toLong())} মাসের কভার" },
            applyCta = "ভেরিফাইড হন",
            seeMyBadgeCta = "আমার ব্যাজ দেখুন",
            renewCta = "মেয়াদ বাড়ান",
            plansTitle = "মেয়াদ বেছে নিন",
            plansSubtitle = "মেয়াদ যত লম্বা, প্রতি মাসের দাম তত কম।",
            plansEmpty = "এই মুহূর্তে কোনো মেয়াদ বিক্রি হচ্ছে না।",
            benefitsTitle = "যা পাবেন",
            benefitBadge = "নামের পাশে ব্যাজ, আপনার প্রোফাইলে ও অন্যদের স্ক্রিনে।",
            benefitPriority = "ফিডে অগ্রাধিকার — কী দেখানো হবে তা ঠিক করার সময় ভেরিফাইড সদস্যরা আগে।",
            benefitAnalytics = "বিস্তারিত অ্যানালিটিক্স: রিচ, শীর্ষ পোস্ট ও গত ৩০ দিনের তুলনা।",
            howTitle = "যেভাবে কাজ করে",
            howStep1 = "মেয়াদ বেছে নিন এবং দেখানো বিকাশ নম্বরে ঠিক ওই টাকাটাই পাঠান।",
            howStep2 = "ট্রান্সেকশন আইডি সহ ফর্মটি জমা দিন।",
            howStep3 = "একজন মানুষ যাচাই করবেন, সাধারণত এক দিনের মধ্যে। অনুমোদন হলে ব্যাজ চালু হবে।",
            helpCta = "ব্যাজ নিয়ে প্রশ্ন?",
            noAutoRenewal = "কোনো অটো-রিনিউয়াল নেই। মেয়াদ শেষ হলে ব্যাজও শেষ হয়।",
            alreadyVerified = { "আপনি $it পর্যন্ত ভেরিফাইড।" },
            pendingReview = "আপনার একটি পেমেন্ট যাচাইয়ের অপেক্ষায় আছে।",
            loadFailed = "লোড করা যায়নি",
            retry = "আবার চেষ্টা করুন",
            signInToApply = "জমা দিতে সাইন ইন করুন",

            statusTitle = "আমার ব্যাজ",
            stateActiveTitle = "ব্যাজ চালু আছে",
            stateActiveBody = { "$it পর্যন্ত কভার চলছে।" },
            stateRenewalTitle = "মেয়াদ বাড়ানোর সময় হয়েছে",
            stateRenewalBody = { "$it পর্যন্ত কভার আছে। আগে থেকে দিলে বাকি দিনগুলো নষ্ট হবে না।" },
            stateExpiredTitle = "ব্যাজের মেয়াদ শেষ",
            stateExpiredBody = { "$it পর্যন্ত কভার ছিল। আবার চালু করতে মেয়াদ বাড়ান।" },
            stateNoneTitle = "এখনো ভেরিফাইড নন",
            stateNoneBody = "একটি মেয়াদ কিনে ব্যাজ চালু করুন। একজন মানুষ যাচাই করবেন।",
            daysLeft = { "${BanglaDigitFormatter.toBanglaDigits(it.toLong())} দিন বাকি" },
            dayLeft = "১ দিন বাকি",
            coverProgressLabel = { "কভারের মেয়াদ $it পর্যন্ত" },
            lifetimeLabel = "এ পর্যন্ত",
            lifetimeValue = { months, amount ->
                "${BanglaDigitFormatter.toBanglaDigits(months.toLong())} মাস · $amount"
            },
            seeRequestsCta = "আমার আবেদনগুলো দেখুন",
            signInForStatus = "সাইন ইন প্রয়োজন",
            signInForStatusBody = "আপনার ব্যাজের অবস্থা দেখতে সাইন ইন করুন।",

            applyTitle = "ভেরিফাইড ব্যাজের আবেদন",
            applyIntro = "প্রথমে মেয়াদ বেছে নিন — দাম মেয়াদের ওপরই নির্ভর করে। তারপর পরিচয় ও পেমেন্টের তথ্য দিন।",
            planSection = "মেয়াদ",
            identitySection = "পরিচয়",
            identityNote = "তথ্যগুলো শুধু যাচাইয়ের জন্য। একবার দেখা শেষ হলে ব্যাজটি নামের পাশে দেখা যায়, এই বিবরণ নয়।",
            paymentSection = "পেমেন্ট",
            paymentIntro = { number, amount -> "$number নম্বরে ঠিক $amount পাঠান, তারপর ট্রান্সেকশন আইডিটি লিখুন।" },
            bikashNumberLabel = "বিকাশ নম্বর",
            bikashNumberMissing = "বিকাশ নম্বরটি এখনো বসানো হয়নি। জমা দেওয়ার আগে কর্তৃপক্ষের সঙ্গে যোগাযোগ করুন।",
            fullNameLabel = "পূর্ণ নাম",
            nidLabel = "জাতীয় পরিচয়পত্র নম্বর",
            nidHint = "১০, ১৩ বা ১৭ সংখ্যা",
            dobLabel = "জন্মতারিখ",
            dobHint = "AAAA-MM-DD, না জানলে খালি রাখুন",
            phoneLabel = "মোবাইল নম্বর",
            addressLabel = "ঠিকানা",
            occupationLabel = "পেশা",
            noteLabel = "পর্যালোচকের জন্য নোট",
            noteHint = "ঐচ্ছিক, সর্বোচ্চ ৫০০ অক্ষর",
            senderLabel = "যে নম্বর থেকে টাকা পাঠিয়েছেন",
            senderHint = { "$it হিসেবে সংরক্ষিত হবে" },
            holderLabel = "অ্যাকাউন্টের নাম",
            txnLabel = "ট্রান্সেকশন আইডি",
            txnHint = "৪ থেকে ৪০ অক্ষর",
            submitCta = "যাচাইয়ের জন্য জমা দিন",
            submitting = "জমা হচ্ছে…",
            receiptTitle = "আবেদন জমা হয়েছে",
            receiptBody = { amount, months ->
                "$amount · ${BanglaDigitFormatter.toBanglaDigits(months.toLong())} মাসের কভার। " +
                    "একজন মানুষ যাচাই করবেন, সাধারণত এক দিনের মধ্যে।"
            },
            receiptDone = "বুঝেছি",
            documentsOptional = "পরিচয়পত্রের ছবি এখন তোলা হচ্ছে না — ওয়েবে জমা দিলে ছবি যোগ করতে পারবেন।",
            errorsTitle = "ফর্মে সমস্যা আছে",
            firstFix = "সবচেয়ে উপরের সমস্যাটি ঠিক করুন",

            pendingBody = "একটি পেমেন্ট যাচাইয়ের অপেক্ষায় থাকলে দ্বিতীয়টি জমা দেওয়া যায় না।",
            badgeWord = "ভেরিফাইড",
            stateBadgeRenewalDue = "মেয়াদ বাড়ানোর সময়",
            stateBadgeExpired = "মেয়াদ শেষ",
            stateBadgeNone = "ভেরিফাইড নন",
            timeLeftLabel = "বাকি সময়",

            historyTitle = "আমার আবেদনসমূহ",
            historyEmpty = "কোনো আবেদন নেই",
            historyEmptyBody = "একটি মেয়াদ কিনলে এখানে প্রতিটি আবেদন ও তার সিদ্ধান্ত দেখা যাবে।",
            statePending = "অপেক্ষমাণ",
            stateApproved = "অনুমোদিত",
            stateRejected = "প্রত্যাখ্যাত",
            requestedOn = { "$it-এ জমা দেওয়া" },
            noteFromReviewer = "পর্যালোচকের মন্তব্য",
            coverRange = { from, to -> "কভার: $from থেকে $to পর্যন্ত" },
        )
    } else {
        BadgeStrings(
            offerTitle = "Verified badge",
            offerEyebrow = "Membership",
            offerHero = "A verified badge beside your name, priority in the feed, and analytics you cannot see otherwise. Pay by bKash, and a person reviews it.",
            bestValue = "Best value",
            perMonth = "per month",
            wasPrice = { "was $it" },
            youSave = { "save $it" },
            monthsOfCover = { if (it == 1) "1 month of cover" else "$it months of cover" },
            applyCta = "Get verified",
            seeMyBadgeCta = "See my badge",
            renewCta = "Renew",
            plansTitle = "Choose a term",
            plansSubtitle = "The longer the term, the cheaper each month.",
            plansEmpty = "No term is on offer right now.",
            benefitsTitle = "What you get",
            benefitBadge = "A badge beside your name, on your profile and on other people's screens.",
            benefitPriority = "Priority in the feed — verified members are ranked ahead when it decides what to show.",
            benefitAnalytics = "Detailed analytics: reach, your best posts, and a comparison with the last 30 days.",
            howTitle = "How it works",
            howStep1 = "Choose a term and send exactly that amount to the bKash number shown.",
            howStep2 = "Submit the form with your transaction ID.",
            howStep3 = "A person reviews it, usually within a day. Approval switches the badge on.",
            helpCta = "Questions about the badge?",
            noAutoRenewal = "There is no auto-renewal. When the term you bought ends, the badge ends.",
            alreadyVerified = { "You are verified until $it." },
            pendingReview = "You have a payment waiting for review.",
            loadFailed = "Could not load",
            retry = "Try again",
            signInToApply = "Sign in to apply",

            statusTitle = "My badge",
            stateActiveTitle = "Your badge is on",
            stateActiveBody = { "Cover runs to $it." },
            stateRenewalTitle = "Time to renew",
            stateRenewalBody = { "Cover runs to $it. Paying early loses none of the days you have left." },
            stateExpiredTitle = "Your badge has ended",
            stateExpiredBody = { "Cover ran to $it. Renew to switch the badge back on." },
            stateNoneTitle = "Not verified yet",
            stateNoneBody = "Buy a term to switch the badge on. A person reviews every payment.",
            daysLeft = { "$it days left" },
            dayLeft = "1 day left",
            coverProgressLabel = { "Cover until $it" },
            lifetimeLabel = "Lifetime",
            lifetimeValue = { months, amount -> "$months months · $amount" },
            seeRequestsCta = "See my requests",
            signInForStatus = "Sign in required",
            signInForStatusBody = "Sign in to see the state of your badge.",

            applyTitle = "Apply for the verified badge",
            applyIntro = "Choose the term first — it is what decides the amount. Then the identity and payment details.",
            planSection = "Term",
            identitySection = "Identity",
            identityNote = "These details are for the review only. Once it is over, the badge is what people see, not this.",
            paymentSection = "Payment",
            paymentIntro = { number, amount -> "Send exactly $amount to $number, then enter the transaction ID." },
            bikashNumberLabel = "bKash number",
            bikashNumberMissing = "No bKash number has been set yet. Contact the team before sending anything.",
            fullNameLabel = "Full name",
            nidLabel = "National ID number",
            nidHint = "10, 13 or 17 digits",
            dobLabel = "Date of birth",
            dobHint = "YYYY-MM-DD, or leave it empty",
            phoneLabel = "Mobile number",
            addressLabel = "Address",
            occupationLabel = "Occupation",
            noteLabel = "Note for the reviewer",
            noteHint = "Optional, up to 500 characters",
            senderLabel = "Number you sent from",
            senderHint = { "stored as $it" },
            holderLabel = "Account holder name",
            txnLabel = "Transaction ID",
            txnHint = "4 to 40 characters",
            submitCta = "Submit for review",
            submitting = "Submitting…",
            receiptTitle = "Application submitted",
            receiptBody = { amount, months -> "$amount · $months months of cover. A person will review it, usually within a day." },
            receiptDone = "Done",
            documentsOptional = "Identity photographs cannot be attached here yet — submit on the web to add them.",
            errorsTitle = "The form needs attention",
            firstFix = "Fix the first problem",

            pendingBody = "A second payment cannot be submitted while one is waiting for review.",
            badgeWord = "Verified",
            stateBadgeRenewalDue = "Renewal due",
            stateBadgeExpired = "Ended",
            stateBadgeNone = "Not verified",
            timeLeftLabel = "Time left",

            historyTitle = "My requests",
            historyEmpty = "No requests yet",
            historyEmptyBody = "Buy a term and every request you send, with its decision, is listed here.",
            statePending = "Waiting",
            stateApproved = "Approved",
            stateRejected = "Rejected",
            requestedOn = { "Submitted $it" },
            noteFromReviewer = "Note from the reviewer",
            coverRange = { from, to -> "Cover: $from to $to" },
        )
    }
}

/**
 * What a refusal from the database is called in the member's language.
 *
 * The server raises these as plain English messages, and two of them arrive
 * under the same error code as unrelated mistakes, so they are matched on their
 * wording — exactly as the web form does. Anything unrecognised is shown as the
 * server wrote it rather than being quietly replaced with "something went
 * wrong", because the message a member acts on is the specific one.
 */
fun badgeServerError(message: String?, language: AppLanguage): String? {
    val raw = message?.trim().orEmpty()
    if (raw.isEmpty()) return null
    val lowered = raw.lowercase()
    val bn = language == AppLanguage.BN
    return when {
        lowered.contains("already have a verification payment waiting") ->
            if (bn) "আপনার একটি পেমেন্ট ইতিমধ্যে যাচাইয়ের অপেক্ষায় আছে।" else "You already have a payment waiting for review."
        lowered.contains("transaction id has already been used") ||
            lowered.contains("transaction id is already used") ->
            if (bn) "এই ট্রান্সেকশন আইডি আগেই ব্যবহার হয়েছে।" else "That transaction ID has already been used."
        lowered.contains("choose a plan that is currently on offer") ->
            if (bn) "বেছে নেওয়া মেয়াদটি এখন বিক্রি হচ্ছে না।" else "That term is not on offer right now."
        else -> null
    }
}
