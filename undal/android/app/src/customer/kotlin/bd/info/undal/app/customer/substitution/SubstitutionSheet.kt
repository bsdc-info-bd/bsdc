package bd.info.undal.app.customer.substitution

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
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
import bd.info.undal.app.core.Substitution
import bd.info.undal.app.ui.theme.CustomerPalette

/**
 * C8 — the substitution sheet.
 *
 * A modal card over the tracking screen, because the question is about *this* order and
 * the order is what is behind it. Four decisions visible in the layout:
 *
 *  * **The dish is named twice.** "We are out of Hilsa. Rui instead" — the customer must
 *    be able to answer without re-reading the order.
 *  * **The money is on the primary button**, not hidden behind it: "Send Rui instead
 *    (৳260 less)". A swap whose price is discovered on the receipt is the complaint this
 *    sheet exists to prevent.
 *  * **Decline says what it does.** "No thanks — take it off" with one line under it
 *    explaining the dish leaves the bill. Declining is not a complaint; it is a choice.
 *  * **The countdown is quiet.** No clock above ten minutes, no zero clock ever: at
 *    expiry the sheet says the question timed out and the sweep is closing it.
 */
@Composable
fun SubstitutionSheet(
    state: SubstitutionUiState,
    nowMillis: Long,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    onDismiss: () -> Unit,
    onDismissMessage: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (!state.visible) return

    val canAnswer = state.canAnswer(nowMillis)
    val answering = state.phase == SubstitutionPhase.ANSWERING
    val settled = state.phase == SubstitutionPhase.DONE

    Surface(
        color = CustomerPalette.surface,
        shape = RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(20.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (settled) "Substitution" else "The kitchen has run out",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = CustomerPalette.ink,
                    modifier = Modifier.weight(1f),
                )
                val countdown = state.countdown(nowMillis)
                if (!settled && countdown != null) {
                    Surface(shape = RoundedCornerShape(8.dp), color = CustomerPalette.warningBg) {
                        Text(
                            countdown,
                            style = MaterialTheme.typography.labelSmall,
                            color = CustomerPalette.warningInk,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                        )
                    }
                }
            }

            Spacer(Modifier.height(10.dp))
            Text(
                state.headline,
                style = MaterialTheme.typography.bodyMedium,
                color = CustomerPalette.ink,
            )

            state.reasonLine?.let { reason ->
                Spacer(Modifier.height(8.dp))
                Text(
                    reason,
                    style = MaterialTheme.typography.bodySmall,
                    color = CustomerPalette.inkSoft,
                )
            }

            Spacer(Modifier.height(12.dp))
            PriceComparison(state)

            if (state.phase == SubstitutionPhase.READY && !canAnswer) {
                Spacer(Modifier.height(12.dp))
                Text(
                    Substitution.EXPIRED_LINE,
                    style = MaterialTheme.typography.bodySmall,
                    color = CustomerPalette.inkSoft,
                )
            }

            state.outcome?.let { outcome ->
                Spacer(Modifier.height(12.dp))
                Surface(shape = RoundedCornerShape(10.dp), color = CustomerPalette.surfaceSunken) {
                    Text(
                        outcome,
                        style = MaterialTheme.typography.bodySmall,
                        color = CustomerPalette.ink,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                    )
                }
            }

            state.message?.let { message ->
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        message,
                        style = MaterialTheme.typography.bodySmall,
                        color = CustomerPalette.inkSoft,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = onDismissMessage) {
                        Text("OK", color = CustomerPalette.role)
                    }
                }
            }

            Spacer(Modifier.height(16.dp))

            when {
                settled -> Button(
                    onClick = onDismiss,
                    colors = ButtonDefaults.buttonColors(containerColor = CustomerPalette.role),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Done") }

                canAnswer -> Column {
                    Button(
                        onClick = onAccept,
                        enabled = !answering,
                        colors = ButtonDefaults.buttonColors(containerColor = CustomerPalette.role),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            if (answering) {
                                "Sending…"
                            } else {
                                "${Substitution.acceptLabel(state.replacementName)} (${savings(state)})"
                            },
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    Button(
                        onClick = onDecline,
                        enabled = !answering,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = CustomerPalette.surfaceAlt,
                            contentColor = CustomerPalette.ink,
                        ),
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text(Substitution.DECLINE_LABEL) }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        state.declineConsequence,
                        style = MaterialTheme.typography.labelSmall,
                        color = CustomerPalette.inkSoft,
                    )
                }

                else -> TextButton(onClick = onDismiss, modifier = Modifier.fillMaxWidth()) {
                    Text("Close", color = CustomerPalette.inkSoft)
                }
            }
        }
    }
}

/** Two columns, because the swap is a comparison and a paragraph is not. */
@Composable
private fun PriceComparison(state: SubstitutionUiState) {
    // The sheet states the *difference*, never a reconstructed unit price: with options
    // on a line the unit price is not recoverable from the delta, and a price somebody
    // derived is a price that will disagree with the receipt.
    Row(
        Modifier
            .fillMaxWidth()
            .background(CustomerPalette.surfaceAlt, RoundedCornerShape(12.dp))
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                "The difference",
                style = MaterialTheme.typography.labelSmall,
                color = CustomerPalette.inkSoft,
            )
            Text(
                if (state.money.samePrice) {
                    "no change"
                } else {
                    val amount = MoneyFormat.plain(state.money.totalPoisha)
                    if (state.money.totalPoisha < 0) "$amount less" else "$amount more"
                },
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                color = if (state.money.totalPoisha > 0) CustomerPalette.accent else CustomerPalette.ok,
            )
        }
        Column(Modifier.weight(1f)) {
            Text(
                "Portions",
                style = MaterialTheme.typography.labelSmall,
                color = CustomerPalette.inkSoft,
            )
            Text(
                if (state.qty == 1) "1" else "${state.qty}",
                style = MaterialTheme.typography.bodyMedium,
                color = CustomerPalette.ink,
            )
        }
    }
}

/** The primary button's parenthetical: what the swap saves or costs, in whole taka. */
private fun savings(state: SubstitutionUiState): String =
    if (state.money.samePrice) "same price" else MoneyFormat.plain(state.money.totalPoisha)
