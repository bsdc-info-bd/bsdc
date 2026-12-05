package bd.info.undal.app.customer

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.customer.cart.CartState
import bd.info.undal.app.customer.data.CartLineDto
import bd.info.undal.app.ui.theme.CustomerPalette
import bd.info.undal.app.ui.theme.CustomerType

/**
 * One cart row, with the whole order on it — Response 35.
 *
 * R34 could draw a row whose second option (a borhani with a biryani) lived only inside the
 * price: "Kacchi Biryani · Full — ৳210" where 210 already included a drink nobody could see.
 * That is the kind of total a customer disputes at the door. This row instead lists every
 * choice, so the price is something they can add up.
 *
 * The note is edited **in place** rather than on a separate screen: a customer types "no
 * onions" while looking at the dish it applies to, and a page transition there is a page
 * they close.
 */
@Composable
fun CartLineRow(
    line: CartLineDto,
    qty: Int,
    busy: Boolean,
    onStep: (String, String?, Int) -> Unit,
    onNote: (String, String, String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    var editingNote by remember(line.lineId, line.note) { mutableStateOf(false) }
    var draft by remember(line.lineId, line.note) { mutableStateOf(line.note.orEmpty()) }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = CustomerPalette.surfaceAlt,
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        // "Kacchi Biryani · Full": the option is part of the *name* here,
                        // because two rows of one dish are otherwise identical.
                        text = line.title,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    // Every choice, one per line, with its own delta. The row's price is the
                    // sum the customer can check by eye.
                    line.selections.forEach { choice ->
                        Text(
                            text = if (choice.priceDeltaPoisha == 0L) {
                                choice.groupName + ": " + choice.variantName
                            } else {
                                choice.groupName + ": " + choice.variantName + "  +" +
                                    MoneyFormat.format(bd.info.undal.app.core.Money(choice.priceDeltaPoisha))
                            },
                            fontSize = 12.sp,
                            color = CustomerPalette.inkSoft,
                        )
                    }
                    if (!line.available) {
                        Text(
                            text = "No longer available — remove it to check out",
                            fontSize = 12.sp,
                            color = CustomerPalette.danger,
                        )
                    }
                }
                Text(
                    // The *line* total: unit price × quantity, which is the number the
                    // customer expects beside a stepper.
                    text = MoneyFormat.format(bd.info.undal.app.core.Money(line.lineTotalPoisha)),
                    style = CustomerType.price,
                    color = CustomerPalette.accent,
                )
            }

            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                CartStepper(
                    qty = qty,
                    enabled = !busy,
                    onMinus = { onStep(line.itemId, line.variantId, qty - 1) },
                    onPlus = { onStep(line.itemId, line.variantId, qty + 1) },
                )
                Spacer(Modifier.weight(1f))
                OutlinedButton(
                    onClick = { editingNote = !editingNote },
                    contentPadding = PaddingValues(horizontal = 12.dp),
                ) {
                    Text(if (line.note.isNullOrBlank()) "Add a note" else "Edit note", fontSize = 12.sp)
                }
            }

            if (editingNote) {
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = draft,
                    onValueChange = { if (it.length <= 280) draft = it },
                    label = { Text("For the kitchen, e.g. no onions") },
                    supportingText = { Text("${draft.length}/280") },
                    modifier = Modifier.fillMaxWidth(),
                )
                // `Arrangement.End`, not `VerticalArrangement.End`: these buttons are laid out
                // left to right, and the vertical arrangement belongs to a Column.
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedButton(
                        onClick = {
                            draft = line.note.orEmpty()
                            editingNote = false
                        },
                        contentPadding = PaddingValues(horizontal = 12.dp),
                    ) { Text("Cancel", fontSize = 12.sp) }
                    // A width spacer between two side-by-side buttons. `Modifier.height` here
                    // was a no-op at best and a column-shaped row at worst.
                    Spacer(Modifier.width(8.dp))
                    OutlinedButton(
                        onClick = {
                            // Trimmed here as well as on the server: a note of spaces is no
                            // note, and sending it would put an empty line on a ticket.
                            onNote(line.lineId ?: "", line.itemId, draft.trim().ifBlank { null })
                            editingNote = false
                        },
                        contentPadding = PaddingValues(horizontal = 12.dp),
                    ) { Text("Save", fontSize = 12.sp) }
                }
            }
        }
    }
}

/**
 * The parts of a cart the customer acts on, as a list.
 *
 * Split out of `OrderScreens.kt` in R35 rather than added to it: that file was 703 lines
 * against a 700-line budget, and a row that now carries its selections and its note is a
 * different concern from the screen that arranges the list. The screen keeps the totals
 * block, which is the money; this keeps the lines, which are the order.
 */
@Composable
fun CartLines(
    state: CartState,
    busyItemId: String?,
    onStep: (String, String?, Int) -> Unit,
    onNote: (String, String, String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    LazyColumn(modifier.fillMaxWidth()) {
        items(
            state.lines,
            // Keyed on the line, not the dish: half and full of one biryani are two rows,
            // and a key collision makes Compose reuse a stepper's state across them.
            key = { it.lineId ?: "${it.itemId}#${it.variantId ?: ""}" },
        ) { line ->
            CartLineRow(
                line = line,
                qty = state.qtyOf(line.itemId, line.variantId),
                busy = busyItemId == line.itemId || state.pending.isNotEmpty(),
                onStep = onStep,
                onNote = onNote,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
        }
    }
}

@Composable
private fun CartStepper(qty: Int, enabled: Boolean, onMinus: () -> Unit, onPlus: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(
            onClick = onMinus,
            enabled = enabled,
            contentPadding = PaddingValues(horizontal = 12.dp),
        ) { Text("−", fontSize = 16.sp) }
        Text("$qty", style = CustomerType.price, modifier = Modifier.padding(horizontal = 14.dp))
        OutlinedButton(
            onClick = onPlus,
            enabled = enabled,
            contentPadding = PaddingValues(horizontal = 12.dp),
        ) { Text("+", fontSize = 16.sp) }
    }
}
