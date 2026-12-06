package bd.info.undal.app.rider.dropoff

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.DeliveryProof
import bd.info.undal.app.ui.theme.RiderPalette
import bd.info.undal.app.ui.theme.RiderType

/**
 * R42 — the last screen of a delivery.
 *
 * The sequence is the platform's, not this screen's: the rules come from the server, the
 * PIN is checked before the proof is filed, and the row is written before the ledger. What
 * this file decides is *presentation*, and the two presentation rules that matter on a bike:
 *
 *  1. **The four digits are enormous.** A rider types them one-handed, in the dark, with a
 *     bag on the other arm. Twelve digits' worth of touch target each.
 *  2. **The commit is a swipe, not a tap.** A tap is what a thumb does when the phone comes
 *     out of a pocket. The gesture is the confirmation, and the label says so.
 */
@Composable
fun DropoffScreen(
    state: DropoffUiState,
    onDigit: (String) -> Unit,
    onBackspace: () -> Unit,
    onSwipe: (Float) -> Unit,
    onCommit: () -> Unit,
    onChooseKind: (DeliveryProof.Kind) -> Unit,
    onRetry: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxSize()
            .background(RiderPalette.surface)
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(
            text = "Complete delivery",
            style = MaterialTheme.typography.headlineSmall,
            color = RiderPalette.ink,
            fontWeight = FontWeight.SemiBold,
        )

        state.message?.let { sentence ->
            Card(
                colors = CardDefaults.cardColors(
                    containerColor = if (state.retryable) RiderPalette.surfaceAlt else RiderPalette.danger,
                ),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = sentence,
                        modifier = Modifier.weight(1f),
                        color = if (state.retryable) RiderPalette.ink else RiderPalette.surfaceAlt,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    if (state.retryable) {
                        OutlinedButton(onClick = onRetry) { Text("Retry") }
                    } else {
                        OutlinedButton(onClick = onDismiss) { Text("OK") }
                    }
                }
            }
        }

        when (state.phase) {
            DropoffPhase.IDLE -> Text(
                text = "No delivery yet. Accept an offer and it will appear here.",
                style = MaterialTheme.typography.bodyMedium,
                color = RiderPalette.inkSoft,
            )
            DropoffPhase.DONE -> DoneCard(state)
            else -> {
                val rules = state.rules
                if (rules != null) RulesCard(state, onChooseKind)
                // The *requirements* decide which steps are drawn, not the selected kind. An
                // expensive leave-at needs the digits and a picture, and a screen that drew
                // only the selected kind's step hid the photo prompt entirely: the rider
                // matched the PIN, the PIN branch stayed chosen, and `blocked` refused the
                // swipe with a sentence about a photograph they had never been offered.
                if (rules?.needsPin == true || state.kind == DeliveryProof.Kind.PIN) {
                    PinPad(state, onDigit, onBackspace)
                }
                if (rules?.photoRequired == true || state.kind == DeliveryProof.Kind.PHOTO) {
                    PhotoPrompt(state, offered = state.kind == DeliveryProof.Kind.PHOTO)
                }
                if (state.kind == DeliveryProof.Kind.SIGNATURE) {
                    SignaturePrompt(state)
                }
            }
        }

        Spacer(Modifier.weight(1f))

        if (state.phase != DropoffPhase.DONE) {
            SwipeToConfirm(
                label = state.actionLabel,
                enabled = !state.blocked && state.phase != DropoffPhase.SENDING,
                progress = state.swipeProgress,
                onSwipe = onSwipe,
                onCommit = onCommit,
            )
        }
    }
}

/**
 * Which evidence this order takes, said plainly.
 *
 * Only shown when there is a choice: a screen that lists "photo, signature or nothing" on
 * an order that needs a PIN reads as an offer and is not one.
 */
@Composable
private fun RulesCard(state: DropoffUiState, onChoose: (DeliveryProof.Kind) -> Unit) {
    val rules = state.rules ?: return
    if (rules.allowed.size < 2) return
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                text = when {
                    rules.pinRequired && rules.photoRequired ->
                        "Ask the customer for their PIN, then photograph the drop-off."
                    rules.pinRequired -> "Ask the customer for the four digits in their app."
                    rules.photoRequired -> "Leave it as instructed, then photograph where."
                    else -> "A tap is enough for this order."
                },
                style = MaterialTheme.typography.bodyMedium,
                color = RiderPalette.ink,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (kind in rules.allowed) {
                    val selected = state.kind == kind
                    val label = when (kind) {
                        DeliveryProof.Kind.PIN -> "PIN"
                        DeliveryProof.Kind.PHOTO -> "Photo"
                        DeliveryProof.Kind.SIGNATURE -> "Signature"
                        DeliveryProof.Kind.NONE -> "No proof"
                    }
                    if (selected) {
                        Button(
                            onClick = { onChoose(kind) },
                            colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
                        ) { Text(label) }
                    } else {
                        OutlinedButton(onClick = { onChoose(kind) }) { Text(label) }
                    }
                }
            }
        }
    }
}

/** Twelve digits' worth of keypad, because a rider types this one-handed. */
@Composable
private fun PinPad(state: DropoffUiState, onDigit: (String) -> Unit, onBackspace: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(
                text = "Customer's PIN",
                style = MaterialTheme.typography.labelLarge,
                color = RiderPalette.inkSoft,
            )
            Text(
                text = state.pin.padEnd(4, '•'),
                style = RiderType.countdown,
                color = if (state.pinVerified) RiderPalette.ok else RiderPalette.ink,
            )
            state.pinMessage?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = RiderPalette.danger)
            }
            for (row in listOf(listOf("1", "2", "3"), listOf("4", "5", "6"), listOf("7", "8", "9"))) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    for (digit in row) {
                        OutlinedButton(
                            modifier = Modifier.weight(1f).height(60.dp),
                            onClick = { onDigit(digit) },
                        ) { Text(digit, style = MaterialTheme.typography.headlineSmall) }
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Spacer(Modifier.weight(1f))
                OutlinedButton(
                    modifier = Modifier.weight(1f).height(60.dp),
                    onClick = { onDigit("0") },
                ) { Text("0", style = MaterialTheme.typography.headlineSmall) }
                OutlinedButton(
                    modifier = Modifier.weight(1f).height(60.dp),
                    onClick = onBackspace,
                ) { Text("⌫", style = MaterialTheme.typography.headlineSmall) }
            }
        }
    }
}

@Composable
private fun PhotoPrompt(state: DropoffUiState, offered: Boolean) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Photograph the drop-off", style = MaterialTheme.typography.titleMedium)
            Text(
                text = when {
                    state.photoUrl.isNotBlank() -> "Captured."
                    // Only offered as a step on an order whose proof list contains a photo;
                    // on a `pin,signature` order a picture is optional extra evidence, and
                    // calling it required would be a rule the server does not have.
                    offered -> "The bag at the door, in the frame, with the number if you can."
                    else -> "Optional here — a photo of where you left it is extra evidence."
                },
                style = MaterialTheme.typography.bodyMedium,
                color = RiderPalette.inkSoft,
            )
        }
    }
}

@Composable
private fun SignaturePrompt(state: DropoffUiState) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Signature", style = MaterialTheme.typography.titleMedium)
            Text(
                text = if (state.signatureUrl.isBlank()) {
                    "Hand the phone to whoever took the bag."
                } else {
                    "Signed."
                },
                style = MaterialTheme.typography.bodyMedium,
                color = RiderPalette.inkSoft,
            )
        }
    }
}

/**
 * Swipe-to-confirm.
 *
 * The whole surface is the gesture: a rider drags the label to the far edge and the
 * delivery is committed on release at 100%. Below 100% it springs back, which is what
 * makes the gesture a decision rather than a nudge.
 */
@Composable
private fun SwipeToConfirm(
    label: String,
    enabled: Boolean,
    progress: Float,
    onSwipe: (Float) -> Unit,
    onCommit: () -> Unit,
) {
    val track = if (enabled) RiderPalette.role else RiderPalette.neutral
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(64.dp)
            .background(track, RoundedCornerShape(32.dp))
            .pointerInput(enabled) {
                if (!enabled) return@pointerInput
                var accumulated = 0f
                val width = size.width.toFloat().coerceAtLeast(1f)
                detectHorizontalDragGestures(
                    onDragEnd = {
                        if (accumulated / width >= 1f) onCommit() else onSwipe(0f)
                    },
                    onHorizontalDrag = { _, delta ->
                        accumulated = (accumulated + delta).coerceIn(0f, width)
                        onSwipe(accumulated / width)
                    },
                )
            },
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(
            modifier = Modifier
                .padding(6.dp)
                .width((56 + progress * 240).dp)
                .height(52.dp)
                .background(
                    if (enabled) RiderPalette.surfaceAlt else RiderPalette.surfaceAlt.copy(alpha = 0.6f),
                    RoundedCornerShape(26.dp),
                ),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = if (enabled) label else "Finish the steps above",
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.labelLarge,
                color = if (enabled) RiderPalette.role else RiderPalette.inkSoft,
                maxLines = 1,
            )
        }
    }
}

/** What the delivery paid, and what the rider is now carrying. */
@Composable
private fun DoneCard(state: DropoffUiState) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
    ) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Delivered", style = MaterialTheme.typography.headlineSmall, color = RiderPalette.ok)
            Text(state.earnedLabel, style = RiderType.money, color = RiderPalette.ink)
            Text(
                text = "for this delivery",
                style = MaterialTheme.typography.bodySmall,
                color = RiderPalette.inkSoft,
            )
            if (state.codCollected.poisha > 0) {
                Text(
                    text = "You are carrying ৳${state.codCollected.poisha / 100} in cash for this order.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = RiderPalette.ink,
                )
            }
        }
    }
}
