package bd.info.undal.app.rider.offer

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.FareBreakdown
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.core.RejectReason
import bd.info.undal.app.ui.theme.RiderPalette
import bd.info.undal.app.ui.theme.RiderType

/**
 * R3 — the offer card.
 *
 * The card answers, in this order: how much, how far, how long, and where. Money first
 * because it is the decision; the full customer address is *not* shown until the offer
 * is accepted (§5.3) — the area is, because a rider deciding whether to accept needs
 * to know the neighbourhood; the door number is a reward for accepting.
 *
 * Every state the brief lists has a composable, and the two that matter most are the
 * ones that are *not* errors: [OfferUiState.Empty] (most of a shift) and
 * [OfferUiState.Expired] (a race the rider lost). Neither renders red.
 */
@Composable
fun OfferScreen(
    state: OfferUiState,
    onAccept: () -> Unit,
    onOpenReject: () -> Unit,
    onDismissReject: () -> Unit,
    onReject: (RejectReason) -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    fare: FareBreakdown? = null,
) {
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(RiderPalette.surface)
            .padding(16.dp),
        contentAlignment = Alignment.Center,
    ) {
        when (state) {
            OfferUiState.Loading -> LoadingCard()
            OfferUiState.Empty -> EmptyCard()
            OfferUiState.Expired -> ExpiredCard(onRetry)
            is OfferUiState.Failed -> FailedCard(state.message, state.retryable, onRetry)
            is OfferUiState.RejectRefused -> RefusedCard(state.message, onRetry)
            is OfferUiState.Accepted -> AcceptedCard(state.address)
            is OfferUiState.Live -> LiveCard(
                state = state,
                fare = fare,
                onAccept = onAccept,
                onOpenReject = onOpenReject,
                onDismissReject = onDismissReject,
                onReject = onReject,
            )
        }
    }
}

@Composable
private fun LiveCard(
    state: OfferUiState.Live,
    fare: FareBreakdown?,
    onAccept: () -> Unit,
    onOpenReject: () -> Unit,
    onDismissReject: () -> Unit,
    onReject: (RejectReason) -> Unit,
) {
    val offer = state.offer
    val tick = state.tick

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .semantics {
                contentDescription =
                    "Offer, ${MoneyFormat.format(offer.payout)}, ${tick.secondsRemaining} seconds left"
            },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = tick.label,
            style = RiderType.countdown,
            color = if (tick.urgent) RiderPalette.urgent else RiderPalette.role,
        )
        // A ring is not the only signal: colour alone fails for a colour-blind rider,
        // which is why the number is the primary information and the bar is support.
        LinearProgressIndicator(
            progress = { tick.fraction },
            modifier = Modifier
                .fillMaxWidth()
                .height(6.dp),
            color = if (tick.urgent) RiderPalette.urgent else RiderPalette.role,
            trackColor = RiderPalette.neutral,
        )

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Bottom,
        ) {
            Text(
                text = MoneyFormat.format(offer.payout),
                style = RiderType.money,
                color = RiderPalette.ink,
            )
            Text(
                text = "${offer.distanceKm} km · ${offer.etaMinutes} min",
                color = RiderPalette.inkSoft,
                fontWeight = FontWeight.Medium,
            )
        }

        Card(colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt)) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(offer.storeName, fontWeight = FontWeight.SemiBold, color = RiderPalette.ink)
                // The area, not the address: the door number is sent on accept.
                Text(offer.customerArea, color = RiderPalette.inkSoft)
            }
        }

        if (fare != null && fare.checkSums()) {
            FareCard(fare)
        }

        Button(
            onClick = onAccept,
            enabled = tick.actionable && !state.accepting,
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp),
            colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
        ) {
            Text(if (state.accepting) "Accepting…" else "Accept", fontWeight = FontWeight.SemiBold)
        }

        OutlinedButton(
            onClick = onOpenReject,
            enabled = tick.actionable && !state.accepting,
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp),
        ) {
            Text("Can't take it")
        }

        if (state.rejectSheetOpen) {
            RejectSheet(onDismiss = onDismissReject, onChoose = onReject)
        }
    }
}

/**
 * The fare, additive.
 *
 * Every line plus its amount, in the order a rider would count them. A breakdown that
 * does not sum to the total is never rendered — [FareBreakdown.checkSums] gates it,
 * because showing lines that do not add up is worse than showing none.
 */
@Composable
private fun FareCard(fare: FareBreakdown) {
    Card(colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("How this is paid", fontWeight = FontWeight.SemiBold, color = RiderPalette.ink)
            for (line in fare.lines) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(line.label, color = RiderPalette.inkSoft)
                    Text(
                        MoneyFormat.format(line.amount),
                        style = MaterialTheme.typography.bodyMedium,
                        color = RiderPalette.ink,
                    )
                }
            }
        }
    }
}

/** The reason list (§5.3). Nothing is sent until a reason is tapped. */
@Composable
private fun RejectSheet(onDismiss: () -> Unit, onChoose: (RejectReason) -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Why can't you take it?", fontWeight = FontWeight.SemiBold)
            for (reason in RejectReason.entries) {
                TextButton(onClick = { onChoose(reason) }, modifier = Modifier.fillMaxWidth()) {
                    Text(reason.label)
                }
            }
            TextButton(onClick = onDismiss, modifier = Modifier.fillMaxWidth()) {
                Text("Keep the offer", color = RiderPalette.inkSoft)
            }
        }
    }
}

@Composable
private fun LoadingCard() {
    // A skeleton matching the card's final layout, not a spinner over an empty page.
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .height(320.dp),
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.fillMaxWidth(0.3f).height(32.dp).background(RiderPalette.neutral))
            Box(Modifier.fillMaxWidth(0.6f).height(24.dp).background(RiderPalette.neutral))
            Spacer(Modifier.height(8.dp))
            Box(Modifier.fillMaxWidth().height(80.dp).background(RiderPalette.surface))
        }
    }
}

@Composable
private fun EmptyCard() {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text("Waiting for an offer", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(6.dp))
        Text(
            "Stay in your zone. The next order will appear here.",
            color = RiderPalette.inkSoft,
        )
    }
}

@Composable
private fun ExpiredCard(onRetry: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text("That offer has gone", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(6.dp))
        Text("It was offered to another rider. Refresh for the next one.", color = RiderPalette.inkSoft)
        Spacer(Modifier.height(12.dp))
        Button(onClick = onRetry) { Text("Refresh") }
    }
}

@Composable
private fun FailedCard(message: String, retryable: Boolean, onRetry: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(message, color = RiderPalette.danger)
        if (retryable) {
            Spacer(Modifier.height(12.dp))
            Button(onClick = onRetry) { Text("Try again") }
        }
    }
}

/**
 * The refusal, in words (§5.3).
 *
 * "Another rider must be available before you can decline." The brief is explicit
 * that the rider is told the rule, never silently blocked — so this is a full card,
 * not a toast that disappears before it is read.
 */
@Composable
private fun RefusedCard(message: String, onRetry: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("You can't decline this one", fontWeight = FontWeight.SemiBold)
            Text(message, color = RiderPalette.inkSoft)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Button(onClick = onRetry) { Text("Back to the offer") }
                Spacer(Modifier.width(8.dp))
                Text("No other rider is free right now.", color = RiderPalette.inkSoft)
            }
        }
    }
}

@Composable
private fun AcceptedCard(address: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text("Accepted", style = MaterialTheme.typography.titleLarge, color = RiderPalette.ok)
        if (address.isNotBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(address, color = RiderPalette.ink)
        }
    }
}
