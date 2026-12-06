package bd.info.undal.app.customer

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import bd.info.undal.app.core.AddressRules
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.customer.browse.BrowseRules
import bd.info.undal.app.customer.data.CartDto
import bd.info.undal.app.customer.data.CategoryDto
import bd.info.undal.app.customer.data.MenuItemDto
import bd.info.undal.app.customer.data.StoreCardDto
import bd.info.undal.app.customer.data.StorePageDto
import bd.info.undal.app.ui.theme.CustomerPalette
import bd.info.undal.app.ui.theme.CustomerType

/**
 * C1, C2 and C3 — browse, search and the store page.
 *
 * Every string on this screen exists because a customer otherwise cannot act: the rank
 * chip explains why a shop is first, the opening line turns a shut shop into a time, and
 * the two empty states offer the two different fixes the doc names.
 */
@Composable
fun BrowseScreen(
    categories: List<CategoryDto>,
    stores: List<StoreCardDto>,
    totalVendorsNearby: Int,
    query: String,
    selectedCategoryId: String?,
    loading: Boolean,
    error: String?,
    cart: CartDto?,
    onQuery: (String) -> Unit,
    onCategory: (String?) -> Unit,
    onOpenStore: (String) -> Unit,
    onOpenCart: () -> Unit,
    onRetry: () -> Unit,
    onWidenSearch: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val ordered = BrowseRules.displayOrder(stores) { it.isOpenNow }
    val emptiness = BrowseRules.emptiness(ordered, query, totalVendorsNearby)

    Column(modifier.fillMaxSize().background(CustomerPalette.surface)) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = onQuery,
                placeholder = { Text("Search shops or dishes") },
                singleLine = true,
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(12.dp))
            CartChip(cart, onOpenCart)
        }

        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                CategoryChip("All", selectedCategoryId == null) { onCategory(null) }
            }
            items(categories, key = { it.id }) { category ->
                CategoryChip(
                    label = category.label(bengali = false),
                    selected = selectedCategoryId == category.id,
                ) { onCategory(category.id) }
            }
        }

        Spacer(Modifier.height(8.dp))

        when {
            loading && ordered.isEmpty() -> Box(Modifier.fillMaxSize(), Alignment.Center) {
                CircularProgressIndicator()
            }

            error != null && ordered.isEmpty() -> CentredNotice(
                title = "We could not load the shops",
                body = error,
                action = "Try again" to onRetry,
            )

            emptiness is BrowseRules.Emptiness.NoVendorsNearby -> CentredNotice(
                // C3's own copy, and the one action that can actually help.
                title = "No vendors in your area",
                body = "Undal is not delivering to this address yet. Try a wider area, or check back soon.",
                action = "Widen the search" to onWidenSearch,
            )

            emptiness is BrowseRules.Emptiness.NoMatches -> CentredNotice(
                title = "Nothing matched “${(emptiness as BrowseRules.Emptiness.NoMatches).query}”",
                body = "No shop near you sells that right now.",
                action = "Clear the search" to { onQuery(""); onCategory(null) },
            )

            else -> LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                items(ordered, key = { it.id }) { store ->
                    StoreCard(store, onClick = { onOpenStore(store.id) })
                }
            }
        }
    }
}

@Composable
private fun CategoryChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(50),
        color = if (selected) CustomerPalette.ink else CustomerPalette.surfaceAlt,
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            color = if (selected) CustomerPalette.surfaceAlt else CustomerPalette.ink,
            fontSize = 14.sp,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
        )
    }
}

@Composable
private fun CartChip(cart: CartDto?, onClick: () -> Unit) {
    val count = cart?.itemCount ?: 0
    Surface(
        shape = RoundedCornerShape(50),
        color = CustomerPalette.ink,
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            text = if (count == 0) "Cart" else "Cart · $count",
            color = CustomerPalette.surfaceAlt,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
        )
    }
}

/**
 * One shop.
 *
 * A closed shop is dimmed rather than hidden, and its line names a time — `07` §4.1 C1.
 */
@Composable
private fun StoreCard(store: StoreCardDto, onClick: () -> Unit) {
    val closed = !store.isOpenNow
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = CustomerPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth().clickable(enabled = !closed, onClick = onClick),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = store.name,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (closed) CustomerPalette.inkFaint else CustomerPalette.ink,
                    modifier = Modifier.weight(1f),
                )
                if (closed) {
                    Text(
                        text = BrowseRules.closedLine(store) ?: "Closed now",
                        color = CustomerPalette.warningInk,
                        fontSize = 13.sp,
                    )
                }
            }
            Spacer(Modifier.height(4.dp))
            Text(
                text = store.meta,
                color = if (closed) CustomerPalette.inkFaint else CustomerPalette.inkSoft,
                fontSize = 13.sp,
            )
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                BrowseRules.rankChip(store)?.let { chip ->
                    Surface(shape = RoundedCornerShape(6.dp), color = CustomerPalette.surfaceSunken) {
                        Text(chip, fontSize = 12.sp, color = CustomerPalette.inkSoft,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
                    }
                }
                if (store.deliveryFeePoisha > 0) {
                    Text(
                        text = "Delivery ${MoneyFormat.format(store.deliveryFee)}",
                        fontSize = 12.sp,
                        color = CustomerPalette.inkSoft,
                    )
                }
            }
        }
    }
}

/** C4 — the store page: cover, promise, sections and the add buttons. */
@Composable
fun StoreScreen(
    page: StorePageDto?,
    loading: Boolean,
    error: String?,
    onAdd: (MenuItemDto) -> Unit,
    /** R35: the picker's quantity for a line, keyed on the item and its chosen option. */
    cartQtyOf: (String, String?) -> Int,
    onOpenCart: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxSize().background(CustomerPalette.surface)) {
        Row(
            Modifier.fillMaxWidth().padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = onBack) { Text("← Back") }
            Spacer(Modifier.weight(1f))
            CartChip(null, onOpenCart)
        }

        when {
            loading && page == null -> Box(Modifier.fillMaxSize(), Alignment.Center) {
                CircularProgressIndicator()
            }

            page == null -> CentredNotice(
                title = "This shop did not load",
                body = error ?: "Try again in a moment.",
                action = "Back to shops" to onBack,
            )

            else -> LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
                item {
                    Column(Modifier.padding(horizontal = 16.dp)) {
                        Text(page.store.name, fontSize = 22.sp, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = buildString {
                                if (page.store.ratingCount > 0) {
                                    append("%.1f★ (%d) · ".format(page.store.rating, page.store.ratingCount))
                                }
                                append("${page.store.prepMinutes} min · ")
                                append("%.1f km".format(page.store.distanceKm))
                            },
                            color = CustomerPalette.inkSoft,
                            fontSize = 13.sp,
                        )
                        if (!page.store.isOpenNow) {
                            Spacer(Modifier.height(8.dp))
                            Surface(shape = RoundedCornerShape(8.dp), color = CustomerPalette.warningBg) {
                                Text(
                                    text = BrowseRules.closedLine(
                                        page.store.isOpenNow,
                                        page.store.opensInMinutes,
                                    ) ?: "Closed now",
                                    color = CustomerPalette.warningInk,
                                    fontSize = 13.sp,
                                    modifier = Modifier.padding(10.dp),
                                )
                            }
                        }
                        Spacer(Modifier.height(12.dp))
                    }
                }

                for (section in page.sections) {
                    item(key = "h-${section.category?.id ?: section.items.size}") {
                        Text(
                            text = section.category?.label(bengali = false) ?: "Menu",
                            fontSize = 16.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                        )
                    }
                    items(section.items, key = { it.id }) { item ->
                        Row(
                            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(item.name, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                                if (item.description.isNotBlank()) {
                                    Text(
                                        item.description,
                                        fontSize = 12.sp,
                                        color = CustomerPalette.inkSoft,
                                    )
                                }
                                Text(
                                    // Money is burgundy and tabular: it is the one number
                                    // a customer compares across two apps. "From ৳120" when
                                    // the dish has sizes, so the card never advertises the
                                    // largest one next to a cheaper dish.
                                    text = if (item.hasVariants) {
                                        "From " + MoneyFormat.format(item.fromPrice)
                                    } else {
                                        MoneyFormat.format(item.price)
                                    },
                                    style = CustomerType.price,
                                    color = CustomerPalette.accent,
                                )
                            }
                            AddControl(
                                // A dish with options has no single quantity: the count is
                                // per chosen option, and the button opens the sheet instead
                                // of adding a line the customer never configured.
                                qty = if (item.hasVariants) 0 else cartQtyOf(item.id, null),
                                enabled = item.available,
                                onAdd = { onAdd(item) },
                            )
                        }
                    }
                }

                if (page.unavailableCount > 0) {
                    item {
                        Text(
                            // C5: an unavailable dish is shown, greyed, with a reason —
                            // never removed, or a customer thinks the shop stopped
                            // selling their order from last week.
                            text = "${page.unavailableCount} dishes are unavailable right now.",
                            fontSize = 12.sp,
                            color = CustomerPalette.inkFaint,
                            modifier = Modifier.padding(16.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun AddControl(qty: Int, enabled: Boolean, onAdd: () -> Unit) {
    when {
        !enabled -> Text("Unavailable", fontSize = 12.sp, color = CustomerPalette.inkFaint)
        qty > 0 -> Surface(
            shape = RoundedCornerShape(8.dp),
            color = CustomerPalette.ink,
        ) {
            Text(
                text = "$qty in cart",
                color = CustomerPalette.surfaceAlt,
                fontSize = 12.sp,
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            )
        }
        else -> Button(onClick = onAdd) { Text("Add") }
    }
}

/**
 * A centred notice with one action.
 *
 * Used for every empty and error state on this screen, because the only honest way to
 * tell a customer "nothing here" is to say what would change that.
 */
@Composable
fun CentredNotice(title: String, body: String, action: Pair<String, () -> Unit>?) {
    Box(Modifier.fillMaxSize(), Alignment.Center) {
        Column(
            Modifier.padding(32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(title, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(8.dp))
            Text(body, fontSize = 14.sp, color = CustomerPalette.inkSoft)
            if (action != null) {
                Spacer(Modifier.height(16.dp))
                Button(onClick = action.second) { Text(action.first) }
            }
        }
    }
}

/** The address form's field, used by C11 and reachable from checkout. */
@Composable
fun AddressField(value: String, onValueChange: (String) -> Unit, problem: String?) {
    Column(Modifier.fillMaxWidth()) {
        OutlinedTextField(
            value = value,
            onValueChange = onValueChange,
            singleLine = false,
            modifier = Modifier.fillMaxWidth(),
        )
        if (problem != null) {
            Text(problem, fontSize = 12.sp, color = CustomerPalette.danger, modifier = Modifier.padding(top = 4.dp))
        }
    }
}

/** Shared: the phone field, with its rule stated before it is broken. */
@Composable
fun PhoneField(value: String, onValueChange: (String) -> Unit) {
    val problem = if (value.isBlank()) null else AddressRules.phoneProblem(value)
    AddressField(value, onValueChange, problem)
}

@Composable
fun ProgressLine(text: String) {
    Row(Modifier.fillMaxWidth().padding(24.dp), verticalAlignment = Alignment.CenterVertically) {
        CircularProgressIndicator(Modifier.size(18.dp))
        Spacer(Modifier.width(12.dp))
        Text(text, fontSize = 14.sp, color = CustomerPalette.inkSoft)
    }
}
