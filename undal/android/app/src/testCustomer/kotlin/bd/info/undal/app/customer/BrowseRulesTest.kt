package bd.info.undal.app.customer

import bd.info.undal.app.core.Hours
import bd.info.undal.app.customer.browse.BrowseRules
import bd.info.undal.app.customer.data.StoreCardDto
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The home list's ordering and its two empty states.
 *
 * The empty-state assertions are the ones that matter: "no vendors in your area" and
 * "nothing matched" are different sentences with different buttons, and collapsing them
 * is the single most common reason a customer concludes the app has no shops.
 */
class BrowseRulesTest {

    private fun store(
        id: String = "s1",
        open: Boolean = true,
        rating: Double = 4.0,
        ratingCount: Int = 0,
        distanceKm: Double = 3.0,
        prep: Int = 30,
        opensInMinutes: Int? = null,
    ) = StoreCardDto(
        id = id,
        name = "Shop $id",
        rating = rating,
        ratingCount = ratingCount,
        distanceKm = distanceKm,
        prepMinutes = prep,
        isOpenNow = open,
        opensInMinutes = opensInMinutes,
    )

    private val openNow: (StoreCardDto) -> Boolean = { it.isOpenNow }

    @Test
    fun `closed shops are kept but moved below open ones`() {
        val closedNearby = store(id = "closed", open = false, distanceKm = 0.4)
        val openFar = store(id = "open", distanceKm = 6.0)

        val ordered = BrowseRules.displayOrder(listOf(closedNearby, openFar), openNow)

        // Not filtered out: a customer who searched for it by name must still find it.
        assertThat(ordered.map { it.id }).containsExactly("open", "closed").inOrder()
    }

    @Test
    fun `the partition does not re-sort within a group`() {
        // The rank score is the Brain's only defensible order; re-sorting by distance
        // here would contradict every rank chip on the cards.
        val first = store(id = "a", distanceKm = 5.0)
        val second = store(id = "b", distanceKm = 1.0)
        val third = store(id = "c", open = false)

        val ordered = BrowseRules.displayOrder(listOf(first, second, third), openNow)
        assertThat(ordered.map { it.id }).containsExactly("a", "b", "c").inOrder()
    }

    @Test
    fun `a closed shop says when it opens, not just that it is shut`() {
        val inForty = BrowseRules.closedLine(store(open = false, opensInMinutes = 40))
        val tonight = BrowseRules.closedLine(store(open = false, opensInMinutes = 11 * 60))
        val tomorrow = BrowseRules.closedLine(store(open = false, opensInMinutes = 13 * 60))
        val unknown = BrowseRules.closedLine(store(open = false))

        assertThat(inForty).isEqualTo("Opens in 40 minutes")
        // Within twelve hours the shop opens today, and the wait is worth knowing.
        assertThat(tonight).isEqualTo("Opens in 11 h")
        // Beyond that it opens on another day, which is the more useful word.
        assertThat(tomorrow).isEqualTo("Opens in tomorrow")
        assertThat(unknown).isEqualTo("Closed now")
        assertThat(BrowseRules.closedLine(store(open = true))).isNull()
    }

    @Test
    fun `an open shop never shows an opening line`() {
        assertThat(BrowseRules.rankChip(store(rating = 4.8, ratingCount = 40)))
            .isEqualTo("Loved nearby · 4.8★")
        assertThat(BrowseRules.rankChip(store(open = false))).isNull()
    }

    @Test
    fun `no shops at all is the no-vendors state, with no query`() {
        val emptiness = BrowseRules.emptiness(stores = emptyList(), query = "", totalVendorsNearby = 0)
        assertThat(emptiness).isInstanceOf(BrowseRules.Emptiness.NoVendorsNearby::class.java)
    }

    @Test
    fun `a filter that matched nothing is a different state from an empty area`() {
        val filtered = BrowseRules.emptiness(
            stores = emptyList(),
            query = "biryani",
            totalVendorsNearby = 14,
        )
        assertThat(filtered).isInstanceOf(BrowseRules.Emptiness.NoMatches::class.java)
        assertThat((filtered as BrowseRules.Emptiness.NoMatches).query).isEqualTo("biryani")
    }

    @Test
    fun `a list with shops has no empty state`() {
        val emptiness = BrowseRules.emptiness(
            stores = listOf(store()),
            query = "",
            totalVendorsNearby = 1,
        )
        assertThat(emptiness).isEqualTo(BrowseRules.Emptiness.None)
    }

    @Test
    fun `spoken durations read like a sign on a shut shop`() {
        assertThat(Hours.spokenDuration(25)).isEqualTo("25 minutes")
        assertThat(Hours.spokenDuration(60)).isEqualTo("1 h")
        assertThat(Hours.spokenDuration(80)).isEqualTo("1 h 20 m")
        // Twelve hours is the boundary: later today, or another day entirely.
        assertThat(Hours.spokenDuration(11 * 60)).isEqualTo("11 h")
        assertThat(Hours.spokenDuration(12 * 60)).isEqualTo("tomorrow")
        assertThat(Hours.spokenDuration(23 * 60)).isEqualTo("tomorrow")
    }
}
