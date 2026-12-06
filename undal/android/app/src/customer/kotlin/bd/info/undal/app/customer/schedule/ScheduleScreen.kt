package bd.info.undal.app.customer.schedule

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.ScheduleSlot
import bd.info.undal.app.ui.theme.CustomerPalette

/**
 * C9 — the delivery-window picker.
 *
 * A full screen rather than a sheet, because choosing a time is a decision a customer reads
 * across, not a question they answer in passing: Foodpanda and Uber Eats both give the day a
 * horizontal strip and the windows a grid, and both are right to.
 *
 * Four decisions are visible in the layout:
 *
 *  * **Unavailable windows are shown, and disabled, with the reason on them.** Hiding 12:00
 *    because it is already 11:15 makes a customer believe the kitchen is closed for lunch.
 *    The reason is the sentence [ScheduleSlot.refusal] returns, so the picker cannot invent
 *    a rule the database does not have.
 *  * **The recommendation is marked and preselected.** The grid does not open on nothing:
 *    the soonest window that clears the kitchen's notice is ticked, and the button below it
 *    is already live. A customer who does not care taps once.
 *  * **The price of the decision is one sentence.** "Tomorrow · Dinner · 18:00–22:00 — in
 *    31 hours" under the grid, rebuilt from the same arithmetic the grid used, so the summary
 *    and the rows cannot disagree.
 *  * **As soon as possible is always reachable**, because `0184` makes clearing a window a
 *    real request and a customer who scheduled by mistake must be able to undo it without
 *    cancelling. It is a text button, not a competitor to the primary action.
 */
@Composable
fun ScheduleScreen(
    state: ScheduleUiState,
    onChoose: (ScheduleSlot.Slot) -> Unit,
    onConfirm: () -> Unit,
    onAsSoonAsPossible: () -> Unit,
    onDismissError: () -> Unit,
    onBack: () -> Unit,
) {
    Surface(color = CustomerPalette.surface, modifier = Modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Header(state, onBack)

            Text(
                text = "Choose when your food arrives. The kitchen starts cooking so it is " +
                    "ready for the window — not hours before.",
                style = MaterialTheme.typography.bodyMedium,
                color = CustomerPalette.inkSoft,
            )

            when (state.phase) {
                SchedulePhase.PLANNED -> ConfirmedCard(state, onAsSoonAsPossible)
                else -> {
                    DayGroups(state, onChoose)
                    SummaryBar(state)
                    state.error?.let { ErrorLine(it, onDismissError) }
                    ConfirmButton(state, onConfirm)
                    if (state.isScheduled) {
                        TextButton(onClick = onAsSoonAsPossible) {
                            Text(
                                text = "Back to as soon as possible",
                                color = CustomerPalette.inkSoft,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Header(state: ScheduleUiState, onBack: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column {
            Text(
                text = "Delivery window",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
                color = CustomerPalette.ink,
            )
            Text(
                text = "Bookings open ${ScheduleSlot.MAX_DAYS} days ahead.",
                style = MaterialTheme.typography.bodySmall,
                color = CustomerPalette.inkFaint,
            )
        }
        TextButton(onClick = onBack) { Text("Close", color = CustomerPalette.role) }
    }
}

/** One day per block: the day, then its three windows as rows. */
@Composable
private fun DayGroups(state: ScheduleUiState, onChoose: (ScheduleSlot.Slot) -> Unit) {
    val days = state.slots.groupBy { it.dayOffset }.toSortedMap()
    days.forEach { (offset, slots) ->
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                text = heading(slots.first(), offset),
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                color = CustomerPalette.inkSoft,
            )
            slots.forEach { slot ->
                SlotRow(
                    slot = slot,
                    selected = state.chosenOrPreferred?.let {
                        it.startsAtMillis == slot.startsAtMillis
                    } == true,
                    recommended = state.preferred?.startsAtMillis == slot.startsAtMillis,
                    onClick = { onChoose(slot) },
                )
            }
        }
    }
}

/** The day label as the rows already spell it: "Today", "Tomorrow", "Sat 12 Dec". */
private fun heading(slot: ScheduleSlot.Slot, offset: Int): String {
    if (offset == 0) return "Today"
    if (offset == 1) return "Tomorrow"
    // `label()` already chose this word from the same offset; take the first segment of it so
    // the heading and the row beneath cannot disagree about which day it is.
    return slot.label().substringBefore(" · ")
}

@Composable
private fun SlotRow(
    slot: ScheduleSlot.Slot,
    selected: Boolean,
    recommended: Boolean,
    onClick: () -> Unit,
) {
    val enabled = slot.available
    val border = when {
        selected -> CustomerPalette.role
        enabled -> CustomerPalette.line
        else -> CustomerPalette.surfaceSunken
    }
    val background = when {
        selected -> CustomerPalette.surfaceAlt
        enabled -> CustomerPalette.surfaceAlt
        else -> CustomerPalette.surfaceSunken
    }
    val ink = if (enabled) CustomerPalette.ink else CustomerPalette.inkFaint

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .border(if (selected) 2.dp else 1.dp, border, RoundedCornerShape(12.dp))
            .background(background, RoundedCornerShape(12.dp))
            .clickable(enabled = enabled, onClick = onClick)
            .semantics {
                contentDescription = "${slot.segment.label}, ${slot.window()}"
                // A disabled window's reason is read by a screen reader, not only seen: the
                // colour difference alone is not an explanation.
                if (!enabled && slot.note != null) stateDescription = slot.note
                if (selected) stateDescription = "Chosen"
            }
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "${slot.segment.label} · ${slot.window()}",
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                color = ink,
            )
            val note = slot.note ?: if (recommended && enabled) "Earliest available" else null
            if (note != null) {
                Text(
                    text = note,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (enabled) CustomerPalette.ok else CustomerPalette.warningInk,
                )
            }
        }
        if (selected) {
            Text(
                text = "✓",
                style = MaterialTheme.typography.titleMedium,
                color = CustomerPalette.role,
            )
        }
    }
}

@Composable
private fun SummaryBar(state: ScheduleUiState) {
    val summary = state.summary
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            text = summary ?: state.blocker.orEmpty(),
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.Medium,
            color = if (summary != null) CustomerPalette.ink else CustomerPalette.inkSoft,
        )
        // The quote is a promise about the kitchen, so say when the kitchen starts. The
        // number is the same lead the picker used; this line makes it visible rather than
        // leaving it as an invisible rule that refuses the row a customer wanted.
        state.chosenOrPreferred?.let { slot ->
            Text(
                text = "The kitchen needs ${ScheduleSlot.LEAD_MS / ScheduleSlot.HOUR_MS} hours' " +
                    "notice, so earlier windows may be closed.",
                style = MaterialTheme.typography.bodySmall,
                color = CustomerPalette.inkFaint,
            )
        }
    }
}

@Composable
private fun ErrorLine(message: String, onDismiss: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(CustomerPalette.dangerBg, RoundedCornerShape(10.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(
            text = message,
            style = MaterialTheme.typography.bodyMedium,
            color = CustomerPalette.danger,
            modifier = Modifier.weight(1f),
        )
        TextButton(onClick = onDismiss) { Text("OK", color = CustomerPalette.danger) }
    }
}

@Composable
private fun ConfirmButton(state: ScheduleUiState, onConfirm: () -> Unit) {
    val sending = state.phase == SchedulePhase.SENDING
    Button(
        onClick = onConfirm,
        enabled = state.canConfirm,
        modifier = Modifier.fillMaxWidth(),
        colors = ButtonDefaults.buttonColors(
            containerColor = CustomerPalette.role,
            contentColor = CustomerPalette.surfaceAlt,
            disabledContainerColor = CustomerPalette.lineStrong,
            disabledContentColor = CustomerPalette.surfaceAlt,
        ),
        shape = RoundedCornerShape(12.dp),
    ) {
        Text(
            text = when {
                sending -> "Booking your window…"
                else -> "Book this window"
            },
            modifier = Modifier.padding(vertical = 6.dp),
            fontWeight = FontWeight.SemiBold,
        )
    }
}

@Composable
private fun ConfirmedCard(state: ScheduleUiState, onAsSoonAsPossible: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(CustomerPalette.surfaceAlt, RoundedCornerShape(14.dp))
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            text = state.confirmation.orEmpty(),
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = FontWeight.Medium,
            color = CustomerPalette.ink,
        )
        Text(
            text = "You can move the window until the kitchen starts cooking.",
            style = MaterialTheme.typography.bodySmall,
            color = CustomerPalette.inkSoft,
        )
        Spacer(Modifier.height(4.dp))
        TextButton(onClick = onAsSoonAsPossible) {
            Text("Back to as soon as possible", color = CustomerPalette.role)
        }
    }
}
