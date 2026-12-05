package bd.info.undal.app.vendor.menu

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import bd.info.undal.app.ui.theme.VendorPalette

/**
 * V12 — the voucher console, R44e (`0197`).
 *
 * The screen answers three questions a shop actually asks, in the order it asks them:
 *
 *  1. **Which codes are running**, as the poster would have written them — `EID25 · 25% off`.
 *     A code is read aloud and typed back, so it is the headline rather than a subtitle.
 *  2. **How much of each is left**, as a bar and a number. A limit nobody can see is a limit
 *     that gets discovered by a customer at the counter.
 *  3. **What it has cost so far**, in uses and in customers. Both, because a voucher used five
 *     times by one person and one used five times by five people are different campaigns.
 *
 * The rename field is the only editor on the screen, and it says why: a percentage or a cap
 * changed after a poster went up is a promise broken, so those live on the admin panel where
 * the change is audited. Renaming a code cannot change what anybody is charged.
 */
@Composable
fun VoucherConsoleScreen(
    state: VoucherConsoleState,
    onRename: (String, String) -> Unit,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth().background(VendorPalette.surface)) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) {
            Text("Vouchers", style = MaterialTheme.typography.headlineSmall, color = VendorPalette.ink)
            Spacer(Modifier.height(4.dp))
            Text(state.summary, style = MaterialTheme.typography.bodyMedium, color = VendorPalette.inkSoft)
            Spacer(Modifier.height(2.dp))
            Text(state.givenAwayLine, style = MaterialTheme.typography.bodySmall, color = VendorPalette.inkSoft)

            state.message?.let { message ->
                Spacer(Modifier.height(10.dp))
                Surface(shape = RoundedCornerShape(10.dp), color = VendorPalette.warningBg) {
                    Text(
                        message,
                        modifier = Modifier.padding(12.dp),
                        style = MaterialTheme.typography.bodySmall,
                        color = VendorPalette.warningInk,
                    )
                }
            }

            state.listError?.let { error ->
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(error, style = MaterialTheme.typography.bodySmall, color = VendorPalette.danger)
                    Spacer(Modifier.width(8.dp))
                    TextButton(onClick = onRefresh) { Text("Retry", color = VendorPalette.role) }
                }
            }
        }

        if (state.rows.isEmpty() && !state.busy) {
            Text(
                "No vouchers yet. A promotion is created on the admin panel; its code and its numbers appear here.",
                modifier = Modifier.padding(horizontal = 20.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = VendorPalette.inkSoft,
            )
        }

        LazyColumn(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            items(state.rows, key = { it.promo.id }) { row ->
                VoucherCard(row, onRename = onRename)
            }
        }
    }
}

@Composable
private fun VoucherCard(row: VoucherConsoleState.Row, onRename: (String, String) -> Unit) {
    var editing by remember { mutableStateOf(false) }
    var draft by remember(row.promo.code) { mutableStateOf(row.promo.code) }
    val performance = row.performance

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = VendorPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
    ) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        row.headline,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = VendorPalette.ink,
                    )
                    Text(
                        row.stateLabel,
                        style = MaterialTheme.typography.bodySmall,
                        color = when {
                            !row.promo.active -> VendorPalette.inkSoft
                            performance?.runningOut != null -> VendorPalette.warningInk
                            else -> VendorPalette.ok
                        },
                    )
                }
                TextButton(onClick = { editing = !editing }) {
                    Text(if (editing) "Cancel" else "Rename", color = VendorPalette.role)
                }
            }

            if (editing) {
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = draft,
                        onValueChange = { draft = it.take(24) },
                        modifier = Modifier.weight(1f),
                        singleLine = true,
                        label = { Text("Code") },
                        keyboardOptions = KeyboardOptions(
                            capitalization = KeyboardCapitalization.Characters,
                        ),
                    )
                    Spacer(Modifier.width(8.dp))
                    TextButton(onClick = {
                        onRename(row.promo.id, draft)
                        editing = false
                    }) {
                        Text("Save", color = VendorPalette.ok)
                    }
                }
            }

            val percent = performance?.usedPercent
            if (percent != null) {
                Spacer(Modifier.height(12.dp))
                LinearProgressIndicator(
                    progress = { percent / 100f },
                    modifier = Modifier.fillMaxWidth().height(6.dp),
                    color = if (percent >= 90) VendorPalette.warningInk else VendorPalette.role,
                    trackColor = VendorPalette.neutral,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    "${performance.spent} of ${performance.totalLimit} used",
                    style = MaterialTheme.typography.labelMedium,
                    color = VendorPalette.inkSoft,
                )
            }

            Spacer(Modifier.height(6.dp))
            Text(row.detail, style = MaterialTheme.typography.bodySmall, color = VendorPalette.inkSoft)

            // The window, in the shop's own terms: "until 4 Dec" is what a manager needs to know
            // before ordering another banner.
            if (row.promo.endsAt.isNotBlank()) {
                Text(
                    if (row.promo.active) "Runs until ${row.promo.endsAt.take(10)}" else "Paused",
                    style = MaterialTheme.typography.labelSmall,
                    color = VendorPalette.inkSoft,
                )
            }
        }
    }
}
