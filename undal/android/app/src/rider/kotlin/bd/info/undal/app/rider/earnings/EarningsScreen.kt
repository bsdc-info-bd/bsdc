package bd.info.undal.app.rider.earnings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.Earnings
import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.ui.theme.RiderPalette

/**
 * R33 — the earnings screen.
 *
 * Three things on a screen a rider checks while standing on a bike, so all three are above
 * the fold and none of them is a tap away:
 *
 *   1. **this week's total**, with the period it covers;
 *   2. **whether it is fresh** — a stale total is marked, not silently shown as live;
 *   3. **the cash in hand**, because that is the number that gets them refused a remittance.
 *
 * The per-order list is below, and each order expands into its lines. The expansion exists
 * for one question: *"why is this one ৳12 less than the last?"* — and the answer is a
 * penalty line, which must be visible rather than folded into the net.
 */
@Composable
fun EarningsScreen(
    viewModel: EarningsViewModel,
    modifier: Modifier = Modifier,
) {
    val state by viewModel.state.collectAsState()

    LaunchedEffect(Unit) {
        viewModel.refresh()
        viewModel.refreshCash()
    }

    Column(modifier = modifier.padding(horizontal = 16.dp)) {
        Spacer(Modifier.height(16.dp))
        TotalCard(state)
        Spacer(Modifier.height(12.dp))
        if (state.codDue != null) {
            CashCard(state.codDue!!)
            Spacer(Modifier.height(12.dp))
        }
        state.message?.let { message ->
            MessageBanner(message, onRetry = { viewModel.refresh() })
            Spacer(Modifier.height(12.dp))
        }
        Text(
            text = "This week's orders",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
        )
        Spacer(Modifier.height(8.dp))
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(state.rows, key = { it.orderId }) { earning ->
                OrderEarningRow(earning)
            }
        }
    }
}

/**
 * The total.
 *
 * The stale marker is a line of text, not a colour change: a rider in sunlight on a cheap
 * panel cannot tell a muted grey from a washed-out white, and "last updated 14:20" is
 * unambiguous in any light.
 */
@Composable
private fun TotalCard(state: EarningsUiState) {
    Card(
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surface),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(20.dp)) {
            Text(
                text = if (state.periodStart.isNotEmpty()) {
                    "This week · ${state.periodStart} to ${state.periodEnd}"
                } else {
                    "This week"
                },
                style = MaterialTheme.typography.labelLarge,
                color = RiderPalette.inkSoft,
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = state.period.net.let(MoneyFormat::format),
                style = MaterialTheme.typography.headlineLarge,
                fontWeight = FontWeight.Bold,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = when {
                    state.phase == EarningsPhase.LOADING && state.rows.isEmpty() -> "Checking…"
                    state.stale -> "From your last connection — not live"
                    state.rows.isEmpty() -> "No orders settled yet this week"
                    else -> "${state.period.orderCount} orders · " +
                        "${state.period.averagePerOrder().let(MoneyFormat::format)} average"
                },
                style = MaterialTheme.typography.bodyMedium,
                color = RiderPalette.inkSoft,
            )
        }
    }
}

/**
 * Cash in hand.
 *
 * Deliberately not a warning colour unless it is large. A rider carries ৳400 most days, and
 * a red card on every shift is a red card nobody reads — the same reason `A1`'s zero counts
 * are measurements rather than alarms.
 */
@Composable
private fun CashCard(due: Money) {
    Card(
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.padding(16.dp).fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column {
                Text("Cash in hand", style = MaterialTheme.typography.labelLarge)
                Text(
                    text = "Submit this from the shift screen to close the day",
                    style = MaterialTheme.typography.bodySmall,
                    color = RiderPalette.inkSoft,
                )
            }
            Text(
                text = due.let(MoneyFormat::format),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

/** One order, expanded into the lines that add up to its net. */
@Composable
private fun OrderEarningRow(earning: Earnings.OrderEarning) {
    Card(
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surface),
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(earning.orderId, style = MaterialTheme.typography.bodyMedium)
                Text(
                    text = earning.net.let(MoneyFormat::format),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            Spacer(Modifier.height(6.dp))
            earning.lines.forEach { line ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = line.label,
                        style = MaterialTheme.typography.bodySmall,
                        color = RiderPalette.inkSoft,
                    )
                    Text(
                        text = line.amount.let(MoneyFormat::format),
                        style = MaterialTheme.typography.bodySmall,
                        color = if (line.amount.poisha < 0) RiderPalette.warningInk else RiderPalette.inkSoft,
                    )
                }
            }
        }
    }
}

/**
 * The message banner, which always offers the action that would resolve it.
 *
 * A banner that says "try again" without a button is a banner the rider has to guess at.
 */
@Composable
private fun MessageBanner(message: String, onRetry: () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = RiderPalette.warningInkBg),
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.padding(14.dp).fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = message,
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.weight(1f),
            )
            Button(onClick = onRetry) { Text("Refresh") }
        }
    }
}
