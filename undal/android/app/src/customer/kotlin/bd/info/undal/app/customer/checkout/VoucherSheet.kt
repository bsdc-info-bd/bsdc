package bd.info.undal.app.customer.checkout

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.Voucher
import bd.info.undal.app.ui.theme.CustomerPalette

/**
 * The voucher sheet — R44e, `0197`.
 *
 * The block order is the argument the sheet makes:
 *
 *  1. **The field, first.** A customer who came here holding a code from a poster wants one
 *     thing, and making them scroll past a list of offers to find it is the mistake most
 *     checkout screens make. The field is also the only path that works when the list failed
 *     to load.
 *  2. **One sentence about what is held.** "Held for 1 hour" is the promise the reservation
 *     makes, and a customer who does not know that is a customer who thinks they must order
 *     now.
 *  3. **The list**, usable ones above spent ones. A spent voucher is shown struck through,
 *     never hidden: a customer who used their welcome offer last week and now sees nothing
 *     concludes the shop stopped running offers.
 *  4. **The applied row's remove action**, as a sentence — "Remove EID25" — because an `×` on
 *     a 48dp target that silently drops money is a mis-tap waiting to happen.
 *
 * Nothing here formats money. Every number comes from `:core`'s [Voucher], which came from
 * the server, which came from `promo_discount`.
 */
@Composable
fun VoucherSheet(
    state: VoucherUiState,
    onCodeChange: (String) -> Unit,
    onApply: () -> Unit,
    onPick: (Voucher) -> Unit,
    onRemove: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(CustomerPalette.surface)
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
    ) {
        Text("Voucher", style = MaterialTheme.typography.titleLarge, color = CustomerPalette.ink)
        Spacer(Modifier.height(4.dp))
        Text(
            state.headline,
            style = MaterialTheme.typography.bodyMedium,
            color = CustomerPalette.inkSoft,
        )
        Spacer(Modifier.height(16.dp))

        if (state.applied.applied) {
            AppliedRow(state, onRemove)
            Spacer(Modifier.height(16.dp))
        } else {
            CodeField(state, onCodeChange, onApply)
            state.problemLine?.let { problem ->
                Spacer(Modifier.height(6.dp))
                // In place, under the field: a banner over a sheet the customer is still typing
                // into is a banner they dismiss without reading.
                Text(problem, style = MaterialTheme.typography.bodySmall, color = CustomerPalette.danger)
            }
            Spacer(Modifier.height(20.dp))
        }

        state.message?.let { message ->
            Surface(shape = RoundedCornerShape(10.dp), color = CustomerPalette.surfaceSunken) {
                Text(
                    message,
                    modifier = Modifier.padding(12.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = CustomerPalette.ink,
                )
            }
            Spacer(Modifier.height(16.dp))
        }

        if (state.busy) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(
                    modifier = Modifier.width(18.dp).height(18.dp),
                    strokeWidth = 2.dp,
                    color = CustomerPalette.role,
                )
                Spacer(Modifier.width(10.dp))
                Text(
                    if (state.phase == VoucherPhase.CHECKING) "Checking the code…" else "Loading vouchers…",
                    style = MaterialTheme.typography.bodySmall,
                    color = CustomerPalette.inkSoft,
                )
            }
            Spacer(Modifier.height(16.dp))
        }

        Text(
            if (state.vouchers.isEmpty()) "" else "At this shop",
            style = MaterialTheme.typography.labelMedium,
            color = CustomerPalette.inkSoft,
        )
        state.rows.forEach { row ->
            VoucherRow(row, onClick = { onPick(row.voucher) })
        }

        if (state.vouchers.isEmpty() && !state.busy) {
            Spacer(Modifier.height(4.dp))
            Text(
                state.listLine.ifBlank { "This shop has no vouchers running. A code still works if you have one." },
                style = MaterialTheme.typography.bodySmall,
                color = CustomerPalette.inkSoft,
            )
        }
    }
}

@Composable
private fun CodeField(
    state: VoucherUiState,
    onCodeChange: (String) -> Unit,
    onApply: () -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = state.codeInput,
            onValueChange = onCodeChange,
            modifier = Modifier.weight(1f),
            singleLine = true,
            label = { Text("Code from the voucher") },
            isError = state.problemLine != null,
            shape = RoundedCornerShape(10.dp),
        )
        Spacer(Modifier.width(10.dp))
        Button(
            onClick = onApply,
            enabled = state.canApply,
            shape = RoundedCornerShape(10.dp),
            colors = ButtonDefaults.buttonColors(containerColor = CustomerPalette.role),
        ) {
            Text(state.applyLabel)
        }
    }
}

/**
 * The applied voucher, above the total.
 *
 * The amount and the code on one line, with the remove action beside it: this is the row a
 * customer checks before paying, and it has to be legible at a glance rather than a badge.
 */
@Composable
private fun AppliedRow(state: VoucherUiState, onRemove: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = CustomerPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    state.applied.line,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = CustomerPalette.ok,
                )
                Text(
                    state.applied.voucher?.summary(0) ?: "",
                    style = MaterialTheme.typography.bodySmall,
                    color = CustomerPalette.inkSoft,
                )
            }
            TextButton(onClick = onRemove) {
                Text(state.applied.removeLabel, color = CustomerPalette.accent)
            }
        }
    }
}

/**
 * One voucher in the list.
 *
 * Disabled rows still respond to a tap, and the tap calls [onClick] with the voucher — the
 * caller decides whether to show the row's reason or ignore it. A row that does nothing at all
 * when tapped reads as a broken screen; a row that explains itself reads as a shop with rules.
 */
@Composable
private fun VoucherRow(row: VoucherUiState.RowState, onClick: () -> Unit) {
    val enabled = !row.voucher.spentOut
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (row.selected) CustomerPalette.surfaceSunken else CustomerPalette.surfaceAlt,
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
    ) {
        Row(
            Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    row.voucher.code,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    textDecoration = if (enabled) null else TextDecoration.LineThrough,
                    color = if (enabled) CustomerPalette.ink else CustomerPalette.inkFaint,
                )
                Text(
                    row.line,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (enabled) CustomerPalette.inkSoft else CustomerPalette.inkFaint,
                )
            }
            if (enabled) {
                TextButton(onClick = onClick) {
                    Text(if (row.selected) "Applied" else "Use", color = CustomerPalette.accent)
                }
            } else {
                Text("Used", style = MaterialTheme.typography.labelMedium, color = CustomerPalette.inkFaint)
            }
        }
    }
}
