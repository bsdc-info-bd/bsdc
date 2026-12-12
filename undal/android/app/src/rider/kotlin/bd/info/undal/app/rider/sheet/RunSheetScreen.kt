package bd.info.undal.app.rider.sheet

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
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.rider.data.RunSheetLegDto
import bd.info.undal.app.rider.data.RunSheetViewDto
import bd.info.undal.app.ui.theme.RiderPalette
import bd.info.undal.app.ui.theme.RiderType

/**
 * R47 — the run sheet.
 *
 * The screen answers four questions in the order a rider asks them: **which stop am I on**, **how
 * long do I have**, **what is after it**, and **did my tap count**. Money is *not* the headline
 * here the way it is on the offer card, because the payout was decided when the batch was
 * accepted and does not change as stops close — putting it first would tell a rider to re-make a
 * decision they already made.
 *
 * Two states that are not errors get first-class composables:
 *
 *  - [RunSheetUiState.Empty] is most of a shift, and renders no colour at all.
 *  - A banner whose tone is `Progress` covers the case the rider most needs explained: they
 *    tapped, the phone had no signal, and the stop is closed anyway. Telling them "already
 *    closed" in red would teach them to distrust the button.
 *
 * Nothing here is coloured alone. Every tone carries a leading word — `Done`, `Refused`,
 * `Waiting` — because a colour-blind rider and a rider in direct Sylhet sun are the same rider.
 *
 * The stop number in the button's content description is deliberate: TalkBack reads
 * "Close stop 2 of 4, door, 5.6 minutes" rather than "Button", which is the difference between a
 * screen a blind rider can drive from and one they cannot.
 */
@Composable
fun RunSheetScreen(
    state: RunSheetUiState,
    onComplete: (Int) -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(RiderPalette.surface)
            .padding(16.dp),
        contentAlignment = Alignment.TopCenter,
    ) {
        when (state) {
            RunSheetUiState.Loading -> SheetSkeleton()
            is RunSheetUiState.Empty -> EmptySheet(state.line)
            is RunSheetUiState.Unreachable -> UnreachableSheet(
                message = state.message,
                messageBn = state.messageBn,
                onRetry = onRetry,
            )
            is RunSheetUiState.Live -> LiveSheet(
                state = state,
                onComplete = onComplete,
                onRetry = onRetry,
            )
        }
    }
}

@Composable
private fun LiveSheet(
    state: RunSheetUiState.Live,
    onComplete: (Int) -> Unit,
    onRetry: () -> Unit,
) {
    val sheet = state.sheet

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .semantics {
                contentDescription =
                    "${RunSheetPresenter.headline(sheet)}, " +
                    "${MoneyFormat.format(Money(sheet.payoutPoisha))}"
            },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Header(sheet = sheet, banner = state.banner)

        val next = RunSheetPresenter.next(sheet)
        if (next == null) {
            FinishedCard(sheet)
        } else {
            NextStopCard(
                leg = next,
                stopsTotal = sheet.stopsTotal,
                closing = state.closing == next.seq,
                heldOffline = state.pendingOffline == next.seq,
                onComplete = onComplete,
            )
        }

        val remaining = RunSheetPresenter.remaining(sheet).drop(1)
        if (remaining.isNotEmpty()) {
            Text(
                text = "After this",
                style = MaterialTheme.typography.titleSmall,
                color = RiderPalette.inkSoft,
            )
            remaining.forEach { leg -> RemainingRow(leg) }
        }

        val cancelled = RunSheetPresenter.cancelled(sheet)
        if (cancelled.isNotEmpty()) {
            // Shown, not hidden: a rider told to carry three bags who is now carrying two has to
            // know which one went, or they stand at a gate waiting for a customer who is not
            // coming. The row stays in the database for the same reason.
            Text(
                text = "Cancelled while you were carrying it",
                style = MaterialTheme.typography.titleSmall,
                color = RiderPalette.warningInk,
            )
            cancelled.forEach { leg -> CancelledRow(leg) }
        }

        OutlinedButton(
            onClick = onRetry,
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp),
        ) {
            Text("Check the sheet again")
        }
    }
}

/** The three numbers, the bar, and whatever the last action had to say. */
@Composable
private fun Header(sheet: RunSheetViewDto, banner: Banner?) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = if (sheet.finished) "Sheet closed" else "Stop ${sheet.nextSeq ?: "—"}",
                    style = RiderType.money,
                    color = if (sheet.finished) RiderPalette.ok else RiderPalette.role,
                )
                Spacer(Modifier.width(12.dp))
                Column(Modifier.fillMaxWidth()) {
                    Text(
                        text = RunSheetPresenter.headline(sheet),
                        color = RiderPalette.inkSoft,
                    )
                    Text(
                        text = MoneyFormat.format(Money(sheet.payoutPoisha)),
                        color = RiderPalette.inkSoft,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }
            LinearProgressIndicator(
                progress = { RunSheetPresenter.fraction(sheet) },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(6.dp),
                color = if (sheet.finished) RiderPalette.ok else RiderPalette.role,
                trackColor = RiderPalette.neutral,
            )
            banner?.let { BannerRow(it) }
        }
    }
}

/**
 * One line under the header.
 *
 * A card, not a toast: a toast disappears before a rider on a motorbike has read it, and the
 * three things this says — the stop is closed, the stop was refused, the tap is being held — are
 * all things they need to still be on screen when they look up.
 */
@Composable
private fun BannerRow(banner: Banner) {
    val (label, colour) = when (banner.tone) {
        Banner.Tone.Progress -> "Done" to RiderPalette.ok
        Banner.Tone.Refusal -> "Refused" to RiderPalette.danger
        Banner.Tone.Waiting -> "Waiting" to RiderPalette.warningInk
    }
    // Named `bannerBackground`, not `background`: a local val shadowing the imported
    // `Modifier.background` extension is legal but is a line a reviewer has to stop on.
    val bannerBackground = when (banner.tone) {
        Banner.Tone.Progress -> RiderPalette.surfaceSunken
        Banner.Tone.Refusal -> RiderPalette.surfaceSunken
        Banner.Tone.Waiting -> RiderPalette.warningBg
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(bannerBackground)
            .padding(10.dp)
            .semantics { contentDescription = "$label: ${banner.text}" },
        verticalAlignment = Alignment.Top,
    ) {
        Text(text = label, color = colour, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.width(8.dp))
        Column {
            Text(text = banner.text, color = RiderPalette.ink)
            Text(text = banner.textBn, color = RiderPalette.inkSoft)
        }
    }
}

/**
 * The stop the rider is being asked to drive, and the button that closes it.
 *
 * The button is 56dp tall and the whole card is one target's worth of padding, because a rider
 * closing a stop is doing it one-handed, standing, possibly in the rain. The label says what
 * closing means — "Collected from the kitchen" or "Delivered" — rather than "Done", because
 * "Done" on a door the customer has not opened yet is how an order gets marked delivered early.
 */
@Composable
private fun NextStopCard(
    leg: RunSheetLegDto,
    stopsTotal: Int,
    closing: Boolean,
    heldOffline: Boolean,
    onComplete: (Int) -> Unit,
) {
    val seq = leg.seq ?: return
    val kind = if (leg.isPickup) "Kitchen" else "Door"
    val verb = if (leg.isPickup) "Collected from the kitchen" else "Delivered"

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .semantics {
                contentDescription =
                    "Next stop, $seq of $stopsTotal, $kind, " +
                    "${RunSheetPresenter.minutesLabel(leg.arriveByMinutes)} from now, " +
                    "${RunSheetPresenter.kmLabel(leg.legKm)} to drive"
            },
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(text = kind, fontWeight = FontWeight.SemiBold, color = RiderPalette.role)
                Spacer(Modifier.width(8.dp))
                Text(text = "$seq of $stopsTotal", color = RiderPalette.inkSoft)
            }
            Row(Modifier.fillMaxWidth()) {
                Column(Modifier.fillMaxWidth(0.5f)) {
                    Text(
                        text = RunSheetPresenter.minutesLabel(leg.arriveByMinutes),
                        style = MaterialTheme.typography.titleLarge,
                        color = RiderPalette.ink,
                    )
                    Text(text = "from the last stop", color = RiderPalette.inkSoft)
                }
                Column(Modifier.fillMaxWidth()) {
                    Text(
                        text = RunSheetPresenter.kmLabel(leg.legKm),
                        style = MaterialTheme.typography.titleLarge,
                        color = RiderPalette.ink,
                    )
                    Text(text = "to drive", color = RiderPalette.inkSoft)
                }
            }

            Button(
                onClick = { onComplete(seq) },
                enabled = !closing && !heldOffline,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(56.dp),
                colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
            ) {
                Text(
                    text = when {
                        closing -> "Closing…"
                        heldOffline -> "Waiting for signal"
                        else -> verb
                    },
                )
            }
            if (heldOffline) {
                Text(
                    text = "It will be sent as soon as the phone has a signal.",
                    color = RiderPalette.warningInk,
                )
            }
        }
    }
}

/** A stop further down the sheet. Read-only: only the next one may be closed. */
@Composable
private fun RemainingRow(leg: RunSheetLegDto) {
    val kind = if (leg.isPickup) "Kitchen" else "Door"
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(RiderPalette.surfaceSunken)
            .padding(horizontal = 12.dp, vertical = 10.dp)
            .semantics {
                contentDescription =
                    "Stop ${leg.seq ?: leg.plannedSeq}, $kind, " +
                    "${RunSheetPresenter.kmLabel(leg.legKm)} from the one before"
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "${leg.seq ?: leg.plannedSeq}",
            fontWeight = FontWeight.SemiBold,
            color = RiderPalette.inkSoft,
        )
        Spacer(Modifier.width(10.dp))
        Text(text = kind, color = RiderPalette.ink)
        Spacer(Modifier.width(10.dp))
        Text(text = RunSheetPresenter.kmLabel(leg.legKm), color = RiderPalette.inkSoft)
        Spacer(Modifier.width(10.dp))
        Text(text = RunSheetPresenter.minutesLabel(leg.legMinutes), color = RiderPalette.inkSoft)
    }
}

@Composable
private fun CancelledRow(leg: RunSheetLegDto) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(RiderPalette.warningBg)
            .padding(horizontal = 12.dp, vertical = 10.dp)
            .semantics {
                contentDescription =
                    "Cancelled, was stop ${leg.plannedSeq}, not a stop any more"
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "Was stop ${leg.plannedSeq}",
            color = RiderPalette.warningInk,
            fontWeight = FontWeight.Medium,
        )
        Spacer(Modifier.width(10.dp))
        Text(text = "Do not drive there.", color = RiderPalette.warningInk)
    }
}

/** Every stop closed. The sheet stays readable so a rider can see what they just did. */
@Composable
private fun FinishedCard(sheet: RunSheetViewDto) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                text = "Every stop is closed",
                style = MaterialTheme.typography.titleMedium,
                color = RiderPalette.ok,
            )
            Text(
                text = "${sheet.stopsDone} of ${sheet.stopsTotal} delivered, " +
                    MoneyFormat.format(Money(sheet.payoutPoisha)),
                color = RiderPalette.inkSoft,
            )
            Text(
                text = "এই ব্যাচের সব স্টপ বন্ধ হয়েছে।",
                color = RiderPalette.inkSoft,
            )
        }
    }
}

@Composable
private fun EmptySheet(line: String) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text("No batch on the sheet", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(6.dp))
        Text(line, color = RiderPalette.inkSoft)
        Spacer(Modifier.height(4.dp))
        Text("শিটে এখন কোনো ব্যাচ নেই।", color = RiderPalette.inkSoft)
    }
}

@Composable
private fun UnreachableSheet(message: String, messageBn: String, onRetry: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text("The sheet did not load", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(6.dp))
        Text(message, color = RiderPalette.inkSoft)
        Spacer(Modifier.height(4.dp))
        Text(messageBn, color = RiderPalette.inkSoft)
        Spacer(Modifier.height(12.dp))
        Button(
            onClick = onRetry,
            modifier = Modifier.height(48.dp),
        ) { Text("Try again") }
    }
}

/**
 * A skeleton, not a spinner.
 *
 * The shape of what is coming tells a rider the screen is alive; a spinner tells them nothing
 * except that they are waiting.
 */
@Composable
private fun SheetSkeleton() {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.fillMaxWidth().height(96.dp).background(RiderPalette.surfaceSunken))
        Box(Modifier.fillMaxWidth().height(150.dp).background(RiderPalette.neutral))
        Box(Modifier.fillMaxWidth(0.7f).height(40.dp).background(RiderPalette.surfaceSunken))
        Box(Modifier.fillMaxWidth(0.7f).height(40.dp).background(RiderPalette.surfaceSunken))
    }
}
