package bd.info.undal.app.rider.shifts

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.ui.theme.RiderPalette

/**
 * R42 — the week a rider books.
 *
 * The screen is a list, deliberately. A calendar grid is prettier and worse: a rider reads
 * "18:00–22:00, Mirpur, 3 places left" in one glance, and a grid makes the two things they
 * actually need — the window and whether they can have it — cost a tap each.
 *
 * The three states are the three things a screen owes a rider: the list, the empty state
 * that says *when* the next window appears, and the failure that says whether to retry.
 */
@Composable
fun ShiftsScreen(
    state: ShiftsUiState,
    onBook: (String) -> Unit,
    onRetry: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxSize()
            .background(RiderPalette.surface)
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "Book a shift",
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.SemiBold,
            color = RiderPalette.ink,
        )
        Text(
            text = "A booked shift is a promise. Missed ones show on your record, and the " +
                "dispatcher sees the same number you do.",
            style = MaterialTheme.typography.bodySmall,
            color = RiderPalette.inkSoft,
        )

        state.message?.let { sentence ->
            Card(colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt)) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = sentence,
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.bodyMedium,
                        color = RiderPalette.ink,
                    )
                    OutlinedButton(onClick = onDismiss) { Text("OK") }
                }
            }
        }

        when (state.phase) {
            ShiftsPhase.LOADING -> Row(
                modifier = Modifier.fillMaxWidth().padding(24.dp),
                horizontalArrangement = Arrangement.Center,
            ) {
                CircularProgressIndicator(color = RiderPalette.role)
            }

            ShiftsPhase.FAILED -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = state.failed ?: "Could not read your shifts.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = RiderPalette.danger,
                )
                Button(
                    onClick = onRetry,
                    colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
                ) { Text("Try again") }
            }

            ShiftsPhase.LOADED -> {
                if (state.isEmpty) {
                    Text(
                        text = "No shifts are open yet. New windows appear the evening before.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = RiderPalette.inkSoft,
                    )
                } else {
                    state.next?.let { next ->
                        Text(
                            text = "Next: ${next.label()} · ${next.zoneLabel()}",
                            style = MaterialTheme.typography.titleSmall,
                            color = RiderPalette.role,
                        )
                    }
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(state.slots, key = { it.slot.id }) { view ->
                            SlotRow(
                                view = view,
                                booking = state.bookingId == view.slot.id,
                                onBook = { onBook(view.slot.id) },
                            )
                        }
                        item { Spacer(Modifier.height(24.dp)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun SlotRow(view: SlotView, booking: Boolean, onBook: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(
            containerColor = if (view.slot.mine) MineTint else RiderPalette.surfaceAlt,
        ),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = view.slot.label(),
                    style = MaterialTheme.typography.titleMedium,
                    color = RiderPalette.ink,
                )
                Text(
                    text = "${view.slot.zoneLabel()} · ${view.slot.minutes / 60}h · " +
                        "${view.slot.placesLeft} of ${view.slot.capacity} left",
                    style = MaterialTheme.typography.bodySmall,
                    color = RiderPalette.inkSoft,
                )
                view.note?.let {
                    Text(
                        text = it,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (view.enabled) RiderPalette.ok else RiderPalette.urgent,
                    )
                }
            }
            if (view.slot.mine) {
                Text("Booked", style = MaterialTheme.typography.labelLarge, color = RiderPalette.role)
            } else if (booking) {
                CircularProgressIndicator(
                    modifier = Modifier.height(24.dp),
                    color = RiderPalette.role,
                    strokeWidth = 2.dp,
                )
            } else {
                Button(
                    onClick = onBook,
                    enabled = view.enabled,
                    colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
                ) { Text("Book") }
            }
        }
    }
}

/**
 * The tint for a shift the rider already holds.
 *
 * A flat `Color` rather than `RiderPalette.role.copy(alpha = …)`: `role` is the 12.01:1
 * contrast colour the accessibility test pins, and an alpha blend of it is a different
 * colour that the same test does not cover. A named, opaque tint is a value somebody can
 * measure.
 */
private val MineTint = Color(0xFFE6EDE9)
