package bd.info.bsdc.app.feature.news

import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcError

/** Localized public copy for the migrated surfaces; deliberately independent of Throwable.message. */
internal fun BsdcError.toLocalizedCopy(language: AppLanguage): String {
    val bangla = language == AppLanguage.BN
    return when (this) {
        BsdcError.Offline -> if (bangla) "ইন্টারনেট সংযোগ নেই। সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।" else "You appear to be offline. Check your connection and try again."
        BsdcError.Unauthorized -> if (bangla) "এই কাজের জন্য সাইন ইন করুন।" else "Sign in to continue."
        BsdcError.Forbidden -> if (bangla) "এই তথ্য দেখার অনুমতি নেই।" else "You do not have permission to view this information."
        BsdcError.NotFound -> if (bangla) "তথ্যটি পাওয়া যায়নি।" else "That information could not be found."
        BsdcError.Validation -> if (bangla) "তথ্যটি যাচাই করুন এবং আবার চেষ্টা করুন।" else "Check the information and try again."
        BsdcError.Conflict -> if (bangla) "তথ্যটি পরিবর্তিত হয়েছে। হালনাগাদ করে আবার চেষ্টা করুন।" else "This information changed. Refresh and try again."
        BsdcError.RateLimited -> if (bangla) "অনেকবার চেষ্টা হয়েছে। একটু পরে আবার চেষ্টা করুন।" else "Too many attempts. Please try again shortly."
        BsdcError.Configuration -> if (bangla) "সেবাটি এখন প্রস্তুত নয়। পরে আবার চেষ্টা করুন।" else "This service is not configured yet. Please try again later."
        BsdcError.AccountDeletionPending -> if (bangla) {
            "আপনার অ্যাকাউন্টের তথ্য মুছে গেছে। এই সেশনে সাইন-ইন সরানো যায়নি — আবার সাইন ইন করে অনুরোধটি পুনরাবৃত্তি করুন।"
        } else {
            "Your account data was deleted, but this session could not be removed. Sign in again and repeat the request to finish."
        }
        BsdcError.AccountDeletionBlocked -> if (bangla) {
            "মালিকের অ্যাকাউন্ট এখান থেকে মোছা যায় না। আগে মালিকানা হস্তান্তর করুন।"
        } else {
            "The owner account cannot be deleted here. Transfer ownership first."
        }
        is BsdcError.Server -> if (bangla) "সার্ভার থেকে উত্তর পাওয়া যায়নি। পরে আবার চেষ্টা করুন।" else "The service could not respond. Please try again later."
        BsdcError.Unknown -> if (bangla) "কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।" else "Something went wrong. Please try again."
    }
}
