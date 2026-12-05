package bd.info.undal.app.customer.browse

import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.customer.data.CartSelectionRequest
import bd.info.undal.app.customer.data.MenuItemDto
import bd.info.undal.app.customer.data.VariantDto
import bd.info.undal.app.customer.data.VariantGroupDto

/**
 * The size picker: the state a customer is in between tapping a dish and adding it.
 *
 * A dish with a portion is not one decision, it is two — which size, and how many — so the
 * sheet must be able to answer "what am I about to pay" before the tap that pays. This type
 * holds that, and it is deliberately pure Kotlin in the customer flavour rather than a
 * `@Composable` closure: the arithmetic of a selection (base + delta, sold-out options
 * excluded, a required group unanswered) is what gets wrong, and it can be tested here with
 * no Compose, no emulator and no device.
 *
 * ### The rules it encodes
 *
 *  1. **A sold-out option cannot be chosen.** It is shown, struck through, with the reason:
 *     a menu that silently hides the family size looks like the shop shrank the menu.
 *  2. **A required group must be answered before Add enables.** Naming the group is what
 *     makes the refusal actionable — "Choose a portion" rather than "incomplete".
 *  3. **An optional group can be left alone**, and leaving it alone means the base price.
 *  4. **Changing a choice updates the total immediately**, because the number under the
 *     button is the thing the customer is agreeing to.
 *  5. **The default is no choice, not the first option.** Pre-selecting "Full" would let a
 *     hurried customer buy the expensive size by tapping through, and pre-selecting "Half"
 *     would deny the shop the upsell it earns by making the choice deliberate.
 */
data class VariantPickerState(
    val item: MenuItemDto,
    /** Group id → chosen option id. Absent means "not answered yet". */
    val selected: Map<String, String> = emptyMap(),
    val qty: Int = 1,
) {
    val groups: List<VariantGroupDto>
        get() = item.variantGroups.sortedBy { it.position }

    /** The chosen option for one group, or null. */
    fun choice(groupId: String): VariantDto? {
        val chosen = selected[groupId] ?: return null
        return item.variantGroups.firstOrNull { it.id == groupId }?.variants?.firstOrNull { it.id == chosen }
    }

    /**
     * The unit price of the dish *as configured*: base plus every chosen delta.
     *
     * Summed, not maxed: a dish can legitimately have two groups (a portion and a drink),
     * and both deltas apply. A `maxOf` would silently drop one.
     */
    val unitPrice: Money
        get() = Money(
            item.pricePoisha + selected.entries.sumOf { (groupId, variantId) ->
                choice(groupId)?.takeIf { it.id == variantId }?.priceDeltaPoisha ?: 0
            },
        )

    val total: Money get() = Money(unitPrice.poisha * qty)

    /** The first required group with no answer — the reason Add is disabled, if any. */
    val unanswered: VariantGroupDto?
        get() = groups.firstOrNull { it.required && selected[it.id] == null }

    /**
     * The sentence under a disabled *Add* button, naming the group.
     *
     * Null when the sheet is complete, so the caller can test `canAdd` and render nothing.
     */
    val blocker: String?
        get() = unanswered?.let { "Choose a ${it.name.lowercase()}." }

    val canAdd: Boolean get() = unanswered == null && qty in 1..99

    /** Whether at least one option of the item is sold out, for a calmer banner. */
    val hasSoldOutOption: Boolean
        get() = item.variantGroups.any { group -> group.variants.any { !it.available } }

    /**
     * Select an option.
     *
     * Refuses a sold-out option and a variant that is not in the named group: the sheet
     * builds both from `groups`, so either would be a programming error rather than a
     * customer one — but a refusal that returns the state unchanged is safer than an
     * exception on a screen a customer is holding.
     */
    fun choose(groupId: String, variantId: String): VariantPickerState {
        val group = item.variantGroups.firstOrNull { it.id == groupId } ?: return this
        val variant = group.variants.firstOrNull { it.id == variantId } ?: return this
        if (!variant.available) return this
        return copy(selected = selected + (groupId to variantId))
    }

    /** Undo a choice, which is what an optional group's "none" tap means. */
    fun clear(groupId: String): VariantPickerState = copy(selected = selected - groupId)

    fun withQty(qty: Int): VariantPickerState = copy(qty = qty.coerceIn(1, 99))

    /**
     * The whole choice, as the request carries it (R35).
     *
     * R34 could send one option because 0177 modelled one. 0178 models the line's full
     * selection, and this is the list it wants: ordered by group position, so the first
     * entry is the headline the cart row shows. Empty for a dish with no groups.
     */
    fun selections(): List<CartSelectionRequest> =
        groups.mapNotNull { group ->
            val chosen = selected[group.id] ?: return@mapNotNull null
            CartSelectionRequest(groupId = group.id, variantId = chosen)
        }

    /**
     * The headline option id: the first chosen option, by group position.
     *
     * Sent alongside `selections()` for two reasons: the request type still carries it, and
     * the cart row's label comes from it — so the row the customer sees labelled "Full" is
     * the one the server attributes to the Full portion.
     */
    val cartVariantId: String?
        get() = groups.firstNotNullOfOrNull { group -> selected[group.id] }

    /**
     * The size label for the cart row: the first chosen option's name, or null.
     *
     * When a dish has more than one group the label names the first choice only — that is
     * what a row title can hold — and the cart row lists the rest under it, from the
     * server's `selections`. The label is a headline, not the record.
     */
    val cartVariantName: String?
        get() = groups.firstNotNullOfOrNull { group -> choice(group.id)?.name }

    /**
     * The price line the sheet shows: `৳120` or `৳120 + ৳60 = ৳180`.
     *
     * Written as a function of the state rather than assembled in the composable so it can
     * be asserted — the arithmetic a customer reads before paying is the last place a
     * formatting bug should be discovered.
     */
    fun priceExplanation(): String {
        val deltas = groups.mapNotNull { choice(it.id)?.priceDeltaPoisha }.filter { it > 0 }
        return when {
            deltas.isEmpty() -> MoneyFormat.format(unitPrice)
            else -> buildString {
                append(MoneyFormat.format(Money(item.pricePoisha)))
                deltas.forEach { append(" + ").append(MoneyFormat.format(Money(it))) }
                append(" = ").append(MoneyFormat.format(unitPrice))
            }
        }
    }
}
