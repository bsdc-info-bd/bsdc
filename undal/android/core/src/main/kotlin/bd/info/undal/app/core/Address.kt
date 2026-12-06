package bd.info.undal.app.core

/**
 * The address book, as the customer edits it.
 *
 * Three rules that are the platform's, mirrored here so the checkout screen can refuse
 * before a round trip — and, more importantly, so it can *explain*:
 *
 *  1. **A phone number is 11 digits starting `01`.** Bangladeshi mobile numbers are
 *     `01[3-9]` followed by eight digits. A 10-digit number is a landline, and a rider
 *     cannot call it from a bike.
 *  2. **A label is required but short.** "Home", "Office", "Bari" — the customer picks
 *     one of three or types their own; an unlabelled address is one a customer cannot
 *     tell from the other three.
 *  3. **A coordinate is mandatory.** An address with no pin cannot be delivered to,
 *     because routing needs a point, not a sentence. The app asks for the pin before it
 *     offers to save.
 */
object AddressRules {

    /** `01[3-9]` + 8 digits, the Bangladeshi mobile shape. */
    private val MOBILE = Regex("""^01[3-9]\d{8}$""")

    const val MAX_LABEL = 24

    /** Short enough for "House 12, Road 5", long enough to be more than a word. */
    const val MIN_ADDRESS = 10
    const val MAX_TEXT = 300

    fun phoneValid(phone: String): Boolean = MOBILE.matches(phone.trim())

    /** The sentence under the field, or null when it is fine (or empty). */
    fun phoneProblem(phone: String): String? {
        val trimmed = phone.trim()
        if (trimmed.isEmpty()) return "A rider needs a number to call."
        if (MOBILE.matches(trimmed)) return null
        return if (trimmed.length != 11) {
            "A mobile number is 11 digits, starting with 01."
        } else {
            "That is not a Bangladeshi mobile number — the third digit is 3 to 9."
        }
    }

    fun labelProblem(label: String): String? {
        val trimmed = label.trim()
        return when {
            trimmed.isEmpty() -> "Give the address a name you will recognise."
            trimmed.length > MAX_LABEL -> "Keep the name under $MAX_LABEL characters."
            else -> null
        }
    }

    /**
     * An address has to be findable, and one word never is.
     *
     * "Mirpur" is a neighbourhood of several hundred thousand people. The first version
     * of this rule only checked the length, so six characters of area name passed as a
     * delivery address — the kind of validation that looks present and does nothing. A
     * real address names at least two things (a house and a road, a road and an area),
     * and this asks for exactly that plus enough characters to hold them.
     */
    fun textProblem(text: String): String? {
        val trimmed = text.trim()
        val words = trimmed.split(Regex("""\s+""")).filter { word ->
            word.any { it.isLetterOrDigit() }
        }
        return when {
            trimmed.length < MIN_ADDRESS || words.size < 2 ->
                "Add the house, road and area — a rider has to find it."
            trimmed.length > MAX_TEXT -> "That address is too long."
            else -> null
        }
    }

    /** The three labels offered as chips; a customer may type a fourth. */
    val SUGGESTED = listOf("Home", "Office", "Bari")
}
