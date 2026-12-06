package bd.info.undal.app.rider.shift

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.ui.theme.RiderPalette
import bd.info.undal.app.ui.theme.RiderType

/**
 * R2 — go online, and the only switch that matters.
 *
 * One big control, a status sentence, and — when it applies — the cash the rider owes.
 * The switch is disabled during a transition rather than optimistic: a toggle that
 * flips instantly and then flips back is a toggle a rider cannot trust.
 */
@Composable
fun ShiftScreen(
    state: ShiftUiState,
    onToggle: () -> Unit,
    onEndShift: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val busy = state.phase in setOf(
        ShiftPhase.GOING_ONLINE,
        ShiftPhase.GOING_OFFLINE,
        ShiftPhase.ENDING,
    )

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(RiderPalette.surface)
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = when (state.phase) {
                ShiftPhase.ONLINE -> "You are online"
                ShiftPhase.OFFLINE -> "You are offline"
                ShiftPhase.GOING_ONLINE -> "Going online…"
                ShiftPhase.GOING_OFFLINE -> "Going offline…"
                ShiftPhase.ENDING -> "Ending your shift…"
                ShiftPhase.UNKNOWN -> "Checking your shift…"
            },
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.SemiBold,
            color = if (state.phase == ShiftPhase.ONLINE) RiderPalette.ok else RiderPalette.ink,
        )

        Spacer(Modifier.height(8.dp))

        Text(
            text = when (state.phase) {
                ShiftPhase.ONLINE ->
                    "Offers will arrive while you are online. Your location is shared until you go offline."
                ShiftPhase.OFFLINE ->
                    "You will not receive offers. Nothing of yours is stored while you are offline."
                else -> "This may take a moment."
            },
            color = RiderPalette.inkSoft,
        )

        Spacer(Modifier.height(28.dp))

        val online = state.phase == ShiftPhase.ONLINE
        Button(
            onClick = onToggle,
            enabled = !busy && state.phase != ShiftPhase.UNKNOWN,
            modifier = Modifier
                .fillMaxWidth()
                .height(64.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = if (online) RiderPalette.danger else RiderPalette.role,
            ),
        ) {
            Text(
                text = if (online) "Go offline" else "Go online",
                fontWeight = FontWeight.SemiBold,
                style = MaterialTheme.typography.titleMedium,
            )
        }

        if (online) {
            Spacer(Modifier.height(12.dp))
            // Deliberately quieter than the online switch: ending a shift is the rarer
            // action, and the one with consequences (it freezes COD).
            OutlinedButton(
                onClick = onEndShift,
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().height(52.dp),
            ) {
                Text("End shift")
            }
        }

        state.message?.let { message ->
            Spacer(Modifier.height(20.dp))
            Card(colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt)) {
                Column(Modifier.padding(16.dp)) {
                    Text(message, color = RiderPalette.danger)
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(onClick = onDismiss) { Text("Dismiss") }
                }
            }
        }

        // The COD notice is not an error and not dismissible: R6's lock is built on it.
        state.codDuePoisha?.let { due ->
            Spacer(Modifier.height(20.dp))
            Card(colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt)) {
                Box(Modifier.padding(16.dp)) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Cash to remit", fontWeight = FontWeight.SemiBold)
                        Text(
                            MoneyFormat.format(Money(due)),
                            style = RiderType.money,
                            color = RiderPalette.ink,
                        )
                        Text(
                            "Your shift is closed. Undal cannot release your next shift until " +
                                "this remittance is verified.",
                            color = RiderPalette.inkSoft,
                        )
                    }
                }
            }
        }
    }
}
