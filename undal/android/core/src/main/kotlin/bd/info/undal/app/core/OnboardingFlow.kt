package bd.info.undal.app.core

/**
 * The onboarding *journey*, as the app draws it — R45, `0201`.
 *
 * `Onboarding.kt` (R44f) is the paperwork: requirements, upload states, a rejection. This file
 * is the journey around it — the twenty screens a rider walks and the fifteen a vendor walks —
 * and everything here is a function of one server read (`onboarding_state`), so the parts worth
 * arguing about are testable without a screen.
 *
 * ### The five decisions
 *
 *   1. **A screen is a [FlowStep], and the list is the server's.** [OnboardingFlow.of] maps the
 *      state's `steps[]` onto known keys and drops anything it does not recognise. An app that
 *      shipped before a new step existed shows the old journey rather than crashing on it, and
 *      the *server* still refuses the submission until the new step is done. That division is
 *      the whole reason a step is data.
 *   2. **Twenty is a real number, not a slogan.** A rider's journey has twenty stops because a
 *      rider's checklist has twenty facts; several stops are *information* — payday, the cash
 *      rule, the phone requirement, what a rejection means — and a screen that explains the
 *      terms is a screen that stops a support call. [RiderJourney.SCREENS] is the list, and a
 *      test pins its length so a deletion is a decision rather than an accident.
 *   3. **The progress bar counts *steps*, and the bar is never a lie.** [OnboardingFlow.percent]
 *      is the server's percentage of checklist items done, not "screen 9 of 20". A rider on
 *      screen 12 who has skipped nothing sees 60%, because eleven of the twenty screens are
 *      information and information is never "todo".
 *   4. **The next screen is derived from the server's stage, never from a saved index.** The
 *      app remembers where the person was *reading*, and asks the server where they must
 *      *write*; [OnboardingFlow.nextScreen] is the second, and it is what the button says.
 *   5. **Money and the clock are quoted, never computed.** "Friday", "by bKash", "৳" — the
 *      sentences come from the server or from one constant here, and the only arithmetic in
 *      this file is counting steps.
 */

/** The stop a screen represents. `info` screens have nothing to save. */
enum class FlowStepKind { INFO, CHOICE, FORM, DOCUMENTS, MAP, HOURS, REVIEW, DONE }

/**
 * One stop of the journey.
 *
 * `key` is the server's checklist key for steps that save something, and a local key for the
 * information screens — which is why [RiderJourney.screenFor] maps *checklist* keys onto the
 * screen that edits them, and why an info screen can never be "done".
 */
data class FlowStep(
    val key: String,
    val title: String,
    val subtitle: String,
    val kind: FlowStepKind,
    /** The checklist keys this screen satisfies. Empty for an information screen. */
    val satisfies: List<String> = emptyList(),
)

/** Where a journey is, as the app needs it: the list, the index, and the sentence. */
data class OnboardingFlow(
    val audience: Audience,
    val steps: List<FlowStep>,
    /** The screen the person should be looking at, derived from the server's stage. */
    val screen: Int,
    val percent: Int,
    val line: String,
    val stageLabel: String?,
    /** The checklist as the server returned it, for the summary screen. */
    val checklist: List<ChecklistItem> = emptyList(),
    /** True when the server has every step and the submit may be pressed. */
    val canSubmit: Boolean = false,
) {
    val current: FlowStep? get() = steps.getOrNull(screen)

    val isFirst: Boolean get() = screen <= 0

    val isLast: Boolean get() = screen >= steps.size - 1

    /** "4 of 20" — the screen count, which is what a progress *chip* shows. */
    val screenLabel: String get() = "${(screen + 1).coerceAtMost(steps.size)} of ${steps.size}"

    /** The back button's label, or null on the first screen. */
    val backLabel: String? get() = steps.getOrNull(screen - 1)?.title

    /** The forward button's label: the next screen's title, or "Send it" on the last. */
    val nextLabel: String
        get() = when {
            canSubmit && isLast -> "Send to Undal"
            isLast -> "Back to what is missing"
            else -> steps.getOrNull(screen + 1)?.title ?: "Next"
        }

    fun forward(): OnboardingFlow = copy(screen = (screen + 1).coerceAtMost(steps.size - 1))

    fun back(): OnboardingFlow = copy(screen = (screen - 1).coerceAtLeast(0))

    /**
     * The screen that edits a checklist key.
     *
     * `null` for a key this build does not know: the server may have a step the app predates,
     * and sending somebody to screen 0 for it is worse than leaving them on the summary that
     * says the step is missing.
     */
    fun screenFor(key: String): Int? =
        steps.indexOfFirst { step -> step.satisfies.contains(key) }.takeIf { it >= 0 }

    companion object {
        /** Which app this is: the two journeys share a shape and nothing else. */
        fun of(audience: Audience, state: OnboardingStateView): OnboardingFlow {
            val journey = if (audience == Audience.VENDOR) VendorJourney.SCREENS else RiderJourney.SCREENS
            val checklist = state.steps
            val index = if (checklist.isEmpty()) {
                0
            } else {
                // The server's stage is the first unfinished *checklist* item; the app opens the
                // screen that edits it. When everything is done, the review screen is the place.
                val key = checklist.getOrNull(state.stage)?.key
                val target = key?.let { wanted -> journey.indexOfFirst { it.satisfies.contains(wanted) } } ?: -1
                if (target >= 0) target else journey.indexOfLast { it.kind == FlowStepKind.REVIEW }
            }
            val percent = state.percent
            return OnboardingFlow(
                audience = audience,
                steps = journey,
                screen = index.coerceAtLeast(0),
                percent = percent,
                line = state.line,
                stageLabel = state.stageLabel,
                checklist = checklist,
                canSubmit = checklist.isNotEmpty() && checklist.all { it.done },
            )
        }
    }
}

/** One line of the server's checklist, as the summary screen renders it. */
data class ChecklistItem(val key: String, val label: String, val done: Boolean)

/** The whole `onboarding_state` read, mapped to what the app needs. */
data class OnboardingStateView(
    val kind: String? = null,
    val isVendor: Boolean = false,
    val steps: List<ChecklistItem> = emptyList(),
    val stage: Int = 0,
    val stageLabel: String? = null,
    val percent: Int = 0,
    val line: String = "",
    val agreementVersion: String = "",
    val minApi: Int = 26,
)

/** Which app is drawing the journey. */
enum class Audience { RIDER, VENDOR }

/**
 * The rider's twenty screens.
 *
 * The first four are the *eligibility* conversation, because a person who cannot be a rider
 * should learn that before taking nine photographs: the phone, the camera, the age, the
 * vehicle. The middle is the paperwork. The last four are what happens after — the wait, the
 * rejection, the approval, the first shift.
 *
 * Information screens are not padding. Each of the six states something a rider genuinely
 * asks support about, in the words of the brief: the phone requirement, the face check, the
 * payday and the cash rule, what the documents are for, what a decision means, and how cash
 * is sent.
 */
object RiderJourney {
    val SCREENS: List<FlowStep> = listOf(
        FlowStep(
            key = "welcome",
            title = "Ride with Undal",
            subtitle = "Twenty short steps. Most riders finish in a day.",
            kind = FlowStepKind.INFO,
        ),
        FlowStep(
            key = "phone",
            title = "Your phone",
            subtitle = "Undal for riders is Android only. The app records the phone you are on.",
            kind = FlowStepKind.FORM,
            satisfies = listOf("device"),
        ),
        FlowStep(
            key = "camera",
            title = "The face check",
            subtitle = "At the start and end of a shift the app takes one selfie. It needs your "
                + "front camera, and it never leaves Undal.",
            kind = FlowStepKind.INFO,
        ),
        FlowStep(
            key = "vehicle",
            title = "Motorbike or bicycle",
            subtitle = "A motorbike needs its registration and tax token. A bicycle needs a photo.",
            kind = FlowStepKind.CHOICE,
            satisfies = listOf("kind"),
        ),
        FlowStep(
            key = "license",
            title = "Driving licence and papers",
            subtitle = "A bicycle rider skips this screen; the checklist decides.",
            kind = FlowStepKind.DOCUMENTS,
            satisfies = listOf("documents"),
        ),
        FlowStep(
            key = "identity",
            title = "Your national ID",
            subtitle = "A clear photo of the original. No photocopies, no glare.",
            kind = FlowStepKind.DOCUMENTS,
            satisfies = listOf("documents"),
        ),
        FlowStep(
            key = "area",
            title = "Where you will ride",
            subtitle = "Drop a pin and search for the area. We check Undal delivers there.",
            kind = FlowStepKind.MAP,
            satisfies = listOf("area"),
        ),
        FlowStep(
            key = "hours",
            title = "How much you will ride",
            subtitle = "A target, not a rota. You choose your shifts every week.",
            kind = FlowStepKind.FORM,
            satisfies = listOf("area"),
        ),
        FlowStep(
            key = "payout",
            title = "Where your pay goes",
            subtitle = "bKash is what Undal recommends. The cash-out charge is on us.",
            kind = FlowStepKind.FORM,
            satisfies = listOf("profile"),
        ),
        FlowStep(
            key = "profile",
            title = "Your name and number",
            subtitle = "The number you ride with is the number support calls.",
            kind = FlowStepKind.FORM,
            satisfies = listOf("profile"),
        ),
        FlowStep(
            key = "payday",
            title = "Payday is Friday",
            subtitle = "Every Friday, by bKash, for the week that ended Thursday. A statement "
                + "PDF is in the app.",
            kind = FlowStepKind.INFO,
        ),
        FlowStep(
            key = "cash",
            title = "Cash you collect",
            subtitle = "You send it to Undal's bKash number at the end of a shift. Send Money, "
                + "not Cash Out — the charge is ours.",
            kind = FlowStepKind.INFO,
        ),
        FlowStep(
            key = "cash-rule",
            title = "Until it is sent",
            subtitle = "The screen stays until support matches the payment. You cannot start a "
                + "shift with cash outstanding.",
            kind = FlowStepKind.INFO,
        ),
        FlowStep(
            key = "training",
            title = "How a delivery works",
            subtitle = "Accept, collect, deliver, confirm. The app does the arithmetic and the "
                + "customer's address is only shown after you accept.",
            kind = FlowStepKind.INFO,
        ),
        FlowStep(
            key = "documents-review",
            title = "Check your documents",
            subtitle = "Every upload, in one list, with the one still missing named.",
            kind = FlowStepKind.DOCUMENTS,
            satisfies = listOf("documents"),
        ),
        FlowStep(
            key = "agreement",
            title = "The partner agreement",
            subtitle = "What Undal takes, what you keep, and the four rules that get a rider "
                + "removed.",
            kind = FlowStepKind.REVIEW,
            satisfies = listOf("agreement"),
        ),
        FlowStep(
            key = "summary",
            title = "Everything, in one page",
            subtitle = "The checklist, the pin, the pay. Nothing is sent until you press send.",
            kind = FlowStepKind.REVIEW,
        ),
        FlowStep(
            key = "submit",
            title = "Send it to Undal",
            subtitle = "Most riders hear back within two working days.",
            kind = FlowStepKind.REVIEW,
            satisfies = listOf("submit"),
        ),
        FlowStep(
            key = "waiting",
            title = "While you wait",
            subtitle = "You can install nothing else and nothing else is needed. We call the "
                + "number you gave if a document is unreadable.",
            kind = FlowStepKind.INFO,
        ),
        FlowStep(
            key = "decision",
            title = "The decision",
            subtitle = "Approved: you can go on shift. Rejected: the reason is on the screen and "
                + "you replace only the document it names.",
            kind = FlowStepKind.DONE,
        ),
    )
}

/**
 * The vendor's fifteen screens.
 *
 * Two facts drive the order: the *kind* decides which documents are asked for (a home kitchen
 * has no trade licence), and the *pin* decides whether Undal can deliver there at all — so the
 * kind is screen 2 and the pin is screen 6, before anybody photographs a menu.
 */
object VendorJourney {
    val SCREENS: List<FlowStep> = listOf(
        FlowStep(
            key = "welcome",
            title = "Sell on Undal",
            subtitle = "Fifteen steps. A restaurant and a home kitchen take different routes.",
            kind = FlowStepKind.INFO,
        ),
        FlowStep(
            key = "kind",
            title = "Restaurant or home kitchen",
            subtitle = "A restaurant needs a trade licence, TIN and BIN. A home kitchen needs "
                + "an ID and a utility bill.",
            kind = FlowStepKind.CHOICE,
            satisfies = listOf("kind"),
        ),
        FlowStep(
            key = "phone",
            title = "Your Android phone",
            subtitle = "Undal for partners is Android only. Orders arrive as notifications.",
            kind = FlowStepKind.FORM,
            satisfies = listOf("device"),
        ),
        FlowStep(
            key = "name",
            title = "Your shop's name",
            subtitle = "The name customers will see, and the name on the paperwork.",
            kind = FlowStepKind.FORM,
            satisfies = listOf("profile"),
        ),
        FlowStep(
            key = "contact",
            title = "Who we call",
            subtitle = "The owner's legal name, a mobile that answers, and an email.",
            kind = FlowStepKind.FORM,
            satisfies = listOf("profile"),
        ),
        FlowStep(
            key = "cuisines",
            title = "What you cook",
            subtitle = "Pick up to eight. These are the filters customers find you under.",
            kind = FlowStepKind.FORM,
            satisfies = listOf("cuisines"),
        ),
        FlowStep(
            key = "pin",
            title = "Where your kitchen is",
            subtitle = "Search the address, use your location, or drop the pin. We check the zone.",
            kind = FlowStepKind.MAP,
            satisfies = listOf("pin"),
        ),
        FlowStep(
            key = "hours",
            title = "When you are open",
            subtitle = "At least four hours a day, five days a week. That is the floor.",
            kind = FlowStepKind.HOURS,
            satisfies = listOf("hours"),
        ),
        FlowStep(
            key = "photos",
            title = "Your shopfront and kitchen",
            subtitle = "Two photos. Customers see the first one before they see your menu.",
            kind = FlowStepKind.DOCUMENTS,
            satisfies = listOf("documents"),
        ),
        FlowStep(
            key = "documents",
            title = "Your documents",
            subtitle = "One at a time. Each upload is saved as it finishes.",
            kind = FlowStepKind.DOCUMENTS,
            satisfies = listOf("documents"),
        ),
        FlowStep(
            key = "menu",
            title = "Your menu",
            subtitle = "A photo or a file of the menu you sell today. You will build the digital "
                + "menu in the app after approval.",
            kind = FlowStepKind.DOCUMENTS,
            satisfies = listOf("documents"),
        ),
        FlowStep(
            key = "payout",
            title = "Where your money goes",
            subtitle = "bKash is what Undal recommends. A bank needs its routing code.",
            kind = FlowStepKind.FORM,
            satisfies = listOf("profile"),
        ),
        FlowStep(
            key = "agreement",
            title = "The partner agreement",
            subtitle = "15% commission, 5% VAT, Saturday payouts, and the four rules that get a "
                + "shop removed.",
            kind = FlowStepKind.REVIEW,
            satisfies = listOf("agreement"),
        ),
        FlowStep(
            key = "summary",
            title = "Everything, in one page",
            subtitle = "The checklist, the pin, the week. Nothing is sent until you press send.",
            kind = FlowStepKind.REVIEW,
        ),
        FlowStep(
            key = "submit",
            title = "Send it to Undal",
            subtitle = "A restaurant is usually decided within two working days. Then you build "
                + "your menu and go live.",
            kind = FlowStepKind.DONE,
            satisfies = listOf("submit"),
        ),
    )
}

/**
 * The number of screens each journey has, as the brief states it.
 *
 * Asserted in a test rather than in a comment: "twenty screens" is a requirement, and a
 * refactor that merges two information screens is a refactor that quietly breaks it.
 */
object JourneySize {
    const val RIDER_SCREENS: Int = 20
    const val VENDOR_SCREENS: Int = 15
}

/**
 * What the app tells a partner about payday, in one place.
 *
 * The brief is specific — riders on Friday, vendors on Saturday, by bKash with the cash-out
 * charge on Undal, and the statement is a PDF — and a sentence repeated in four screens drifts
 * in three of them. These are the strings, quoted by the information screens.
 */
object PayoutCopy {
    const val RIDER_DAY: String = "Friday"
    const val VENDOR_DAY: String = "Saturday"
    const val METHOD_LINE: String = "bKash Send Money, with the cash-out charge on Undal."

    fun dayLine(audience: Audience): String = when (audience) {
        Audience.RIDER -> "Riders are paid every $RIDER_DAY for the week that ended Thursday."
        Audience.VENDOR -> "Partners are paid every $VENDOR_DAY for the week that ended Friday."
    }

    /** The rule the cash screen states, and the one a rider argues with support about. */
    const val CASH_RULE: String =
        "Cash you collect is sent to Undal's bKash number as Send Money, not Cash Out. " +
            "The charge is ours. The screen stays until support matches the payment."
}

/**
 * A week of opening hours, as the vendor flow collects it.
 *
 * The floor — **four hours a day, five days a week** — is the brief's, and it lives here once
 * so the eighth screen, the summary and a test all quote the same two numbers. The server has
 * `min_open_hours()` and `min_open_days()` and `prove-onboarding-flow.sql` asserts they still
 * equal these; a threshold in two places is a threshold that disagree within a release.
 */
data class DayHours(
    val weekday: Int,
    val opensAt: String = "10:00",
    val closesAt: String = "22:00",
    val closed: Boolean = false,
) {
    /** Hours open, to one decimal. Zero for a closed day, and for one whose times are equal. */
    val hours: Double
        get() {
            if (closed) return 0.0
            val open = minutes(opensAt)
            val close = minutes(closesAt)
            if (close <= open) return 0.0
            return (close - open) / 60.0
        }

    val dayName: String
        get() = WEEKDAY_NAMES.getOrElse(weekday) { "Day $weekday" }

    private fun minutes(time: String): Int {
        val parts = time.split(":")
        val hour = parts.getOrNull(0)?.toIntOrNull() ?: return 0
        val minute = parts.getOrNull(1)?.toIntOrNull() ?: 0
        return hour * 60 + minute
    }

    companion object {
        /** 0 = Sunday … 6 = Saturday, the same numbering as PostgreSQL's `extract(dow)`. */
        val WEEKDAY_NAMES: List<String> =
            listOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
    }
}

/** Seven days, and the two numbers the floor is made of. */
data class HoursWeek(val days: List<DayHours>) {
    val daysOpen: Int get() = days.count { !it.closed && it.hours > 0 }

    val totalHours: Double get() = days.sumOf { it.hours }

    val shortestDay: Double
        get() = days.filter { !it.closed && it.hours > 0 }.minOfOrNull { it.hours } ?: 0.0

    val meetsFloor: Boolean
        get() = daysOpen >= MIN_DAYS && shortestDay >= MIN_HOURS_PER_DAY

    /** The sentence the eighth screen and the summary both show; the server's, in shape. */
    val summaryLine: String
        get() = when {
            daysOpen == 0 -> "Tell us when you are open."
            daysOpen < MIN_DAYS ->
                "Open $daysOpen day(s). Undal needs at least $MIN_DAYS."
            shortestDay < MIN_HOURS_PER_DAY ->
                "Your shortest day is ${round1(shortestDay)} hours. Undal needs at least " +
                    "$MIN_HOURS_PER_DAY hours a day."
            else -> "Open $daysOpen days, ${round1(totalHours)} hours a week. That clears the floor."
        }

    /** One day changed, the rest kept — the eighth screen saves a day at a time. */
    fun with(day: DayHours): HoursWeek =
        HoursWeek(days.map { existing -> if (existing.weekday == day.weekday) day else existing })

    companion object {
        const val MIN_HOURS_PER_DAY: Double = 4.0
        const val MIN_DAYS: Int = 5

        /** Ten to ten, six days, Friday closed — the common shape for a Dhaka kitchen. */
        fun standard(): HoursWeek = HoursWeek(
            DayHours.WEEKDAY_NAMES.indices.map { weekday ->
                DayHours(
                    weekday = weekday,
                    closed = weekday == 5,
                )
            },
        )

        /** Empty, for a shop that would rather type its own week than adjust ours. */
        fun blank(): HoursWeek = HoursWeek(
            DayHours.WEEKDAY_NAMES.indices.map { weekday ->
                DayHours(weekday = weekday, opensAt = "10:00", closesAt = "10:00", closed = true)
            },
        )
    }
}

private fun round1(value: Double): String {
    val scaled = Math.round(value * 10.0)
    return "${scaled / 10}.${Math.abs(scaled % 10)}"
}

/**
 * The cuisines a shop may pick, and the eight it may pick.
 *
 * The list is the *leaf* categories of `0157`'s seed — the same slugs `undal_categories` holds —
 * because the server refuses a parent ("Restaurants" is not a cuisine). It is duplicated here
 * for the picker only: the server's copy is the authority, and a slug this file carries but the
 * database does not is a chip that produces a refusal when tapped.
 *
 * Eight is the cap in the server's schema (`cuisines` is capped at eight in the zod schema and
 * the picker's own limit). More than eight filters is a shop that appears under everything,
 * which is the same as appearing under nothing.
 */
data class CuisineChoice(val slug: String, val label: String, val section: String) {
    companion object {
        const val MAX: Int = 8

        val CATALOGUE: List<CuisineChoice> = listOf(
            CuisineChoice("fast-burger", "Burger", "Fast food"),
            CuisineChoice("fast-pizza", "Pizza", "Fast food"),
            CuisineChoice("fast-fried-chicken", "Fried chicken", "Fast food"),
            CuisineChoice("fast-sandwich", "Sandwich", "Fast food"),
            CuisineChoice("fast-wrap", "Wrap & shawarma", "Fast food"),
            CuisineChoice("fast-noodles", "Noodles", "Fast food"),
            CuisineChoice("biryani-kacchi", "Kacchi biryani", "Biryani"),
            CuisineChoice("biryani-chicken", "Chicken biryani", "Biryani"),
            CuisineChoice("biryani-beef", "Beef biryani", "Biryani"),
            CuisineChoice("biryani-tehari", "Tehari", "Biryani"),
            CuisineChoice("deshi-rice", "Rice & curry", "Deshi"),
            CuisineChoice("deshi-fish-curry", "Fish curry", "Deshi"),
            CuisineChoice("deshi-beef", "Beef", "Deshi"),
            CuisineChoice("deshi-khichuri", "Khichuri", "Deshi"),
            CuisineChoice("deshi-vorta", "Bhorta", "Deshi"),
            CuisineChoice("street-fuchka", "Fuchka", "Street food"),
            CuisineChoice("street-chotpoti", "Chotpoti", "Street food"),
            CuisineChoice("street-roll", "Roll", "Street food"),
            CuisineChoice("street-grill", "Grill & bhuna", "Street food"),
            CuisineChoice("bakery-cake", "Cake", "Bakery"),
            CuisineChoice("bakery-pastry", "Pastry", "Bakery"),
            CuisineChoice("bakery-bread", "Bread", "Bakery"),
            CuisineChoice("dessert-sweet", "Sweets", "Dessert"),
            CuisineChoice("dessert-icecream", "Ice cream", "Dessert"),
            CuisineChoice("beverage-tea", "Tea", "Beverages"),
            CuisineChoice("beverage-coffee", "Coffee", "Beverages"),
            CuisineChoice("beverage-lassi", "Lassi", "Beverages"),
            CuisineChoice("home-tiffin", "Tiffin service", "Home kitchen"),
            CuisineChoice("home-pitha", "Pitha & nasta", "Home kitchen"),
            CuisineChoice("home-gudhok", "Home cooked", "Home kitchen"),
        )

        /** The sections this catalogue knows; a slug equal to one is a section, not a cuisine. */
        val SECTIONS: Set<String> = CATALOGUE.map { it.section }.toSet()

        /**
         * True for the *database's* parent slugs.
         *
         * A section name in this catalogue is not the same string as a category slug, so the
         * common parents are listed explicitly: the server would refuse them and the screen
         * should say so before a round trip.
         */
        fun isSection(slug: String): Boolean = slug in setOf(
            "restaurants", "home-kitchen", "fast-food", "biryani", "deshi", "street-food",
            "bakery", "dessert", "beverage", "snacks", "grocery",
        )

        /** The labels for slugs, so a saved profile can be shown without the picker. */
        fun labelFor(slug: String): String =
            CATALOGUE.firstOrNull { it.slug == slug }?.label ?: slug
    }
}
