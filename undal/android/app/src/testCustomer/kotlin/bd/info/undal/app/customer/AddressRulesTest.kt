package bd.info.undal.app.customer

import bd.info.undal.app.core.AddressRules
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The address book's three rules, each of which is a sentence the customer is owed
 * *before* they save — not a 400 after.
 */
class AddressRulesTest {

    @Test
    fun `a Bangladeshi mobile is 11 digits starting 01, third digit 3 to 9`() {
        assertThat(AddressRules.phoneValid("01712345678")).isTrue()
        assertThat(AddressRules.phoneValid("01912345678")).isTrue()
        assertThat(AddressRules.phoneValid("01212345678")).isFalse()
        assertThat(AddressRules.phoneValid("0171234567")).isFalse()
        assertThat(AddressRules.phoneValid("017123456789")).isFalse()
    }

    @Test
    fun `a wrong-length number says so, and a right-length wrong one says the real rule`() {
        assertThat(AddressRules.phoneProblem("")).isEqualTo("A rider needs a number to call.")
        assertThat(AddressRules.phoneProblem("0171234567"))
            .isEqualTo("A mobile number is 11 digits, starting with 01.")
        // The useful case: eleven digits, but a landline prefix.
        assertThat(AddressRules.phoneProblem("02212345678"))
            .isEqualTo("That is not a Bangladeshi mobile number — the third digit is 3 to 9.")
        assertThat(AddressRules.phoneProblem("01712345678")).isNull()
    }

    @Test
    fun `a label is required and short`() {
        assertThat(AddressRules.labelProblem("")).isNotNull()
        assertThat(AddressRules.labelProblem("Home")).isNull()
        assertThat(AddressRules.labelProblem("Bari")).isNull()
        assertThat(AddressRules.labelProblem("x".repeat(AddressRules.MAX_LABEL + 1))).isNotNull()
    }

    @Test
    fun `an address must be findable, which means more than a word`() {
        // One word is a neighbourhood of several hundred thousand people, not a door.
        assertThat(AddressRules.textProblem("Mirpur")).isNotNull()
        assertThat(AddressRules.textProblem("Road 5")).isNotNull()
        assertThat(AddressRules.textProblem("House 12, Road 5, Mirpur 10")).isNull()
        assertThat(AddressRules.textProblem("x".repeat(AddressRules.MAX_TEXT + 1))).isNotNull()
    }

    @Test
    fun `three labels are offered and a fourth may be typed`() {
        assertThat(AddressRules.SUGGESTED).containsExactly("Home", "Office", "Bari")
    }
}
