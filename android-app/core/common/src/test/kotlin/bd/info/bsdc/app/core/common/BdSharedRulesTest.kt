package bd.info.bsdc.app.core.common

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BdSharedRulesTest {
    @Test
    fun `normalizes Bangladesh mobile prefixes and separators`() {
        assertEquals("01712345678", BdInputRules.normaliseBdMobile("+8801712345678"))
        assertEquals("01712345678", BdInputRules.normaliseBdMobile("8801712345678"))
        assertEquals("01712345678", BdInputRules.normaliseBdMobile("01712-345 678"))
        assertTrue(BdInputRules.isBdMobile("+8801712345678"))
        assertFalse(BdInputRules.isBdMobile("02123456789"))
    }

    @Test
    fun `validates the database NID and transaction identifier bounds`() {
        assertTrue(BdInputRules.isNid("1234567890"))
        assertTrue(BdInputRules.isNid("1234567890123"))
        assertTrue(BdInputRules.isNid("12345678901234567"))
        assertFalse(BdInputRules.isNid("123456789"))
        assertFalse(BdInputRules.isNid("12345678901a"))

        assertTrue(BdInputRules.isTxnId("AB12"))
        assertTrue(BdInputRules.isTxnId("A".repeat(40)))
        assertFalse(BdInputRules.isTxnId("ABC"))
        assertFalse(BdInputRules.isTxnId("A".repeat(41)))
    }

    @Test
    fun `formats taka consistently with lakh grouping and Bengali digits`() {
        assertEquals("৳150", BdMoneyFormatter.formatTaka(15_000, bn = false))
        assertEquals("৳120.50", BdMoneyFormatter.formatTaka(12_050, bn = false))
        assertEquals("-৳120.50", BdMoneyFormatter.formatTaka(-12_050, bn = false))
        assertEquals("৳10,00,000", BdMoneyFormatter.formatTaka(100_000_000, bn = false))
        assertEquals("৳১০,০০,০০০", BdMoneyFormatter.formatTaka(100_000_000, bn = true))
    }
}
