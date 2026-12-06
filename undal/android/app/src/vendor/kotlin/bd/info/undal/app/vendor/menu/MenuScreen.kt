package bd.info.undal.app.vendor.menu

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.ui.theme.VendorPalette
import bd.info.undal.app.ui.theme.VendorType
import bd.info.undal.app.vendor.data.MenuItemDto

/**
 * V2 — the menu, with the sold-out switch first.
 *
 * The ordering is a service decision, not a preference: a cook opens this screen to
 * switch a dish *off*, so sold-out items are at the top where the thumb already is.
 * Every row's switch is the whole interaction — no drill-in, no confirmation dialog,
 * because the revert is the undo (see `MenuViewModel`).
 */
@Composable
fun MenuScreen(
    state: MenuState,
    onToggle: (String, Boolean) -> Unit,
    onRefresh: () -> Unit,
    onDismissMessage: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxSize().background(VendorPalette.surface)) {
        Surface(color = VendorPalette.role, contentColor = Color.White) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Menu", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                    Text(
                        "${state.availableCount} available · ${state.soldOutCount} sold out",
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White.copy(alpha = 0.78f),
                    )
                }
                TextButton(onClick = onRefresh) { Text("Refresh", color = Color.White) }
            }
        }

        if (state.message != null) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(16.dp)
                    .background(VendorPalette.warningBg, RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    state.message,
                    color = VendorPalette.warningInk,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onDismissMessage) { Text("OK", color = VendorPalette.warningInk) }
            }
        }

        when {
            state.loading && state.items.isEmpty() -> MenuSkeleton()
            state.isEmpty -> EmptyMenu(onRefresh)
            else -> LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                if (state.soldOut.isNotEmpty()) {
                    item { SectionHeader("Sold out", state.soldOut.size) }
                    items(state.soldOut, key = { it.id }) { item ->
                        MenuRow(item, item.id in state.pending, onToggle)
                    }
                }
                if (state.available.isNotEmpty()) {
                    item { SectionHeader("Available", state.available.size) }
                    items(state.available, key = { it.id }) { item ->
                        MenuRow(item, item.id in state.pending, onToggle)
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionHeader(title: String, count: Int) {
    Text(
        "$title · $count",
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.Bold,
        color = VendorPalette.inkSoft,
        modifier = Modifier.padding(top = 8.dp, bottom = 2.dp),
    )
}

@Composable
private fun MenuRow(item: MenuItemDto, pending: Boolean, onToggle: (String, Boolean) -> Unit) {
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
                    color = if (item.available) VendorPalette.ink else VendorPalette.inkSoft,
                )
                Spacer(Modifier.height(2.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(bd.info.undal.app.core.MoneyFormat.format(item.price), style = VendorType.price, color = VendorPalette.ink)
                    if (!item.available) {
                        Text(
                            "  ·  sold out",
                            style = MaterialTheme.typography.labelSmall,
                            color = VendorPalette.danger,
                        )
                    }
                }
            }
            Switch(
                checked = item.available,
                onCheckedChange = { next -> onToggle(item.id, next) },
                // Disabled but still drawn while the request is in flight, so the cook
                // sees the tap landed and cannot double-toggle into a reversal.
                enabled = !pending,
                colors = SwitchDefaults.colors(
                    checkedThumbColor = Color.White,
                    checkedTrackColor = VendorPalette.ok,
                    uncheckedTrackColor = VendorPalette.neutral,
                ),
            )
        }
    }
}

@Composable
private fun EmptyMenu(onRefresh: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("Your menu is empty", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(
            "মেনুতে এখনো কোনো আইটেম নেই। প্রথম আইটেম যোগ করে শুরু করুন।",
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
private fun MenuSkeleton() {
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        repeat(6) {
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = VendorPalette.neutral.copy(alpha = 0.35f),
                modifier = Modifier.fillMaxWidth().height(62.dp),
            ) {}
        }
    }
}
