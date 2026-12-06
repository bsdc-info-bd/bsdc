package bd.info.undal.app.core

/**
 * Onboarding, in the words an applicant reads — R44f, `0198`.
 *
 * This is the pure half of two journeys that share one form: a vendor's paperwork and a
 * rider's application. Everything here is a function of what the server said, so the parts
 * worth arguing about — what the progress bar shows, when the button may be pressed, what a
 * rejection's sentence is — are testable without a screen or a network.
 *
 * ### The four decisions
 *
 *   1. **One step at a time.** A form that renders four empty upload boxes is a form that gets
 *      abandoned; [Onboarding.nextLine] names the single field still missing, which is what
 *      `kyc_next_step` returns and what the refusal says.
 *   2. **A rejection is not a failure state.** [KycStatus.REJECTED] keeps the admin's reason
 *      verbatim and offers [Onboarding.resubmitLine] — a person told only "rejected" sends the
 *      same photo again.
 *   3. **The two journeys are two types, not one with a flag.** A vendor has no vehicle and a
 *      rider has no trade licence; [VendorPath] and [RiderPath] keep the compiler from letting
 *      one ask for the other's document.
 *   4. **Money and percentages are the server's.** The progress here counts *fields*, never
 *      money, and the decision sentences come from the SQL.
 */

/** The four kinds `kyc_requirements` answers for, as the app names them. */
enum class ApplicationKind(val wire: String) {
    VENDOR_RESTAURANT("vendor_restaurant"),
    VENDOR_HOME_KITCHEN("vendor_home_kitchen"),
    RIDER_MOTORBIKE("rider_motorbike"),
    RIDER_BICYCLE("rider_bicycle"),
    ;

    val isRider: Boolean get() = this == RIDER_MOTORBIKE || this == RIDER_BICYCLE

    companion object {
        fun fromWire(value: String): ApplicationKind? = entries.firstOrNull { it.wire == value }
    }
}

/** The document fields, as the server names them. */
enum class DocumentField(val wire: String) {
    IDENTITY("identityDocUrl"),
    TRADE_LICENSE("tradeLicenseUrl"),
    TIN("tinUrl"),
    BIN("binUrl"),
    UTILITY_BILL("utilityBillUrl"),
    DRIVING_LICENSE("drivingLicenseUrl"),
    VEHICLE_REGISTRATION("vehicleRegistrationUrl"),
    TAX_TOKEN("taxTokenUrl"),
    BICYCLE_PHOTO("bicyclePhotoUrl"),
    ;

    /**
     * The words a form and a refusal both use for this document.
     *
     * Duplicated from `kyc_field_label` deliberately: the SQL version is what a *refusal* says
     * and this one is what a *form* renders, and a form that called the database for nine
     * strings on every keystroke would be a form with a spinner. A mirror test asserts the two
     * tables have the same keys.
     */
    val label: String
        get() = when (this) {
            IDENTITY -> "your national ID"
            TRADE_LICENSE -> "your trade licence"
            TIN -> "your TIN certificate"
            BIN -> "your BIN certificate"
            UTILITY_BILL -> "a utility bill for the address"
            DRIVING_LICENSE -> "your driving licence"
            VEHICLE_REGISTRATION -> "the vehicle registration"
            TAX_TOKEN -> "the tax token"
            BICYCLE_PHOTO -> "a photo of the bicycle"
        }

    companion object {
        fun fromWire(value: String): DocumentField? = entries.firstOrNull { it.wire == value }
    }
}

/**
 * What one kind must provide, as the server described it.
 *
 * The *order* of [required] is the order the form asks in, and it is the server's: a form that
 * re-sorted alphabetically would ask for the BIN before the trade licence, and a shop reading
 * its own paperwork top-down expects the licence first.
 */
data class Requirements(
    val kind: ApplicationKind,
    val label: String,
    val required: List<DocumentField>,
    val optional: List<DocumentField> = emptyList(),
    val note: String = "",
) {
    /** The first required field [have] does not contain, or null when nothing is missing. */
    fun nextMissing(have: Set<DocumentField>): DocumentField? =
        required.firstOrNull { it !in have }

    /** How many required fields are still missing. */
    fun missingCount(have: Set<DocumentField>): Int = required.count { it !in have }

    /**
     * How far through the form the applicant is, as a percentage of *required* fields.
     *
     * Optional documents are excluded on purpose: a progress bar that reaches 80% because
     * somebody uploaded a utility bill nobody asked for is a bar that lies about what is left.
     */
    fun percent(have: Set<DocumentField>): Int {
        if (required.isEmpty()) return 100
        val done = required.count { it in have }
        return kotlin.math.floor(done * 100.0 / required.size).toInt().coerceIn(0, 100)
    }
}

enum class KycStatus {
    NONE,
    PENDING,
    APPROVED,
    REJECTED,
    ;

    companion object {
        fun fromWire(value: String?): KycStatus = when (value) {
            "pending" -> PENDING
            "approved" -> APPROVED
            "rejected" -> REJECTED
            else -> NONE
        }
    }
}

/** A rider's application, as it stands. */
data class RiderApplication(
    val id: String,
    val vehicle: String,
    val area: String,
    val radiusKm: Double,
    val hoursPerWeek: Int,
    val status: String,
    val reason: String,
) {
    val approved: Boolean get() = status == "approved"
    val submitted: Boolean get() = status == "submitted"

    /** The vehicle, in the words a rider used when they chose it. */
    val vehicleLine: String
        get() = when (vehicle) {
            "motorbike" -> "Motorbike"
            "bicycle" -> "Bicycle"
            else -> "Not chosen"
        }

    /** The plan, as one line: "Motorbike · 8 km · 20 h/week". */
    val planLine: String
        get() = "$vehicleLine · ${radiusKm.toInt()} km · $hoursPerWeek h/week"
}

/**
 * Where an applicant stands, and the one sentence that tells them what to do next.
 *
 * [nextLine] is the whole point of the type: every screen in the journey renders it, and the
 * server's own sentence wins when it sent one, because the server is the only thing that knows
 * whether a rejected document or a submitted application is the blocking fact.
 */
data class Onboarding(
    val role: String = "",
    val application: RiderApplication? = null,
    val requirements: Requirements? = null,
    val kycStatus: KycStatus = KycStatus.NONE,
    val kycReason: String = "",
    val documentsSubmitted: Int = 0,
    val serverLine: String = "",
    val canStart: Boolean = true,
    val canOnboard: Boolean = false,
) {
    /** Has the person begun? A vendor with no application has not, and neither has a new rider. */
    val started: Boolean get() = requirements != null || kycStatus != KycStatus.NONE

    val nextLine: String
        get() = when {
            canOnboard -> "You are approved. Open the rider app to finish setting up."
            kycStatus == KycStatus.PENDING -> "Your documents are being reviewed."
            kycStatus == KycStatus.APPROVED && role != "rider" ->
                "Your documents are approved. Set yourself up to ride."
            kycStatus == KycStatus.REJECTED ->
                kycReason.ifBlank { "Your documents were rejected. Send new ones." }
            serverLine.isNotBlank() -> serverLine
            canStart -> "Tell us how you will ride, and we will ask for the documents."
            else -> "Your application is saved. Add the documents to send it."
        }

    /** What a rejected applicant is offered: one upload, not a fresh application. */
    val resubmitLine: String
        get() = if (kycStatus == KycStatus.REJECTED) {
            "Fix what was flagged and send it again. Everything else is kept."
        } else {
            ""
        }

    /** Whether the "send" button may be pressed, given what the form holds. */
    fun canSubmit(have: Set<DocumentField>): Boolean =
        requirements != null &&
            requirements.missingCount(have) == 0 &&
            kycStatus != KycStatus.PENDING &&
            kycStatus != KycStatus.APPROVED
}

/**
 * The applicant's progress, as the four steps the journey actually has.
 *
 * Not a percentage: a percentage of an application is a number nobody can act on, while
 * "Documents" as the current step tells a person exactly where they are and what is left.
 */
enum class OnboardingStep(val label: String) {
    START("How you will ride"),
    DETAILS("Your details"),
    DOCUMENTS("Your documents"),
    REVIEW("With us"),
    DONE("Ready"),
    ;

    companion object {
        /**
         * The step for a state.
         *
         * The order matters: an approved application with no rider row is still `READY` but
         * not done, because the last act is the applicant's.
         */
        fun of(onboarding: Onboarding): OnboardingStep = when {
            onboarding.canOnboard || onboarding.kycStatus == KycStatus.APPROVED ->
                if (onboarding.role == "rider") DONE else REVIEW
            onboarding.kycStatus == KycStatus.PENDING -> REVIEW
            onboarding.kycStatus == KycStatus.REJECTED -> DOCUMENTS
            onboarding.application != null && onboarding.requirements != null -> DOCUMENTS
            onboarding.application != null -> DETAILS
            else -> START
        }
    }
}

/**
 * A rejection, in the two halves a person needs: what happened and what to do.
 *
 * The admin's sentence is kept verbatim. The app adds no reassurance it cannot keep — "we
 * appreciate your patience" is noise beside "the licence photo is blurry: take it again in
 * daylight", which is the sentence the operator actually wrote and the only one that helps.
 */
data class RejectionNotice(val reason: String, val kind: ApplicationKind?) {
    val headline: String get() = "Not approved yet"

    val action: String
        get() = when (kind) {
            ApplicationKind.RIDER_MOTORBIKE, ApplicationKind.RIDER_BICYCLE ->
                "Replace the document that was flagged and send the application again."
            ApplicationKind.VENDOR_RESTAURANT, ApplicationKind.VENDOR_HOME_KITCHEN ->
                "Replace the document that was flagged and send it again."
            null -> "Send the documents again with the flagged one replaced."
        }

    val line: String get() = "$headline: $reason"
}

/**
 * An upload's state, for the one field the form is asking about.
 *
 * A file that is chosen but not uploaded is a state the customer must be able to see: pressing
 * "send" while the photo is still going up produces a refusal that reads as a bug.
 */
sealed interface UploadState {
    data object Empty : UploadState
    data class Uploading(val progress: Int) : UploadState
    data class Done(val url: String) : UploadState
    data class Failed(val message: String) : UploadState

    val isReady: Boolean get() = this is Done
}

/**
 * The vendor's path — the same form, minus the vehicle.
 *
 * A separate factory because a vendor's `kind` is a shop decision (a restaurant or a home
 * kitchen), not a vehicle, and one function that took a nullable vehicle string would let a
 * bug send `vendor_restaurant` with a motorbike.
 */
object VendorPath {
    fun kindFor(homeKitchen: Boolean): ApplicationKind =
        if (homeKitchen) ApplicationKind.VENDOR_HOME_KITCHEN else ApplicationKind.VENDOR_RESTAURANT

    fun title(kind: ApplicationKind): String = when (kind) {
        ApplicationKind.VENDOR_RESTAURANT -> "Restaurant verification"
        ApplicationKind.VENDOR_HOME_KITCHEN -> "Home kitchen verification"
        else -> "Verification"
    }
}

/** The rider's path, kept apart for the same reason. */
object RiderPath {
    fun kindFor(vehicle: String): ApplicationKind =
        if (vehicle == "bicycle") ApplicationKind.RIDER_BICYCLE else ApplicationKind.RIDER_MOTORBIKE

    /**
     * The radius a rider may choose.
     *
     * Ten kilometres is about as far as a Sylhet delivery is economical on a motorbike, and
     * sixty is the SQL's ceiling. The slider is bounded here so the refusal the database would
     * raise never has to be shown for a value a person could not have meant.
     */
    const val RADIUS_MIN = 1f
    const val RADIUS_MAX = 60f

    /** Hours a week a person can realistically ride; the SQL's ceiling is 90. */
    const val HOURS_MAX = 90
}
