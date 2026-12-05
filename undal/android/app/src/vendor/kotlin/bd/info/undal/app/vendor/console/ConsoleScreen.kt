package bd.info.undal.app.vendor.console

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.core.Money
import bd.info.undal.app.core.VendorConsole
import bd.info.undal.app.ui.theme.VendorPalette
import bd.info.undal.app.ui.theme.VendorType
import bd.info.undal.app.vendor.data.LedgerPage
import bd.info.undal.app.vendor.data.MenuStatusDto

/**
 * C1 — the console's header: what the shop is doing, and one button per mode.
 *
 * The header is deliberately the *only* place the mode lives. A board that showed a mode
 * somewhere else would drift from this, and a shop whose board says "open" while its state
 * says "paused" is a shop that keeps accepting orders it will not cook.
 */
@Composable
fun ConsoleHeader(
    state: ConsoleUiState,
    nowMillis: Long,
    onMode: (VendorConsole.Mode) -> Unit,
    modifier: Modifier = Modifier,
) {
    val mode = state.mode
    Surface(
        color = when (mode) {
            VendorConsole.Mode.OPEN -> VendorPalette.ok
            VendorConsole.Mode.BUSY -> VendorPalette.warningInk
            VendorConsole.Mode.PAUSED -> VendorPalette.warningInk
            VendorConsole.Mode.CLOSED -> VendorPalette.neutral
        },
        contentColor = Color.White,
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
            Text(
                VendorConsole.label(mode),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                state.headline(nowMillis),
                style = MaterialTheme.typography.bodySmall,
                color = Color.White.copy(alpha = 0.85f),
            )
            if (!state.openable.allowed) {
                Spacer(Modifier.height(6.dp))
                // Said here, at the top, not only when the button is tapped: a manager should
                // learn the shop cannot open before they try to open it.
                Text(
                    state.openable.reason ?: "",
                    style = MaterialTheme.typography.labelSmall,
                    color = Color.White,
                )
            }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ModeChip("Open", mode == VendorConsole.Mode.OPEN) { onMode(VendorConsole.Mode.OPEN) }
                ModeChip("Rush", mode == VendorConsole.Mode.BUSY) { onMode(VendorConsole.Mode.BUSY) }
                ModeChip("Pause", mode == VendorConsole.Mode.PAUSED) { onMode(VendorConsole.Mode.PAUSED) }
                ModeChip("Close", mode == VendorConsole.Mode.CLOSED) { onMode(VendorConsole.Mode.CLOSED) }
            }
        }
    }
}

@Composable
private fun ModeChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(20.dp),
        color = if (selected) Color.White.copy(alpha = 0.28f) else Color.White.copy(alpha = 0.12f),
        modifier = Modifier.padding(0.dp),
    ) {
        TextButton(onClick = onClick, contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)) {
            Text(
                label,
                color = Color.White,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
            )
        }
    }
}

/**
 * C2 — the menu, with 86 as the primary action.
 *
 * Different from `MenuScreen` on purpose: that one toggles `available` (a menu decision), this
 * one opens a 86 episode (a *today* decision, with a reason and a time). A dish can be
 * available and still un-sellable because it is blacked out, and only this screen can say that.
 */
@Composable
fun ConsoleMenuScreen(
    state: ConsoleUiState,
    on86: (String) -> Unit,
    onBack: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxSize().background(VendorPalette.surface)) {
        SectionBar(
            title = "Menu",
            subtitle = "${state.menu.size - state.soldOut} selling · ${state.soldOut} out",
        )
        if (state.menu.isEmpty()) {
            Column(
                Modifier.fillMaxSize().padding(32.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("Nothing on the menu yet", fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(6.dp))
                Text(
                    "Add dishes in the menu tab first — an 86 needs something to 86.",
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.inkSoft,
                )
            }
            return@Column
        }
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            val out = state.menu.filter { it.soldOut }
            val inStock = state.menu.filter { !it.soldOut }
            if (out.isNotEmpty()) {
                item { SectionHeader("Out · ${out.size}") }
                items(out, key = { it.itemId }) { item -> ConsoleMenuRow(item, state.busyItemId, on86, onBack) }
            }
            if (inStock.isNotEmpty()) {
                item { SectionHeader("Selling · ${inStock.size}") }
                items(inStock, key = { it.itemId }) { item -> ConsoleMenuRow(item, state.busyItemId, on86, onBack) }
            }
        }
    }
}

@Composable
private fun ConsoleMenuRow(
    item: MenuStatusDto,
    busyItemId: String?,
    on86: (String) -> Unit,
    onBack: (String) -> Unit,
) {
    val busy = busyItemId == item.itemId
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = VendorPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    item.name,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = if (item.soldOut) VendorPalette.inkSoft else VendorPalette.ink,
                )
                Spacer(Modifier.height(2.dp))
                if (item.soldOut) {
                    Text(
                        VendorConsole.soldOutLine(item.blackoutReason, null),
                        style = MaterialTheme.typography.labelSmall,
                        color = VendorPalette.danger,
                    )
                } else {
                    Text(
                        MoneyFormat.format(Money(item.pricePoisha)),
                        style = VendorType.price,
                        color = VendorPalette.ink,
                    )
                }
                if (!item.available && !item.soldOut) {
                    Text(
                        "Hidden from the menu — switch it on in Menu",
                        style = MaterialTheme.typography.labelSmall,
                        color = VendorPalette.inkSoft,
                    )
                }
            }
            if (item.soldOut) {
                Button(
                    onClick = { onBack(item.itemId) },
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.ok),
                ) { Text(if (busy) "…" else "Back") }
            } else {
                Button(
                    onClick = { on86(item.itemId) },
                    enabled = !busy && item.available,
                    colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.danger),
                ) { Text(if (busy) "…" else "86") }
            }
        }
    }
}

/**
 * C3 — earnings: the ledger, folded by day, with the total stated as a sentence.
 *
 * The table is not the headline. A manager opens this to answer "how much am I owed", so the
 * answer is the first line and the day-by-day is the evidence underneath it.
 */
@Composable
fun ConsoleEarningsScreen(
    state: ConsoleUiState,
    onOpenItems: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val ledger: LedgerPage? = state.ledger
    Column(modifier = modifier.fillMaxSize().background(VendorPalette.surface)) {
        SectionBar(title = "Earnings", subtitle = "${ledger?.days?.size ?: 0} days")
        if (ledger == null) {
            Column(
                Modifier.fillMaxSize().padding(32.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("No ledger yet", fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(6.dp))
                Text(
                    "The ledger is written when an order is delivered, not when it is placed.",
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.inkSoft,
                )
            }
            return@Column
        }

        Surface(
            color = VendorPalette.surfaceAlt,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth().padding(16.dp),
        ) {
            Column(Modifier.padding(16.dp)) {
                Text(
                    MoneyFormat.format(Money(ledger.total.netPoisha)),
                    style = VendorType.price,
                    fontWeight = FontWeight.Bold,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    VendorConsole.netLine(ledger.total.netPoisha, ledger.days.size.coerceAtLeast(1)),
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.inkSoft,
                )
                Spacer(Modifier.height(10.dp))
                MoneyLine("Sales", ledger.total.salePoisha)
                MoneyLine("Commission", -ledger.total.commissionPoisha)
                MoneyLine("Tax", -ledger.total.taxPoisha)
                if (ledger.total.smallFeeSharePoisha != 0L) {
                    MoneyLine("Small-order share", ledger.total.smallFeeSharePoisha)
                }
            }
        }

        TextButton(onClick = onOpenItems, modifier = Modifier.padding(horizontal = 16.dp)) {
            Text("What sold", color = VendorPalette.role)
        }

        if (state.items.isNotEmpty()) {
            LazyColumn(
                contentPadding = PaddingValues(horizontal = 16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                items(state.items, key = { it.itemName }) { sale ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                        Text(sale.itemName, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                        Text("×${sale.qty}", style = MaterialTheme.typography.labelMedium, color = VendorPalette.inkSoft)
                        Spacer(Modifier.height(0.dp))
                        Text(
                            "  ${MoneyFormat.format(Money(sale.grossPoisha))}",
                            style = VendorType.price,
                            color = VendorPalette.ink,
                        )
                    }
                }
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                items(ledger.days, key = { it.day }) { day ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(day.day, style = MaterialTheme.typography.bodyMedium)
                            Text(
                                "${day.orders} orders · sale ${MoneyFormat.format(Money(day.salePoisha))}",
                                style = MaterialTheme.typography.labelSmall,
                                color = VendorPalette.inkSoft,
                            )
                        }
                        Text(
                            MoneyFormat.format(Money(day.netPoisha)),
                            style = VendorType.price,
                            color = if (day.netPoisha < 0) VendorPalette.danger else VendorPalette.ink,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MoneyLine(label: String, poisha: Long) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.labelMedium, color = VendorPalette.inkSoft)
        Text(
            MoneyFormat.format(Money(poisha)),
            style = MaterialTheme.typography.labelMedium,
            color = if (poisha < 0) VendorPalette.danger else VendorPalette.ink,
        )
    }
}

@Composable
private fun SectionBar(title: String, subtitle: String) {
    Surface(color = VendorPalette.role, contentColor = Color.White) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                Text(
                    subtitle,
                    style = MaterialTheme.typography.labelSmall,
                    color = Color.White.copy(alpha = 0.78f),
                )
            }
        }
    }
}

@Composable
private fun SectionHeader(title: String) {
    Text(
        title,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.Bold,
        color = VendorPalette.inkSoft,
        modifier = Modifier.padding(top = 8.dp, bottom = 2.dp),
    )
}
