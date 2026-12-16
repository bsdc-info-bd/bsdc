package bd.info.undal.app.rider.batch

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
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.RejectReason
import bd.info.undal.app.rider.data.BatchOfferDto
import bd.info.undal.app.rider.data.BatchVehicle
import bd.info.undal.app.ui.theme.RiderPalette
import bd.info.undal.app.ui.theme.RiderType

/**
 * R48 — the batch card.
 *
 * Money is the headline here and it is *not* the headline on the run sheet, which is the opposite
 * of an inconsistency: this is the screen where the rider decides, and the sheet is the screen
 * where the decision has already been made. Re-stating the payout on the sheet would invite a
 * rider to re-make a choice they cannot un-make at the third door.
 *
 * Three numbers, in the order a rider decides with them: what the batch pays, what one order in it
 * pays (so it can be compared with the single-order card), and how many kilometres the batching
 * saved. The countdown is amber — `RiderPalette.urgent` is the countdown colour and never a brand
 * colour, because amber means "act now" and nothing else.
 *
 * Nothing here is coloured alone. Every tone carries a leading word — `Accepted`, `Held`,
 * `Expired`, `Refused` — because a colour-blind rider and a rider in direct Sylhet sun are the
 * same rider. Touch targets are 56 dp for the decision and 48 dp for everything else, which is
 * the size a thumb in a glove hits.
 */
@Composable
fun BatchOfferScreen(
    state: BatchOfferUiState,
    onAccept: () -> Unit,
    onOpenReasons: () -> Unit,
    onReason: (RejectReason) -> Unit,
    onDismissReasons: () -> Unit,
    onRefresh: () -> Unit,
    onOpenSheet: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxSize()
            .background(RiderPalette.surface)
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        when (state) {
            BatchOfferUiState.Loading -> BatchSkeleton()
            BatchOfferUiState.Empty -> NoBatch()
            is BatchOfferUiState.Live -> BatchCard(
                offer = state.offer,
                vehicle = state.vehicle,
                state = state,
                onAccept = onAccept,
                onOpenReasons = onOpenReasons,
                onReason = onReason,
                onDismissReasons = onDismissReasons,
            )
            BatchOfferUiState.Expired -> ExpiredBatch(onRefresh)
            is BatchOfferUiState.Accepted -> BatchAccepted(state, onOpenSheet)
            is BatchOfferUiState.Held -> HeldAccept(state, onRefresh)
            is BatchOfferUiState.Refused -> Refused(state, onRefresh)
            is BatchOfferUiState.Unreachable -> SessionEnded(state)
        }
    }
}

@Composable
private fun BatchCard(
    offer: BatchOfferDto,
    vehicle: BatchVehicle,
    state: BatchOfferUiState.Live,
    onAccept: () -> Unit,
    onOpenReasons: () -> Unit,
    onReason: (RejectReason) -> Unit,
    onDismissReasons: () -> Unit,
) {
    val tick = state.tick
    val bags = BatchOfferPresenter.bags(offer)

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .semantics {
                // TalkBack reads the decision, not the layout: "Batch offer, 3 bags, 187 taka 50
                // poisha, 4.5 kilometres, 21 seconds left".
                contentDescription =
                    "Batch offer, $bags bags, ${BatchOfferPresenter.payoutLabel(offer)}, " +
                    "${BatchOfferPresenter.totalKmLabel(offer)}, ${tick.secondsRemaining} seconds left"
            },
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Batch of $bags",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = RiderPalette.ink,
                )
                Text(
                    tick.label,
                    style = RiderType.countdown,
                    color = if (tick.urgent) RiderPalette.urgent else RiderPalette.inkSoft,
                )
            }

            LinearProgressIndicator(
                progress = { tick.fraction },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(6.dp),
                color = if (tick.urgent) RiderPalette.urgent else RiderPalette.role,
                trackColor = RiderPalette.surfaceSunken,
            )

            Text(
                BatchOfferPresenter.payoutLabel(offer),
                style = RiderType.money,
                color = RiderPalette.role,
            )

            FactRow("Per order", BatchOfferPresenter.perOrderLabel(offer))
            FactRow("Distance", BatchOfferPresenter.totalKmLabel(offer))
            FactRow(
                "Saved by batching",
                BatchOfferPresenter.savedKmLabel(offer),
                emphasis = offer.savedKm > 0,
            )
            FactRow("Vehicle", vehicle.label)

            state.note?.let { note -> NoteRow(note) }

            if (!BatchOfferPresenter.fits(offer, vehicle)) {
                // Shown before the tap rather than after it: a rider who is told "this does not fit
                // your bicycle" after pressing Accept learns the app let them press it.
                NoteRow(
                    BatchNote(
                        text = BatchSentences.CAPACITY.text,
                        textBn = BatchSentences.CAPACITY.textBn,
                        tone = BatchNote.Tone.Refusal,
                    ),
                )
            }

            Button(
                onClick = onAccept,
                enabled = !state.accepting && tick.actionable && BatchOfferPresenter.fits(offer, vehicle),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(56.dp),
                colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
            ) {
                Text(
                    if (state.accepting) "Taking the batch…" else "Take all $bags orders",
                    fontWeight = FontWeight.Bold,
                )
            }

            OutlinedButton(
                onClick = onOpenReasons,
                enabled = !state.accepting && tick.actionable,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
            ) {
                Text("Send it back")
            }

            if (state.rejectSheetOpen) {
                ReasonList(onReason, onDismissReasons)
            }
        }
    }
}

/**
 * The reasons, and nothing else on the sheet.
 *
 * The same [RejectReason] vocabulary the single-order decline uses, so dispatch reads one list and
 * not two that drifted. `OTHER` is last because it is the one that tells dispatch nothing.
 */
@Composable
private fun ReasonList(onReason: (RejectReason) -> Unit, onDismiss: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(RiderPalette.surfaceSunken)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            "Why are you sending it back?",
            style = MaterialTheme.typography.labelLarge,
            color = RiderPalette.ink,
        )
        for (reason in RejectReason.entries) {
            OutlinedButton(
                onClick = { onReason(reason) },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
            ) {
                Text(reason.label)
            }
        }
        OutlinedButton(
            onClick = onDismiss,
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp),
        ) {
            Text("Keep the batch")
        }
    }
}

@Composable
private fun FactRow(label: String, value: String, emphasis: Boolean = false) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, color = RiderPalette.inkSoft, style = MaterialTheme.typography.bodyMedium)
        Text(
            value,
            color = if (emphasis) RiderPalette.ok else RiderPalette.ink,
            fontWeight = if (emphasis) FontWeight.Bold else FontWeight.Medium,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
private fun NoteRow(note: BatchNote) {
    val (ink, background, leading) = when (note.tone) {
        BatchNote.Tone.Progress -> Triple(RiderPalette.ok, RiderPalette.surfaceSunken, "Done")
        BatchNote.Tone.Refusal -> Triple(RiderPalette.danger, RiderPalette.surfaceSunken, "Refused")
        BatchNote.Tone.Waiting -> Triple(RiderPalette.warningInk, RiderPalette.warningBg, "Waiting")
    }
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .background(background)
            .padding(10.dp),
    ) {
        Text(
            // The leading word is the point: colour alone is not a channel a rider in sunlight or
            // without colour vision can read.
            "$leading — ${note.text}",
            color = ink,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
private fun BatchAccepted(state: BatchOfferUiState.Accepted, onOpenSheet: (String) -> Unit) {
    val bags = state.orderIds.size
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(RiderPalette.surfaceAlt)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            "Accepted — $bags bags are yours",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = RiderPalette.ok,
        )
        Text(
            "The run sheet has the order: kitchen first, then the nearest door.",
            color = RiderPalette.inkSoft,
            style = MaterialTheme.typography.bodyMedium,
        )
        Button(
            onClick = { onOpenSheet(state.batchId) },
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp)
                .semantics { contentDescription = "Open the run sheet for $bags orders" },
            colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
        ) {
            Text("Open the run sheet", fontWeight = FontWeight.Bold)
        }
    }
}

/**
 * The state a rider in a lift sees.
 *
 * Amber and not red: the accept may well have landed, and telling a rider it failed would send
 * them back to the board for a batch they already own.
 */
@Composable
private fun HeldAccept(state: BatchOfferUiState.Held, onRefresh: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(RiderPalette.warningBg)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            "Held",
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            color = RiderPalette.warningInk,
        )
        Text(state.text, color = RiderPalette.warningInk, style = MaterialTheme.typography.bodyMedium)
        OutlinedButton(
            onClick = onRefresh,
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp),
        ) {
            Text("Check now")
        }
    }
}

@Composable
private fun ExpiredBatch(onRefresh: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(RiderPalette.surfaceAlt)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            "Expired",
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            color = RiderPalette.inkSoft,
        )
        Text(
            "The window closed and the batch went back to the board. Another rider may have it now.",
            color = RiderPalette.inkSoft,
            style = MaterialTheme.typography.bodyMedium,
        )
        OutlinedButton(
            onClick = onRefresh,
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp),
        ) {
            Text("Look for the next batch")
        }
    }
}

@Composable
private fun Refused(state: BatchOfferUiState.Refused, onRefresh: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(RiderPalette.surfaceAlt)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            "Refused",
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            color = RiderPalette.danger,
        )
        Text(state.text, color = RiderPalette.ink, style = MaterialTheme.typography.bodyMedium)
        if (state.retryable) {
            OutlinedButton(
                onClick = onRefresh,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
            ) {
                Text("Try again")
            }
        }
    }
}

@Composable
private fun SessionEnded(state: BatchOfferUiState.Unreachable) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(RiderPalette.surfaceAlt)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            "Signed out",
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            color = RiderPalette.danger,
        )
        Text(state.text, color = RiderPalette.ink, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun NoBatch() {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(RiderPalette.surfaceAlt)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            "No batch right now",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = RiderPalette.ink,
        )
        // Most of a shift is this state, and it explains what a batch would have been worth rather
        // than leaving a blank card: a rider who knows batching saves kilometres stays online.
        Text(
            "When three orders are going the same way, the platform offers them together — one " +
                "kitchen, three doors, and the kilometres between them saved.",
            color = RiderPalette.inkSoft,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

/**
 * The skeleton, not a spinner over an empty page.
 *
 * A spinner says "there is nothing here yet"; a skeleton says "there is something here and it is
 * arriving", which is the truth most of the time and the difference between a rider who waits and
 * one who switches tabs and misses the sixty seconds.
 */
@Composable
private fun BatchSkeleton() {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(RiderPalette.surfaceAlt)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        for (width in listOf(0.4f, 0.9f, 0.6f, 0.75f)) {
            Box(
                modifier = Modifier
                    .fillMaxWidth(width)
                    .height(18.dp)
                    .background(RiderPalette.surfaceSunken),
            )
        }
        Spacer(Modifier.height(8.dp))
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp)
                .background(RiderPalette.neutral),
        )
    }
}
