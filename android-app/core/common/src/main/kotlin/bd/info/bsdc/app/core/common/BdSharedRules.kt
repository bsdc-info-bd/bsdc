package bd.info.bsdc.app.core.common

/**
 * App-wide Bangladesh input rules shared by independent feature modules.
 *
 * Keep these primitives below feature modules so badge, marketplace, and future account forms use
 * one authority without introducing feature-to-feature Gradle dependencies.
 */
object BdInputRules {
    private val BD_MOBILE = Regex("^01[3-9][0-9]{8}$")
    private val NID = Regex("[0-9]{10}|[0-9]{13}|[0-9]{17}")

    /** Strips spaces, dashes and the +880 / 880 country prefix from a mobile number. */
    fun normaliseBdMobile(input: String): String {
        val digits = input.filterNot { it == ' ' || it == '-' }
        return when {
            digits.startsWith("+880") -> "0" + digits.substring(4)
            digits.startsWith("880") && digits.length == 13 -> "0" + digits.substring(3)
            else -> digits
        }
    }

    fun isBdMobile(input: String): Boolean = BD_MOBILE.matches(normaliseBdMobile(input))

    /** NID is 10, 13 or 17 digits, matching the database check. */
    fun isNid(input: String): Boolean = NID.matches(input.trim())

    /** A transaction identifier has the same 4–40 character bound as the database rule. */
    fun isTxnId(input: String): Boolean = input.trim().length in 4..40
}

/** Bilingual Bangladeshi taka formatting shared by marketplace and badge features. */
object BdMoneyFormatter {
    /** Taka label, e.g. 15000 poisha becomes ৳150. Uses lakh grouping and optional Bangla digits. */
    fun formatTaka(poisha: Long, bn: Boolean): String {
        val negative = poisha < 0
        val absolute = kotlin.math.abs(poisha)
        val taka = absolute / 100
        val paisa = absolute % 100
        val body = buildString {
            append(groupLakh(taka.toString()))
            if (paisa != 0L) {
                append('.')
                append(paisa.toString().padStart(2, '0'))
            }
        }
        val digits = if (bn) BanglaDigitFormatter.toBanglaDigits(body) else body
        return "${if (negative) "-" else ""}৳$digits"
    }

    /** Lakh grouping for a plain digit string, e.g. 1000000 becomes 10,00,000. */
    private fun groupLakh(digits: String): String {
        if (digits.length <= 3) return digits
        val head = digits.substring(0, digits.length - 3)
        val tail = digits.substring(digits.length - 3)
        val groups = mutableListOf<String>()
        var rest = head
        while (rest.length > 2) {
            groups.add(0, rest.substring(rest.length - 2))
            rest = rest.substring(0, rest.length - 2)
        }
        if (rest.isNotEmpty()) groups.add(0, rest)
        return groups.joinToString(",") + "," + tail
    }
}
