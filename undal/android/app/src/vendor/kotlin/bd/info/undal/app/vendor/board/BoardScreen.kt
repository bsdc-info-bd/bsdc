package bd.info.undal.app.vendor.board

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.Duration
import bd.info.undal.app.ui.theme.VendorPalette
import bd.info.undal.app.ui.theme.VendorType
import bd.info.undal.app.vendor.data.VendorOrderDto

/**
 * V3 — the orders board.
 *
 * Structure, top to bottom, is the brief's §5.1 and not a redesign:
 *
 *  - **The accept bar sits in the app bar as well as on the row.** A cook holding a
 *    pan looks at the top of the phone, not at row three; the number is repeated there
 *    when exactly one order is waiting and there is room for one sentence.
 *  - **The countdown is ink on warning background, tabular, no animation.** A digit that
 *    fades is a digit that is unreadable at a glance and a row that re-lays-out 120
 *    times a minute.
 *  - **The expired row stays, greyed, with the reason.** It does not vanish.
 */
@Composable
fun BoardScreen(
    state: BoardState,
    storeName: String,
    signedInAs: String,
    onRefresh: () -> Unit,
    onAccept: (String) -> Unit,
    onReady: (String) -> Unit,
    onAcknowledgeUncertain: (String) -> Unit,
    onOpenPrep: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxSize().background(VendorPalette.surface)) {
        BoardHeader(state = state, storeName = storeName, signedInAs = signedInAs, onRefresh = onRefresh)

        when (state) {
            is BoardState.Loading -> SkeletonRows()
            is BoardState.Empty -> EmptyBoard(onRefresh)
            is BoardState.Failed -> FailedBoard(state, onRefresh)
            is BoardState.Loaded -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (state.staleMessage != null) {
                    item { StaleBanner(state.staleMessage) }
                }
                items(state.orders, key = { it.id }) { row ->
                    OrderCard(
                        row = row,
                        onAccept = { onAccept(row.id) },
                        onStart = { onOpenPrep(row.id) },
                        onReady = { onReady(row.id) },
                        onAcknowledgeUncertain = { onAcknowledgeUncertain(row.id) },
                    )
                }
            }
        }
    }
}

/**
 * The app bar.
 *
 * **Who is signed in and which store** are permanent, because two people run most
 * kitchens and the one who is not signed in cannot accept an order. The 50 px test in
 * §6 is that a screenshot cropped to the top 50 px still tells you both, plus the
 * state of the live order — so the countdown bar is here too, under the names.
 */
@Composable
private fun BoardHeader(
    state: BoardState,
    storeName: String,
    signedInAs: String,
    onRefresh: () -> Unit,
) {
    Surface(color = VendorPalette.role, contentColor = Color.White) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(storeName, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                    Text(
                        signedInAs,
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White.copy(alpha = 0.78f),
                    )
                }
                TextButton(onClick = onRefresh) {
                    Text("Refresh", color = Color.White)
                }
            }

            val live = (state as? BoardState.Loaded)?.orders?.firstOrNull { it.needsAccept }
            if (live?.localSeconds != null) {
                Spacer(Modifier.height(8.dp))
                AcceptBar(seconds = live.localSeconds, orderNumber = live.order.orderNumber)
            }
        }
    }
}

/**
 * The accept bar: §5.1's warning pair, tabular numerals, no animation.
 *
 * The urgency threshold is 30 seconds, which is when a cook must stop what they are
 * doing — not 10, which is already too late to read a sentence and decide.
 */
@Composable
fun AcceptBar(seconds: Int, orderNumber: String, modifier: Modifier = Modifier) {
    val urgent = seconds <= URGENT_SECONDS
    val bg = if (urgent) VendorPalette.danger else VendorPalette.warningBg
    val fg = if (urgent) Color.White else VendorPalette.warningInk
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(bg, RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = Duration.mmss(seconds),
            style = VendorType.countdown,
            color = fg,
        )
        Spacer(Modifier.size(10.dp))
        Column(Modifier.weight(1f)) {
            Text(
                text = if (urgent) "The customer is waiting" else "Accept this order",
                color = fg,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = orderNumber,
                color = fg.copy(alpha = 0.82f),
                style = MaterialTheme.typography.labelSmall,
            )
        }
    }
}

const val URGENT_SECONDS = 30

@Composable
private fun OrderCard(
    row: BoardRow,
    onAccept: () -> Unit,
    onStart: () -> Unit,
    onReady: () -> Unit,
    onAcknowledgeUncertain: () -> Unit,
) {
    val order = row.order
    var confirming by remember(row.id) { mutableStateOf(false) }
    if (confirming) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text("Allow another attempt?") },
            text = { Text("The last request may still complete. Check the latest order status before trying again.") },
            confirmButton = { TextButton(onClick = { confirming = false; onAcknowledgeUncertain() }) { Text("Allow retry") } },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text("Keep waiting") } },
        )
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = if (row.expired) VendorPalette.surface else VendorPalette.surfaceAlt,
        tonalElevation = if (row.expired) 0.dp else 1.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(order.orderNumber, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                    Text(
                        order.deliveryAddress.ifBlank { "Address withheld" },
                        style = MaterialTheme.typography.bodySmall,
                        color = VendorPalette.inkSoft,
                        maxLines = 2,
                    )
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(bd.info.undal.app.core.MoneyFormat.format(order.total), style = VendorType.money, color = VendorPalette.ink)
                    Text(
                        if (order.paymentMethod == "cod") "Cash on delivery" else "Paid online",
                        style = MaterialTheme.typography.labelSmall,
                        color = VendorPalette.inkSoft,
                    )
                }
            }

            Spacer(Modifier.height(10.dp))

            if (row.needsAccept && row.localSeconds != null) {
                AcceptBar(seconds = row.localSeconds, orderNumber = order.orderNumber)
            }

            when {
                row.expired -> Text(
                    "The accept window appears closed. Refresh for the latest order status.",
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.danger,
                )
                row.needsStart -> Text(
                    "Confirmed · promise to make it in about ${order.prepMinutes ?: 20} min",
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.inkSoft,
                )
                row.waitingOnRider -> Text(
                    riderLine(order),
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.ok,
                )
                order.status == "preparing" && order.prepMinutes != null -> Text(
                    "Cooking · ${order.prepMinutes} min promised",
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.inkSoft,
                )
            }

            Spacer(Modifier.height(12.dp))

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                when {
                    row.needsAccept -> Button(
                        onClick = onAccept,
                        enabled = !row.busy && !row.uncertain,
                        colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(if (row.busy) "Accepting…" else "Accept order")
                    }
                    row.needsStart -> Button(
                        onClick = onStart,
                        enabled = !row.busy && !row.uncertain,
                        colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("Start cooking")
                    }
                    row.needsReady -> Button(
                        onClick = onReady,
                        enabled = !row.busy && !row.uncertain,
                        colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.ok),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(if (row.busy) "Marking…" else "Food is ready")
                    }

                }
            }

            if (row.uncertain) {
                TextButton(onClick = { confirming = true }) { Text("I checked the order") }
            }
            if (row.note != null) {
                Spacer(Modifier.height(8.dp))
                Text(row.note, style = MaterialTheme.typography.bodySmall, color = VendorPalette.inkSoft)
            }
        }
    }
}

/** What the rider is doing, in one line a cook can read to a customer on the phone. */
private fun riderLine(order: VendorOrderDto): String = when (order.status) {
    "ready" -> "Ready for pickup · looking for a rider"
    "rider_assigned" -> "A rider is on the way"
    "picked_up" -> "Collected and leaving"
    "on_the_way" -> "On the way to the customer"
    "delivered" -> "Delivered"
    else -> order.status.replace('_', ' ')
}

/** Skeletons, not a spinner: the page keeps its shape while it fills. */
@Composable
private fun SkeletonRows() {
    Column(
        Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        repeat(3) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(150.dp)
                    .background(VendorPalette.neutral.copy(alpha = 0.45f), RoundedCornerShape(14.dp)),
            )
        }
        CircularProgressIndicator(
            modifier = Modifier.size(20.dp).padding(top = 0.dp),
            color = VendorPalette.role,
            strokeWidth = 2.dp,
        )
    }
}

@Composable
private fun EmptyBoard(onRefresh: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("No orders right now", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        // Bilingual, and it names the thing a vendor suspects when the screen is quiet.
        Text(
            "এখন কোনো অর্ডার দেখা যাচ্ছে না। নতুন অর্ডারের জন্য আবার চেক করুন।",
            style = MaterialTheme.typography.bodyMedium,
            color = VendorPalette.inkSoft,
        )
        Spacer(Modifier.height(16.dp))
        Button(onClick = onRefresh, colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role)) {
            Text("Check again")
        }
    }
}

@Composable
private fun FailedBoard(state: BoardState.Failed, onRefresh: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("The board did not load", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(state.message, style = MaterialTheme.typography.bodyMedium, color = VendorPalette.inkSoft)
        if (state.retryable) {
            Spacer(Modifier.height(16.dp))
            Button(onClick = onRefresh, colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role)) {
                Text("Try again")
            }
        }
    }
}

/** A stale board keeps its orders and says so — §6's "partial" state. */
@Composable
private fun StaleBanner(message: String) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(VendorPalette.warningBg, RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(message, color = VendorPalette.warningInk, style = MaterialTheme.typography.bodySmall)
    }
}
