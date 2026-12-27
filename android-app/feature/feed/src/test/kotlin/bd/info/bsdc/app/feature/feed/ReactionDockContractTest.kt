package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.ReactionKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Verifies 1:1 parity between custom 3D vector emoji reactions in `ReactionDock.kt`
 * and the canonical PostgreSQL `bsdc_reaction` enum (the Forem wire contract
 * extended by migrations 0219 and 0220).
 */
class ReactionDockContractTest {
    @Test
    fun allDatabaseReactionKindsHaveUniqueVisualEntries() {
        val kinds = BSDC_REACTION_VISUALS.map { it.kind }
        assertEquals(ReactionKind.entries.size, kinds.size)
        assertEquals(ReactionKind.entries.toSet(), kinds.toSet())
    }

    @Test
    fun wireNamesMatchPostgresBsdcReactionEnum() {
        val expectedWireNames = setOf(
            "like", "insightful", "celebrate", "support", "curious",
            "unicorn", "exploding_head", "raised_hands", "fire",
        )
        val actualWireNames = BSDC_REACTION_VISUALS.map { it.kind.wireName }.toSet()
        assertEquals(expectedWireNames, actualWireNames)
    }

    @Test
    fun legacyPickerKeepsItsOriginalFiveValues() {
        assertEquals(5, BSDC_LEGACY_REACTION_VISUALS.size)
        assertEquals(
            setOf("like", "insightful", "celebrate", "support", "curious"),
            BSDC_LEGACY_REACTION_VISUALS.map { it.kind.wireName }.toSet(),
        )
    }

    @Test
    fun everyReactionHasNonEmptyEnglishAndBanglaLabels() {
        for (kind in ReactionKind.entries) {
            val meta = reactionMetaOf(kind)
            assertEquals(kind, meta.kind)
            assertTrue("EN label missing for $kind", meta.label(AppLanguage.EN).isNotBlank())
            assertTrue("BN label missing for $kind", meta.label(AppLanguage.BN).isNotBlank())
        }
    }
}
