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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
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
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.core.QuoteWindow
import bd.info.undal.app.customer.cart.CartState
import bd.info.undal.app.customer.cart.CheckoutState
import bd.info.undal.app.customer.data.AddressDto
import bd.info.undal.app.customer.data.InboxEntryDto
import bd.info.undal.app.customer.orders.HistoryGroups
import bd.info.undal.app.customer.orders.HistoryRules
import bd.info.undal.app.customer.orders.ReviewState
import bd.info.undal.app.customer.orders.TrackState
import bd.info.undal.app.ui.theme.CustomerPalette
import bd.info.undal.app.ui.theme.CustomerType

/**
 * C4, C6, C7, C9, C10, C12 — the money, the receipt and the inbox.
 *
 * The rule that shapes this file: **a number the customer has agreed to is never
 * hidden.** An expired quote still shows its total, a cancelled order still shows what
 * it cost, and a stale cart shows the old figure next to the warning that it changed.
 */
@Composable
fun CartScreen(
    state: CartState,
    onStep: (String, Int) -> Unit,
    onClear: () -> Unit,
    onCheckout: () -> Unit,
    onContinueShopping: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxSize().background(CustomerPalette.surface)) {
        Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Your cart", fontSize = 20.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.weight(1f))
            if (!state.isEmpty) TextButton(onClick = onClear) { Text("Empty") }
        }

        when {
            state.loading -> ProgressLine("Loading your cart…")

            state.isEmpty -> CentredNotice(
                title = "Your cart is empty",
                body = "Add something from a shop near you and it will show up here.",
                action = "Browse shops" to onContinueShopping,
            )

            else -> {
                LazyColumn(
                    Modifier.weight(1f),
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    item {
                        Text(state.cart?.storeName.orEmpty(), fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    }
                    items(state.lines, key = { it.itemId }) { line ->
                        val qty = state.qtyOf(line.itemId)
                        Surface(shape = RoundedCornerShape(12.dp), color = CustomerPalette.surfaceAlt) {
                            Row(
                                Modifier.fillMaxWidth().padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text(line.name, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                                    if (!line.available) {
                                        // C6: an item that ran out is named, not silently
                                        // dropped from a total the customer is looking at.
                                        Text(
                                            "No longer available",
                                            fontSize = 12.sp,
                                            color = CustomerPalette.danger,
                                        )
                                    }
                                    Text(
                                        MoneyFormat.format(line.unitPrice),
                                        style = CustomerType.price,
                                        color = CustomerPalette.accent,
                                    )
                                }
                                QtyStepper(
                                    qty = qty,
                                    onMinus = { onStep(line.itemId, qty - 1) },
                                    onPlus = { onStep(line.itemId, qty + 1) },
                                )
                            }
                        }
                    }
                    state.staleNotice?.let { notice ->
                        item {
                            Surface(shape = RoundedCornerShape(10.dp), color = CustomerPalette.warningBg) {
                                Text(
                                    notice,
                                    fontSize = 13.sp,
                                    color = CustomerPalette.warningInk,
                                    modifier = Modifier.padding(12.dp),
                                )
                            }
                        }
                    }
                    state.error?.let { message ->
                        item { Text(message, fontSize = 13.sp, color = CustomerPalette.danger) }
                    }
                }

                TotalsBlock(
                    subtotal = state.cart?.let { MoneyFormat.format(it.subtotal) } ?: "—",
                    delivery = state.cart?.deliveryFee?.let(MoneyFormat::format) ?: "—",
                    total = state.totalLabel,
                    blocker = state.blocker,
                    action = "Go to checkout",
                    enabled = state.canCheckout,
                    onClick = onCheckout,
                )
            }
        }
    }
}

@Composable
private fun QtyStepper(qty: Int, onMinus: () -> Unit, onPlus: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(onClick = onMinus, contentPadding = PaddingValues(horizontal = 12.dp)) {
            Text("−", fontSize = 16.sp)
        }
        Text(
            "$qty",
            style = CustomerType.price,
            modifier = Modifier.padding(horizontal = 14.dp),
        )
        OutlinedButton(onClick = onPlus, contentPadding = PaddingValues(horizontal = 12.dp)) {
            Text("+", fontSize = 16.sp)
        }
    }
}

/**
 * The money, in the order a customer checks it.
 *
 * The total is always drawn, even when it equals the subtotal, and the blocker sits
 * directly above the button it disables. A disabled button with its reason four
 * centimetres away is a button a customer taps twice.
 */
@Composable
private fun TotalsBlock(
    subtotal: String,
    delivery: String,
    total: String,
    blocker: String?,
    action: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Surface(color = CustomerPalette.surfaceAlt, shadowElevation = 8.dp) {
        Column(Modifier.fillMaxWidth().padding(16.dp)) {
            MoneyRow("Subtotal", subtotal)
            MoneyRow("Delivery", delivery)
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Total", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.weight(1f))
                Text(total, style = CustomerType.total, color = CustomerPalette.accent)
            }
            if (blocker != null) {
                Spacer(Modifier.height(8.dp))
                Text(blocker, fontSize = 13.sp, color = CustomerPalette.warningInk)
            }
            Spacer(Modifier.height(12.dp))
            Button(
                onClick = onClick,
                enabled = enabled,
                modifier = Modifier.fillMaxWidth(),
            ) { Text(action) }
        }
    }
}

@Composable
private fun MoneyRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(label, fontSize = 14.sp, color = CustomerPalette.inkSoft)
        Spacer(Modifier.weight(1f))
        Text(value, fontSize = 14.sp)
    }
}

/** C7 — checkout. Cash is preselected; the quote's expiry is always on screen. */
@Composable
fun CheckoutScreen(
    state: CheckoutState,
    onAddress: (String) -> Unit,
    onMethod: (String) -> Unit,
    onNote: (String) -> Unit,
    onRefreshQuote: () -> Unit,
    onPlace: () -> Unit,
    onPlaced: (String) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxSize().background(CustomerPalette.surface)) {
        Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onBack) { Text("← Cart") }
            Spacer(Modifier.weight(1f))
            Text("Checkout", fontSize = 18.sp, fontWeight = FontWeight.Bold)
        }

        state.placedOrderId?.let { orderId ->
            CentredNotice(
                title = "Order placed",
                body = "Your order is with the kitchen. You can follow it from your orders.",
                action = "Track this order" to { onPlaced(orderId) },
            )
            return@Column
        }

        LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(16.dp)) {
            item {
                Text("Deliver to", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(6.dp))
            }
            if (state.addresses.isEmpty()) {
                item {
                    Text(
                        "Add a delivery address to see your total.",
                        fontSize = 13.sp,
                        color = CustomerPalette.warningInk,
                    )
                }
            }
            items(state.addresses, key = { it.id }) { address ->
                AddressRow(address, chosen = state.chosenAddress?.id == address.id) { onAddress(address.id) }
            }

            item {
                Spacer(Modifier.height(16.dp))
                Text("Pay with", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(6.dp))
            }
            items(state.methods, key = { it.id }) { method ->
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = if (state.paymentMethod == method.id) CustomerPalette.surfaceSunken
                    else CustomerPalette.surfaceAlt,
                    modifier = Modifier.fillMaxWidth().clickable { onMethod(method.id) }
                        .padding(vertical = 6.dp),
                ) {
                    Column(Modifier.padding(12.dp)) {
                        Text(method.label, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                        Text(method.hint, fontSize = 12.sp, color = CustomerPalette.inkSoft)
                    }
                }
            }

            item {
                Spacer(Modifier.height(16.dp))
                OutlinedTextField(
                    value = state.note,
                    onValueChange = onNote,
                    label = { Text("Note for the kitchen (optional)") },
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            item {
                Spacer(Modifier.height(12.dp))
                val quote = state.quote
                if (quote != null) {
                    Surface(shape = RoundedCornerShape(12.dp), color = CustomerPalette.surfaceAlt) {
                        Column(Modifier.fillMaxWidth().padding(12.dp)) {
                            MoneyRow("Subtotal", MoneyFormat.format(quote.subtotal))
                            MoneyRow("Delivery", MoneyFormat.format(quote.deliveryFee))
                            if (quote.discountPoisha > 0) {
                                MoneyRow("Discount", "−${MoneyFormat.format(quote.discount)}")
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(
                                // The promise's own expiry, in the customer's words.
                                QuoteWindow.line(state.quoteSecondsLeft),
                                fontSize = 12.sp,
                                color = if (state.quoteExpired) CustomerPalette.danger
                                else CustomerPalette.inkSoft,
                            )
                        }
                    }
                }
            }

            state.error?.let { message ->
                item {
                    Text(
                        message,
                        fontSize = 13.sp,
                        color = CustomerPalette.danger,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
            }
        }

        Surface(color = CustomerPalette.surfaceAlt, shadowElevation = 8.dp) {
            Column(Modifier.fillMaxWidth().padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Total", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.weight(1f))
                    Text(state.totalLabel, style = CustomerType.total, color = CustomerPalette.accent)
                }
                state.blocker?.let {
                    Spacer(Modifier.height(6.dp))
                    Text(it, fontSize = 13.sp, color = CustomerPalette.warningInk)
                }
                Spacer(Modifier.height(10.dp))
                if (state.quoteExpired) {
                    // An explicit refresh, never a silent re-quote: a customer who saw
                    // ৳480 must not be charged ৳520.
                    Button(onClick = onRefreshQuote, modifier = Modifier.fillMaxWidth()) {
                        Text("Refresh the price")
                    }
                } else {
                    Button(
                        onClick = onPlace,
                        enabled = state.canPlace,
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text("Place order · ${state.totalLabel}") }
                }
            }
        }
    }
}

@Composable
private fun AddressRow(address: AddressDto, chosen: Boolean, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (chosen) CustomerPalette.surfaceSunken else CustomerPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 4.dp),
    ) {
        Column(Modifier.padding(12.dp)) {
            Text(
                address.label.ifBlank { "Address" } + if (address.isDefault) " · default" else "",
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(address.address, fontSize = 12.sp, color = CustomerPalette.inkSoft)
        }
    }
}

/** C8 — live tracking, with the three silences broken in words. */
@Composable
fun TrackScreen(
    state: TrackState,
    onRefresh: () -> Unit,
    onReview: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxSize().background(CustomerPalette.surface)) {
        // A pushed screen with no exit is a trap; the back affordance is part of the
        // screen, not the system's chrome.
        TextButton(onClick = onBack, modifier = Modifier.padding(start = 8.dp, top = 8.dp)) {
            Text("← Orders")
        }
        Column(Modifier.padding(horizontal = 16.dp)) {
            if (state.loading && state.order == null) {
                ProgressLine("Finding your order…")
                return@Column
            }

            Text(state.headline, fontSize = 24.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(6.dp))
            Text(state.detailLine, fontSize = 14.sp, color = CustomerPalette.inkSoft)

            if (state.showMap) {
                Spacer(Modifier.height(12.dp))
                Surface(shape = RoundedCornerShape(16.dp), color = CustomerPalette.surfaceSunken) {
                    Column(Modifier.fillMaxWidth().padding(16.dp)) {
                        Text(
                            // A map placeholder that states the two points it would draw.
                            // Drawing a fake road would be a lie about where the rider is.
                            if (state.riderFix == null) "Waiting for your rider's location"
                            else "Your rider is ${state.detailLine.removeSuffix(" away")} from you",
                            fontSize = 13.sp,
                            color = CustomerPalette.inkSoft,
                        )
                    }
                }
            }

            Spacer(Modifier.height(16.dp))
            Surface(shape = RoundedCornerShape(12.dp), color = CustomerPalette.surfaceAlt) {
                Column(Modifier.fillMaxWidth().padding(12.dp)) {
                    Text(state.order?.storeName.orEmpty(), fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    Text(
                        "${state.order?.itemCount ?: 0} items · ${state.order?.number.orEmpty()}",
                        fontSize = 12.sp,
                        color = CustomerPalette.inkFaint,
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(state.totalLabel, style = CustomerType.price, color = CustomerPalette.accent)
                }
            }

            if (state.canReview) {
                Spacer(Modifier.height(16.dp))
                Button(onClick = onReview) { Text("Rate your order") }
            }
            if (state.error != null) {
                Spacer(Modifier.height(12.dp))
                Text(state.error, fontSize = 13.sp, color = CustomerPalette.danger)
                TextButton(onClick = onRefresh) { Text("Try again") }
            }
        }
    }
}

/** C9 — history, live orders pinned above past ones. */
@Composable
fun HistoryScreen(
    groups: HistoryGroups,
    reviewedOrders: Set<String>,
    onOpen: (String) -> Unit,
    onBrowse: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxSize().background(CustomerPalette.surface)) {
        Text(
            "Your orders",
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(16.dp),
        )

        if (groups.isEmpty) {
            CentredNotice(
                title = "No orders yet",
                body = "When you order, it will appear here so you can track and review it.",
                action = "Browse shops" to onBrowse,
            )
            return@Column
        }

        LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (groups.live.isNotEmpty()) {
                item { SectionHeading("On the way") }
                items(groups.live, key = { it.id }) { order ->
                    OrderCard(order, HistoryRules.trailingLine(order, reviewedOrders.contains(order.id))) {
                        onOpen(order.id)
                    }
                }
            }
            if (groups.past.isNotEmpty()) {
                item { SectionHeading("Past orders") }
                items(groups.past, key = { it.id }) { order ->
                    OrderCard(order, HistoryRules.trailingLine(order, reviewedOrders.contains(order.id))) {
                        onOpen(order.id)
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionHeading(text: String) {
    Text(text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = CustomerPalette.inkSoft)
}

@Composable
private fun OrderCard(live: bd.info.undal.app.customer.data.OrderDto, trailing: String?, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = CustomerPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
    ) {
        Column(Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(live.storeName, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                Text(MoneyFormat.format(live.total), style = CustomerType.price)
            }
            Text(HistoryRules.metaLine(live), fontSize = 12.sp, color = CustomerPalette.inkFaint)
            if (trailing != null) {
                Spacer(Modifier.height(4.dp))
                Text(
                    trailing,
                    fontSize = 12.sp,
                    color = if (trailing == "Rate your order") CustomerPalette.accent else CustomerPalette.inkSoft,
                )
            }
        }
    }
}

/** C10 — the review form, with the star's meaning stated as it is chosen. */
@Composable
fun ReviewScreen(
    storeName: String,
    state: ReviewState,
    onStars: (Int) -> Unit,
    onText: (String) -> Unit,
    onSubmit: () -> Unit,
    onDone: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val existing = state.existing ?: state.submitted
    Column(modifier.fillMaxSize().background(CustomerPalette.surface).padding(16.dp)) {
        if (existing != null) {
            // C10: "already reviewed" is not an error — show what they said.
            Text("You rated $storeName", fontSize = 20.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(8.dp))
            Text("★".repeat(existing.stars) + "☆".repeat(5 - existing.stars), fontSize = 24.sp,
                color = CustomerPalette.accent)
            if (existing.text.isNotBlank()) {
                Spacer(Modifier.height(8.dp))
                Text(existing.text, fontSize = 14.sp, color = CustomerPalette.inkSoft)
            }
            Spacer(Modifier.height(16.dp))
            Button(onClick = onDone) { Text("Done") }
            return@Column
        }

        Text("How was $storeName?", fontSize = 20.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (star in 1..5) {
                Text(
                    text = if (star <= state.stars) "★" else "☆",
                    fontSize = 32.sp,
                    color = CustomerPalette.accent,
                    modifier = Modifier.clickable { onStars(star) },
                )
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(state.starsHint, fontSize = 13.sp, color = CustomerPalette.inkSoft)
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(
            value = state.text,
            onValueChange = onText,
            label = { Text("Anything else? (optional)") },
            modifier = Modifier.fillMaxWidth(),
        )
        state.error?.let {
            Spacer(Modifier.height(8.dp))
            Text(it, fontSize = 13.sp, color = CustomerPalette.danger)
        }
        Spacer(Modifier.height(16.dp))
        Button(onClick = onSubmit, enabled = state.canSubmit, modifier = Modifier.fillMaxWidth()) {
            Text(if (state.submitting) "Sending…" else "Send review")
        }
    }
}

/**
 * C12 — the inbox.
 *
 * The grouping and the words are the server's (`GET /inbox` reads the order status
 * history, because the notification table is an FCM delivery log with no human copy in
 * it). This screen decides only two things: an unread row is marked, and a row with more
 * than one update says so.
 */
@Composable
fun InboxScreen(
    entries: List<InboxEntryDto>,
    error: String?,
    onOpenOrder: (String) -> Unit,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxSize().background(CustomerPalette.surface)) {
        Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Updates", fontSize = 20.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.weight(1f))
            if (error != null) TextButton(onClick = onRefresh) { Text("Retry") }
        }

        if (entries.isEmpty()) {
            CentredNotice(
                // C12: nothing has happened yet, which is good news — no illustration,
                // no "turn on notifications!", no dot that can never clear.
                title = if (error != null) "Updates did not load" else "Nothing new",
                body = error ?: "Order updates and messages from Undal will show up here.",
                action = if (error != null) "Try again" to onRefresh else null,
            )
            return@Column
        }

        LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(entries, key = { it.orderId }) { row ->
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = CustomerPalette.surfaceAlt,
                    modifier = Modifier.fillMaxWidth().clickable { onOpenOrder(row.orderId) },
                ) {
                    Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (row.unread) {
                            // An 8dp burgundy dot: the tab's badge counts rows, and this
                            // is that count's per-row counterpart.
                            Box(
                                Modifier.padding(end = 10.dp)
                                    .size(8.dp)
                                    .background(CustomerPalette.accent, RoundedCornerShape(4.dp)),
                            )
                        }
                        Column(Modifier.weight(1f)) {
                            Text(row.title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            Text(row.body, fontSize = 12.sp, color = CustomerPalette.inkSoft)
                            if (row.count > 1) {
                                Text(
                                    "${row.count} updates for this order",
                                    fontSize = 11.sp,
                                    color = CustomerPalette.inkFaint,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** C11 — the address book. */
@Composable
fun AddressesScreen(
    addresses: List<AddressDto>,
    onMakeDefault: (String) -> Unit,
    onAdd: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxSize().background(CustomerPalette.surface)) {
        Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Your addresses", fontSize = 20.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onAdd) { Text("Add") }
        }
        if (addresses.isEmpty()) {
            CentredNotice(
                title = "No saved addresses",
                body = "Add one and checkout becomes a single tap.",
                action = "Add an address" to onAdd,
            )
            return@Column
        }
        LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(addresses, key = { it.id }) { address ->
                Surface(shape = RoundedCornerShape(12.dp), color = CustomerPalette.surfaceAlt) {
                    Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(
                                address.label.ifBlank { "Address" } +
                                    if (address.isDefault) " · default" else "",
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Text(address.address, fontSize = 12.sp, color = CustomerPalette.inkSoft)
                            Text(address.phone, fontSize = 12.sp, color = CustomerPalette.inkFaint)
                        }
                        if (!address.isDefault) {
                            TextButton(onClick = { onMakeDefault(address.id) }) { Text("Make default") }
                        }
                    }
                }
            }
        }
    }
}
