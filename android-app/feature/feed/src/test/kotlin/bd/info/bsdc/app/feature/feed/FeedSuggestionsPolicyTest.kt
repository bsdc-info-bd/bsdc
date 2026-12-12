package bd.info.bsdc.app.feature.feed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The suggested-rail brain: scoring, dedup, rail assembly and interleave positions.
 *
 * Every value asserted here was first reproduced by a faithful port of the policy, so the expectations
 * are derived rather than guessed. The point of the suite is the three promises in the policy's doc:
 * never suggest what the member acted on, personalise by a blend (affinity leading), and stay
 * deterministic so the feed does not flicker between frames.
 */
class FeedSuggestionsPolicyTest {

    private fun candidate(
        id: String,
        kind: FeedSuggestionKind,
        affinity: Float = 0f,
        recency: Float = 0f,
        popularity: Float = 0f,
        actedOn: Boolean = false,
    ) = FeedSuggestionCandidate(id, kind, affinity, recency, popularity, actedOn)

    private fun assertScore(expected: Double, actual: Float) =
        assertEquals(expected, actual.toDouble(), 1e-4)

    // --- score -------------------------------------------------------------

    @Test
    fun scoreBlendsAffinityRecencyAndPopularity() {
        assertScore(1.0, FeedSuggestionsPolicy.score(candidate("x", FeedSuggestionKind.JOBS, 1f, 1f, 1f)))
        assertScore(0.55, FeedSuggestionsPolicy.score(candidate("x", FeedSuggestionKind.JOBS, 1f, 0f, 0f)))
        assertScore(0.20, FeedSuggestionsPolicy.score(candidate("x", FeedSuggestionKind.JOBS, 0f, 1f, 0f)))
        assertScore(0.25, FeedSuggestionsPolicy.score(candidate("x", FeedSuggestionKind.JOBS, 0f, 0f, 1f)))
    }

    @Test
    fun affinityLeadsTheBlendSoAMatchBeatsMerelyFreshOrPopular() {
        val match = FeedSuggestionsPolicy.score(candidate("m", FeedSuggestionKind.JOBS, affinity = 1f))
        val fresh = FeedSuggestionsPolicy.score(candidate("f", FeedSuggestionKind.JOBS, recency = 1f))
        val popular = FeedSuggestionsPolicy.score(candidate("p", FeedSuggestionKind.JOBS, popularity = 1f))
        assertTrue("a skill match outranks a brand-new item", match > fresh)
        assertTrue("a skill match outranks a popular item", match > popular)
    }

    @Test
    fun scoreClampsOutOfRangeInputsAndTreatsNaNAsZero() {
        assertScore(1.0, FeedSuggestionsPolicy.score(candidate("x", FeedSuggestionKind.JOBS, 5f, 5f, 5f)))
        assertScore(0.0, FeedSuggestionsPolicy.score(candidate("x", FeedSuggestionKind.JOBS, -3f, -1f, -2f)))
        assertScore(
            0.45,
            FeedSuggestionsPolicy.score(candidate("x", FeedSuggestionKind.JOBS, Float.NaN, 1f, 1f)),
        )
    }

    // --- rankKind ----------------------------------------------------------

    @Test
    fun rankKindDropsActedOnAndBlankIdsAndDedupesById() {
        val ranked = FeedSuggestionsPolicy.rankKind(
            listOf(
                candidate("b", FeedSuggestionKind.JOBS, affinity = 0.9f),
                candidate("a", FeedSuggestionKind.JOBS, affinity = 0.9f),
                candidate("c", FeedSuggestionKind.JOBS, affinity = 0.2f, actedOn = true),
                candidate("a", FeedSuggestionKind.JOBS, affinity = 0.1f), // duplicate id, lower score
                candidate("", FeedSuggestionKind.JOBS, affinity = 1f), // blank id
                candidate("d", FeedSuggestionKind.JOBS, affinity = 0.5f),
            ),
        )
        // c is acted-on, the blank id is dropped, the duplicate "a" collapses to its first (higher)
        // entry; a and b tie on score so id order decides, then d.
        assertEquals(listOf("a", "b", "d"), ranked.map { it.id })
    }

    @Test
    fun rankKindSortsByScoreDescendingAndCapsAtMaxCards() {
        val ranked = FeedSuggestionsPolicy.rankKind(
            listOf(
                candidate("low", FeedSuggestionKind.GIGS, affinity = 0.1f),
                candidate("high", FeedSuggestionKind.GIGS, affinity = 0.9f),
                candidate("mid", FeedSuggestionKind.GIGS, affinity = 0.5f),
            ),
            maxCards = 2,
        )
        assertEquals(listOf("high", "mid"), ranked.map { it.id })
    }

    @Test
    fun rankKindWithNonPositiveCapIsEmpty() {
        assertEquals(
            emptyList<FeedSuggestionCandidate>(),
            FeedSuggestionsPolicy.rankKind(listOf(candidate("a", FeedSuggestionKind.JOBS, 1f)), maxCards = 0),
        )
    }

    // --- buildRails --------------------------------------------------------

    @Test
    fun buildRailsDropsKindsBelowTheMinimumAndOrdersByPriority() {
        val rails = FeedSuggestionsPolicy.buildRails(
            listOf(
                candidate("p1", FeedSuggestionKind.PEOPLE, affinity = 0.9f),
                candidate("p2", FeedSuggestionKind.PEOPLE, affinity = 0.8f),
                candidate("j1", FeedSuggestionKind.JOBS, affinity = 0.95f),
                candidate("j2", FeedSuggestionKind.JOBS, affinity = 0.6f),
                candidate("g1", FeedSuggestionKind.GROUPS, affinity = 0.3f), // lone -> below minimum
                candidate("e1", FeedSuggestionKind.EVENTS, affinity = 0.5f),
                candidate("e2", FeedSuggestionKind.EVENTS, affinity = 0.5f),
            ),
        )
        assertEquals(
            listOf(FeedSuggestionKind.JOBS, FeedSuggestionKind.PEOPLE, FeedSuggestionKind.EVENTS),
            rails.map { it.kind },
        )
        assertEquals(listOf("j1", "j2"), rails.first { it.kind == FeedSuggestionKind.JOBS }.candidateIds)
    }

    @Test
    fun buildRailsHonoursTheMaxRailCap() {
        val rails = FeedSuggestionsPolicy.buildRails(
            listOf(
                candidate("p1", FeedSuggestionKind.PEOPLE, affinity = 0.9f),
                candidate("p2", FeedSuggestionKind.PEOPLE, affinity = 0.8f),
                candidate("j1", FeedSuggestionKind.JOBS, affinity = 0.95f),
                candidate("j2", FeedSuggestionKind.JOBS, affinity = 0.6f),
            ),
            maxRails = 1,
        )
        assertEquals(listOf(FeedSuggestionKind.JOBS), rails.map { it.kind })
    }

    @Test
    fun equalPriorityRailsFallBackToTheFixedKindOrder() {
        // Both kinds top out at the same score, so PEOPLE (earlier in the enum) leads - deterministically.
        val rails = FeedSuggestionsPolicy.buildRails(
            listOf(
                candidate("j1", FeedSuggestionKind.JOBS, affinity = 0.7f),
                candidate("j2", FeedSuggestionKind.JOBS, affinity = 0.1f),
                candidate("p1", FeedSuggestionKind.PEOPLE, affinity = 0.7f),
                candidate("p2", FeedSuggestionKind.PEOPLE, affinity = 0.1f),
            ),
        )
        assertEquals(
            listOf(FeedSuggestionKind.PEOPLE, FeedSuggestionKind.JOBS),
            rails.map { it.kind },
        )
    }

    @Test
    fun buildRailsIsDeterministicAcrossRepeatedCalls() {
        val input = listOf(
            candidate("p1", FeedSuggestionKind.PEOPLE, affinity = 0.9f),
            candidate("p2", FeedSuggestionKind.PEOPLE, affinity = 0.8f),
            candidate("j1", FeedSuggestionKind.JOBS, affinity = 0.95f),
            candidate("j2", FeedSuggestionKind.JOBS, affinity = 0.6f),
        )
        val first = FeedSuggestionsPolicy.buildRails(input)
        val second = FeedSuggestionsPolicy.buildRails(input)
        assertEquals(first, second)
    }

    @Test
    fun buildRailsOnEmptyInputOrNonPositiveCapIsEmpty() {
        assertEquals(emptyList<FeedSuggestionRail>(), FeedSuggestionsPolicy.buildRails(emptyList()))
        assertEquals(
            emptyList<FeedSuggestionRail>(),
            FeedSuggestionsPolicy.buildRails(
                listOf(candidate("p1", FeedSuggestionKind.PEOPLE, 1f), candidate("p2", FeedSuggestionKind.PEOPLE, 1f)),
                maxRails = 0,
            ),
        )
    }

    @Test
    fun actedOnCandidatesNeverBecomeARail() {
        val rails = FeedSuggestionsPolicy.buildRails(
            listOf(
                candidate("j1", FeedSuggestionKind.JOBS, affinity = 1f, actedOn = true),
                candidate("j2", FeedSuggestionKind.JOBS, affinity = 1f, actedOn = true),
            ),
        )
        assertEquals(emptyList<FeedSuggestionRail>(), rails)
    }

    // --- railInsertPositions ----------------------------------------------

    @Test
    fun railsAreSpreadThroughTheFeedNotClusteredAtTheTop() {
        assertEquals(listOf(3, 9, 15), FeedSuggestionsPolicy.railInsertPositions(postCount = 20, railCount = 4))
        assertEquals(listOf(3, 9, 15, 21), FeedSuggestionsPolicy.railInsertPositions(postCount = 30, railCount = 4))
    }

    @Test
    fun aShortFeedShowsFewerRailsRatherThanTrailingThemPastTheEnd() {
        // Only index 3 fits before 9 posts (the next would be 9, which is not < 9).
        assertEquals(listOf(3), FeedSuggestionsPolicy.railInsertPositions(postCount = 9, railCount = 3))
        // The first rail sits after 3 posts, so 2 posts leave no room at all.
        assertEquals(emptyList<Int>(), FeedSuggestionsPolicy.railInsertPositions(postCount = 2, railCount = 4))
    }

    @Test
    fun degeneratePositionInputsAreEmpty() {
        assertEquals(emptyList<Int>(), FeedSuggestionsPolicy.railInsertPositions(postCount = 0, railCount = 3))
        assertEquals(emptyList<Int>(), FeedSuggestionsPolicy.railInsertPositions(postCount = 20, railCount = 0))
    }

    @Test
    fun theConstantsAreSaneSoTheFeedStaysPostLed() {
        assertTrue(FeedSuggestionsPolicy.MIN_CANDIDATES_PER_RAIL >= 1)
        assertTrue(FeedSuggestionsPolicy.MAX_CARDS_PER_RAIL >= FeedSuggestionsPolicy.MIN_CANDIDATES_PER_RAIL)
        assertTrue(FeedSuggestionsPolicy.RAIL_SPACING >= 1)
        assertTrue(FeedSuggestionsPolicy.FIRST_RAIL_AFTER >= 1)
        assertTrue(FeedSuggestionsPolicy.MAX_RAILS_PER_PAGE >= 1)
    }

    // --- railIndexByPostIndex (how the feed places rails without shifting a post's index) ---

    @Test
    fun railIndexByPostIndexMapsEachPositionToItsRailOrder() {
        assertEquals(
            mapOf(3 to 0, 9 to 1, 15 to 2),
            FeedSuggestionsPolicy.railIndexByPostIndex(postCount = 20, railCount = 4),
        )
        assertEquals(
            mapOf(3 to 0, 9 to 1, 15 to 2, 21 to 3),
            FeedSuggestionsPolicy.railIndexByPostIndex(postCount = 30, railCount = 4),
        )
    }

    @Test
    fun railIndexByPostIndexIsEmptyWhenNoRailFitsSoTheFeedIsUnchanged() {
        assertEquals(
            emptyMap<Int, Int>(),
            FeedSuggestionsPolicy.railIndexByPostIndex(postCount = 2, railCount = 4),
        )
        assertEquals(
            emptyMap<Int, Int>(),
            FeedSuggestionsPolicy.railIndexByPostIndex(postCount = 20, railCount = 0),
        )
    }

    // --- personalisation helpers: interest + location affinity, recency, popularity ---

    @Test
    fun affinityRewardsSharedSkillsAndLiftsAMatchInTheSameCity() {
        assertScore(
            0.5,
            FeedSuggestionsPolicy.affinity(listOf("kotlin", "android"), "Sylhet", listOf("kotlin", "android", "compose"), ""),
        )
        assertScore(
            1.0,
            FeedSuggestionsPolicy.affinity(listOf("kotlin"), "Sylhet", listOf("kotlin"), "sylhet"),
        )
        assertScore(
            0.25,
            FeedSuggestionsPolicy.affinity(listOf("java"), "Dhaka", listOf("kotlin"), "dhaka"),
        )
    }

    @Test
    fun affinityIsZeroWithoutSignalsAndNeverThrowsOnBlankInputs() {
        assertScore(0.0, FeedSuggestionsPolicy.affinity(emptyList(), "Sylhet", listOf("kotlin"), ""))
        assertScore(0.0, FeedSuggestionsPolicy.affinity(listOf("kotlin"), "", emptyList(), ""))
        assertScore(0.0, FeedSuggestionsPolicy.affinity(emptyList(), "", emptyList(), ""))
    }

    @Test
    fun recencyFallsWithListPositionAndIsSafeForTinyLists() {
        assertScore(1.0, FeedSuggestionsPolicy.recencyByPosition(index = 0, count = 5))
        assertScore(0.5, FeedSuggestionsPolicy.recencyByPosition(index = 2, count = 5))
        assertScore(0.0, FeedSuggestionsPolicy.recencyByPosition(index = 4, count = 5))
        assertScore(1.0, FeedSuggestionsPolicy.recencyByPosition(index = 0, count = 1))
        assertScore(1.0, FeedSuggestionsPolicy.recencyByPosition(index = 0, count = 0))
    }

    @Test
    fun popularitySaturatesTowardOneWithoutEverExceedingIt() {
        assertScore(0.0, FeedSuggestionsPolicy.popularityFromCount(0))
        assertScore(0.5, FeedSuggestionsPolicy.popularityFromCount(50))
        assertScore(0.6667, FeedSuggestionsPolicy.popularityFromCount(100))
        assertTrue(FeedSuggestionsPolicy.popularityFromCount(1_000_000) <= 1.0f)
    }
}
