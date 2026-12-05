package bd.info.undal.app.customer

import bd.info.undal.app.core.Money
import bd.info.undal.app.customer.browse.VariantPickerState
import bd.info.undal.app.customer.data.MenuItemDto
import bd.info.undal.app.customer.data.VariantDto
import bd.info.undal.app.customer.data.VariantGroupDto
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The size picker, tested where it matters: the number under the Add button.
 *
 * A customer agrees to a total by tapping. If the sheet's arithmetic or its completeness
 * rule is wrong, they find out at the door — so every case below is about the price shown
 * or the tap that is refused.
 */
class VariantPickerTest {

    private val half = VariantDto(id = "half", name = "Half", priceDeltaPoisha = 0, position = 0)
    private val full = VariantDto(id = "full", name = "Full", priceDeltaPoisha = 6_000, position = 1)
    private val family = VariantDto(
        id = "family",
        name = "Family",
        priceDeltaPoisha = 24_000,
        available = false,
        position = 2,
    )

    private val portion = VariantGroupDto(
        id = "portion",
        name = "Portion",
        required = true,
        variants = listOf(half, full, family),
    )

    private fun item(
        base: Long = 12_000,
        groups: List<VariantGroupDto> = listOf(portion),
    ) = MenuItemDto(
        id = "item-1",
        storeId = "store-1",
        name = "Kacchi Biryani",
        pricePoisha = base,
        variantGroups = groups,
    )

    private fun picker(base: Long = 12_000, groups: List<VariantGroupDto> = listOf(portion)) =
        VariantPickerState(item = item(base, groups))

    @Test
    fun `an unanswered required group blocks Add, and names itself`() {
        val state = picker()
        assertThat(state.canAdd).isFalse()
        assertThat(state.blocker).isEqualTo("Choose a portion.")
        assertThat(state.unanswered?.id).isEqualTo("portion")
    }

    @Test
    fun `choosing an option enables Add and prices the dish`() {
        val state = picker().choose("portion", "full")
        assertThat(state.canAdd).isTrue()
        assertThat(state.blocker).isNull()
        assertThat(state.unitPrice).isEqualTo(Money(18_000))
    }

    @Test
    fun `the cheapest option is the base price, with no arithmetic on top`() {
        val state = picker().choose("portion", "half")
        assertThat(state.unitPrice).isEqualTo(Money(12_000))
        // No delta means no equation: "৳120", not "৳120 + ৳0 = ৳120".
        assertThat(state.priceExplanation()).isEqualTo("৳120")
    }

    @Test
    fun `a chosen delta is shown as an equation, because that is what is being agreed`() {
        val state = picker().choose("portion", "full")
        assertThat(state.priceExplanation()).isEqualTo("৳120 + ৳60 = ৳180")
    }

    @Test
    fun `quantity multiplies the configured price, not the base`() {
        val state = picker().choose("portion", "full").withQty(3)
        assertThat(state.total).isEqualTo(Money(54_000))
    }

    @Test
    fun `a sold-out option cannot be chosen, and stays visible`() {
        val state = picker()
        val after = state.choose("portion", "family")
        // Unchanged: the tap did nothing. The option is still listed — a menu that hides it
        // looks like the shop shrank, and a customer asks support instead of ordering.
        assertThat(after.selected).isEmpty()
        assertThat(state.groups.single().variants.map { it.name }).contains("Family")
        assertThat(state.hasSoldOutOption).isTrue()
    }

    @Test
    fun `sold-out options sort last, so the available ones are reachable first`() {
        val ordered = portion.ordered
        assertThat(ordered.map { it.id }).containsExactly("half", "full", "family").inOrder()
    }

    @Test
    fun `nothing is pre-selected, because a hurried tap must not buy the expensive size`() {
        // Pre-selecting Full lets a customer buy ৳180 by tapping through; pre-selecting Half
        // denies the shop the upsell it earns by making the choice deliberate.
        assertThat(picker().selected).isEmpty()
    }

    @Test
    fun `an optional group can be left alone and costs nothing`() {
        val optional = VariantGroupDto(
            id = "drink",
            name = "Drink",
            required = false,
            variants = listOf(VariantDto(id = "borhani", name = "Borhani", priceDeltaPoisha = 3_000)),
        )
        val state = picker(groups = listOf(portion, optional)).choose("portion", "half")
        assertThat(state.canAdd).isTrue()
        assertThat(state.unitPrice).isEqualTo(Money(12_000))
    }

    @Test
    fun `two groups sum their deltas, not the larger one`() {
        val drink = VariantGroupDto(
            id = "drink",
            name = "Drink",
            required = true,
            variants = listOf(VariantDto(id = "borhani", name = "Borhani", priceDeltaPoisha = 3_000)),
        )
        val state = picker(groups = listOf(portion, drink))
            .choose("portion", "full")
            .choose("drink", "borhani")
        assertThat(state.unitPrice).isEqualTo(Money(21_000))
        assertThat(state.canAdd).isTrue()
    }

    @Test
    fun `clearing an optional choice returns the price to the base`() {
        val drink = VariantGroupDto(
            id = "drink",
            name = "Drink",
            required = false,
            variants = listOf(VariantDto(id = "borhani", name = "Borhani", priceDeltaPoisha = 3_000)),
        )
        val state = picker(groups = listOf(portion, drink))
            .choose("portion", "half")
            .choose("drink", "borhani")
        assertThat(state.unitPrice).isEqualTo(Money(15_000))
        assertThat(state.clear("drink").unitPrice).isEqualTo(Money(12_000))
    }

    @Test
    fun `clearing a required choice blocks Add again`() {
        val state = picker().choose("portion", "full").clear("portion")
        assertThat(state.canAdd).isFalse()
        assertThat(state.blocker).isEqualTo("Choose a portion.")
    }

    @Test
    fun `a choice from another group is refused rather than stored`() {
        val state = picker()
        // The id belongs to no group in this item: the sheet cannot produce it, but a
        // refusal is safer than an exception on a screen a customer is holding.
        assertThat(state.choose("portion", "nonexistent").selected).isEmpty()
        assertThat(state.choose("nope", "half").selected).isEmpty()
    }

    @Test
    fun `the cart line carries the chosen option and its name`() {
        val state = picker().choose("portion", "full")
        assertThat(state.cartVariantId).isEqualTo("full")
        assertThat(state.cartVariantName).isEqualTo("Full")
    }

    @Test
    fun `the request carries every choice, in group order`() {
        // R35: the second group is what a receipt and a kitchen ticket have to show. The
        // order matters — the first entry is the headline the cart row is labelled with.
        val drink = VariantGroupDto(
            id = "drink",
            name = "Drink",
            required = false,
            variants = listOf(VariantDto(id = "borhani", name = "Borhani", priceDeltaPoisha = 3_000)),
        )
        val state = picker(groups = listOf(portion, drink))
            .choose("drink", "borhani")
            .choose("portion", "full")

        val sent = state.selections()
        assertThat(sent).hasSize(2)
        // Chosen drink-first, sent portion-first: the group's position decides, not the taps.
        assertThat(sent[0].groupId).isEqualTo("portion")
        assertThat(sent[0].variantId).isEqualTo("full")
        assertThat(sent[1].groupId).isEqualTo("drink")
        assertThat(sent[1].variantId).isEqualTo("borhani")
    }

    @Test
    fun `an unanswered optional group sends nothing rather than an empty choice`() {
        val drink = VariantGroupDto(
            id = "drink",
            name = "Drink",
            required = false,
            variants = listOf(VariantDto(id = "borhani", name = "Borhani", priceDeltaPoisha = 3_000)),
        )
        val state = picker(groups = listOf(portion, drink)).choose("portion", "half")
        assertThat(state.selections().map { it.groupId }).containsExactly("portion")
    }

    @Test
    fun `a dish with no groups sends no selections at all`() {
        assertThat(picker(groups = emptyList()).selections()).isEmpty()
    }

    @Test
    fun `a dish with no groups can always be added`() {
        val plain = picker(groups = emptyList())
        assertThat(plain.canAdd).isTrue()
        assertThat(plain.blocker).isNull()
        assertThat(plain.cartVariantId).isNull()
        assertThat(plain.unitPrice).isEqualTo(Money(12_000))
    }

    @Test
    fun `quantity is clamped to what the server accepts`() {
        assertThat(picker().withQty(0).qty).isEqualTo(1)
        assertThat(picker().withQty(500).qty).isEqualTo(99)
    }

    @Test
    fun `the card shows the cheapest way to buy the dish`() {
        // "From ৳120" on a list page: an item whose base is ৳120 and largest size ৳240 must
        // not advertise ৳240 next to a ৳120 dish.
        val menuItem = item()
        assertThat(menuItem.fromPrice).isEqualTo(Money(12_000))
        assertThat(menuItem.hasVariants).isTrue()
        assertThat(item(groups = emptyList()).hasVariants).isFalse()
    }
}
