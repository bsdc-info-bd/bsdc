package bd.info.undal.app.rider.earnings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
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
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.core.RiderMoney
import bd.info.undal.app.ui.theme.RiderPalette

/**
 * R9 — the rider's statement.
 *
 * The order of the blocks is the order of the questions a rider actually asks:
 *
 *  1. **What am I owed?** — the balance, large, with the week's cap underneath.
 *  2. **What was taken, and why?** — every penalty with the catalogue's own sentence and the
 *     chip that says whether it is still owed or already removed.
 *  3. **Can I argue?** — a button on the penalties that are still active, and the form inline
 *     rather than on a second screen, because a rider with one bar of signal should not have
 *     to navigate twice to complain.
 *  4. **What has been paid?** — the last few payouts, so the balance has a history and not
 *     just a number.
 *
 * The cap bar is deliberately *visible before it bites*: a limit learned from a shortfall is
 * a limit a rider will not believe the next time.
 */
@Composable
fun StatementScreen(
    state: StatementUiState,
    onRefresh: () -> Unit,
    onBeginDispute: (String) -> Unit,
    onCancelDispute: () -> Unit,
    onDisputeBody: (String) -> Unit,
    onSendDispute: () -> Unit,
    onDismissMessage: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(RiderPalette.surface)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 18.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Your money",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = RiderPalette.ink,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = onRefresh) {
                Text("Refresh", color = RiderPalette.role)
            }
        }

        state.message?.let { message ->
            Surface(
                color = RiderPalette.warningBg,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        message,
                        style = MaterialTheme.typography.bodyMedium,
                        color = RiderPalette.warningInk,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = onDismissMessage) {
                        Text("OK", color = RiderPalette.role)
                    }
                }
            }
        }

        Surface(
            color = RiderPalette.surfaceAlt,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    state.balanceLine,
                    style = MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.Bold,
                    color = RiderPalette.ink,
                )
                Text(
                    state.capLine,
                    style = MaterialTheme.typography.bodyMedium,
                    color = RiderPalette.inkSoft,
                )
                if (state.weekCapPoisha > 0) {
                    CapBar(percent = state.capPercent)
                }
                Text(
                    state.headerLine,
                    style = MaterialTheme.typography.labelLarge,
                    color = RiderPalette.inkSoft,
                )
                Text(
                    state.actionLine,
                    style = MaterialTheme.typography.labelMedium,
                    color = RiderPalette.inkSoft,
                )
            }
        }

        if (state.empty) {
            Surface(
                color = RiderPalette.surfaceAlt,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    "Nothing has been paid or taken yet. Your first Friday statement arrives after your first full week.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = RiderPalette.inkSoft,
                    modifier = Modifier.padding(16.dp),
                )
            }
        }

        state.penalties.forEach { penalty ->
            PenaltyCard(
                penalty = penalty,
                disputing = state.disputingPenaltyId == penalty.id,
                state = state,
                onBeginDispute = { onBeginDispute(penalty.id) },
                onCancelDispute = onCancelDispute,
                onDisputeBody = onDisputeBody,
                onSendDispute = onSendDispute,
            )
        }

        if (state.payouts.isNotEmpty()) {
            Surface(
                color = RiderPalette.surfaceAlt,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        "Paid to you",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = RiderPalette.inkSoft,
                    )
                    state.payouts.forEach { payout ->
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                payout.memo.ifBlank { "payout" },
                                style = MaterialTheme.typography.bodyMedium,
                                color = RiderPalette.ink,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                payout.money,
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = RiderPalette.ok,
                            )
                        }
                    }
                }
            }
        }

        if (state.disputes.isNotEmpty()) {
            Surface(
                color = RiderPalette.surfaceAlt,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "Your disputes",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = RiderPalette.inkSoft,
                    )
                    state.disputes.forEach { dispute ->
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                dispute.label,
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                                color = if (dispute.status == "waived") RiderPalette.ok else RiderPalette.ink,
                            )
                            Text(
                                dispute.body,
                                style = MaterialTheme.typography.bodySmall,
                                color = RiderPalette.inkSoft,
                            )
                            if (dispute.decision.isNotBlank()) {
                                Text(
                                    dispute.decision,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = RiderPalette.ink,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** One penalty: the amount, the rule's sentence, and the argument if it is still live. */
@Composable
private fun PenaltyCard(
    penalty: RiderMoney.Penalty,
    disputing: Boolean,
    state: StatementUiState,
    onBeginDispute: () -> Unit,
    onCancelDispute: () -> Unit,
    onDisputeBody: (String) -> Unit,
    onSendDispute: () -> Unit,
) {
    Surface(
        color = RiderPalette.surfaceAlt,
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    MoneyFormat.plain(penalty.amountPoisha.toLong()),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = if (penalty.state == RiderMoney.State.WAIVED) {
                        RiderPalette.inkSoft
                    } else {
                        RiderPalette.danger
                    },
                    modifier = Modifier.weight(1f),
                )
                Text(
                    RiderMoney.statusLabel(penalty.state),
                    style = MaterialTheme.typography.labelMedium,
                    color = RiderPalette.inkSoft,
                )
            }
            Text(
                penalty.sentence,
                style = MaterialTheme.typography.bodyMedium,
                color = RiderPalette.ink,
            )
            Text(
                penalty.reason,
                style = MaterialTheme.typography.bodySmall,
                color = RiderPalette.inkSoft,
            )

            if (disputing) {
                OutlinedTextField(
                    value = state.disputeBody,
                    onValueChange = onDisputeBody,
                    label = { Text("What happened?") },
                    supportingText = {
                        Text(
                            state.disputeProblem.ifBlank {
                                "Support reads this. Be specific about the time and the address."
                            },
                            style = MaterialTheme.typography.labelSmall,
                        )
                    },
                    isError = state.disputeProblem.isNotBlank() && state.disputeBody.isNotBlank(),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = onSendDispute,
                    enabled = state.canSendDispute,
                    colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        if (state.sending) "Sending…" else "Send the dispute",
                        color = RiderPalette.surfaceAlt,
                    )
                }
                OutlinedButton(onClick = onCancelDispute, modifier = Modifier.fillMaxWidth()) {
                    Text("Cancel", color = RiderPalette.role)
                }
            } else if (penalty.canDispute) {
                Spacer(Modifier.height(2.dp))
                OutlinedButton(onClick = onBeginDispute, modifier = Modifier.fillMaxWidth()) {
                    Text("This was not my fault", color = RiderPalette.role)
                }
            }
        }
    }
}

/**
 * The cap bar.
 *
 * A bar rather than a number, because "43%" is read in a glance and "৳190 of ৳430" is not.
 * It is `RiderPalette.urgent` past 80 per cent and the role green below it — two states, not
 * a gradient, because a gradient at 60 per cent reads as a warning that is not there.
 */
@Composable
private fun CapBar(percent: Int) {
    val colour = if (percent >= 80) RiderPalette.urgent else RiderPalette.ok
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Surface(
            color = RiderPalette.surface,
            shape = RoundedCornerShape(6.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Surface(
                color = colour,
                shape = RoundedCornerShape(6.dp),
                modifier = Modifier
                    .fillMaxWidth(percent.coerceIn(0, 100) / 100f)
                    .height(8.dp),
            ) {}
        }
        Text(
            "$percent% of this week's cap",
            style = MaterialTheme.typography.labelSmall,
            color = RiderPalette.inkSoft,
        )
    }
}
