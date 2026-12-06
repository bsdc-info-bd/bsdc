package bd.info.undal.app.vendor.board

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
import bd.info.undal.app.core.PrepClock
import bd.info.undal.app.vendor.data.LateOrderDto
import bd.info.undal.app.ui.theme.VendorPalette

/**
 * V9 — the bump sheet, and the clock strip above the board.
 *
 * ### The strip
 *
 * A kitchen does not need a dashboard; it needs to know, at a glance, whether anyone is
 * waiting too long. The strip is one sentence and one number, and it is absent entirely when
 * nothing is cooking — an empty red row reading "0 late" trains a cook to ignore red.
 *
 * ### The sheet
 *
 * Four things, in the order a cook needs them while holding a phone in one hand:
 *
 *  1. **The proposed time**, as a stepper, seeded at "what would make it on time".
 *  2. **The customer's preview** — "The customer will see 45 minutes" — so the cook is never
 *     changing a number without seeing whose number it is.
 *  3. **The reason**, required, with the counter. This is what the customer reads.
 *  4. **The cap**, stated before the button: "2 of 3 changes left". A disabled button with no
 *     explanation is the thing this sheet exists to avoid.
 *
 * The success state replaces the form with the server's sentence and a *Done* button, because
 * a bump is a single act: leaving the form live invites a second tap that the cap refuses.
 */
@Composable
fun ClockStrip(
    state: ClockState,
    onOrderTap: (LateOrderDto) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (state.orders.isEmpty() && state.message == null) {
        Surface(color = VendorPalette.surfaceAlt, modifier = modifier.fillMaxWidth()) {
            Text(
                PrepClock.boardLine(0, 0),
                style = MaterialTheme.typography.bodyMedium,
                color = VendorPalette.inkSoft,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            )
        }
        return
    }

    Surface(
        color = if (state.hasLate) VendorPalette.warningBg else VendorPalette.surfaceAlt,
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
            Text(
                state.line,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = if (state.hasLate) FontWeight.SemiBold else FontWeight.Normal,
                color = if (state.hasLate) VendorPalette.warningInk else VendorPalette.inkSoft,
            )
            state.orders.take(3).forEach { order ->
                Row(
                    modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        PrepClock.chip(order.minutesLate),
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = if (order.minutesLate > 0) {
                            VendorPalette.danger
                        } else {
                            VendorPalette.inkSoft
                        },
                    )
                    Spacer(Modifier.padding(horizontal = 4.dp))
                    Text(
                        "${order.prepMinutes} min promised · ${order.minutesElapsed} elapsed",
                        style = MaterialTheme.typography.labelMedium,
                        color = VendorPalette.inkSoft,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = { onOrderTap(order) }) {
                        Text(
                            if (PrepClock.canBump(order.status, order.bumps)) "Change time" else "Held",
                            color = VendorPalette.role,
                            style = MaterialTheme.typography.labelLarge,
                        )
                    }
                }
            }
            state.message?.let { message ->
                Text(
                    message,
                    style = MaterialTheme.typography.labelMedium,
                    color = VendorPalette.danger,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }
        }
    }
}

@Composable
fun PrepBumpSheet(
    state: ClockState,
    onMinutes: (Int) -> Unit,
    onReason: (String) -> Unit,
    onSend: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val sheet = state.sheet
    if (!sheet.visible) return

    Surface(
        color = VendorPalette.surfaceAlt,
        shape = RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(
            Modifier
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (sheet.confirmation != null) "The time is changed" else "Tell the customer",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = VendorPalette.ink,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onClose) {
                    Text("Close", color = VendorPalette.role)
                }
            }

            val confirmation = sheet.confirmation
            if (confirmation != null) {
                Surface(
                    color = VendorPalette.surface,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        confirmation,
                        style = MaterialTheme.typography.bodyMedium,
                        color = VendorPalette.ink,
                        modifier = Modifier.padding(14.dp),
                    )
                }
                Button(
                    onClick = onClose,
                    colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("Done", color = VendorPalette.surfaceAlt)
                }
                return@Column
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Promised now: ${sheet.currentMinutes} minutes",
                    style = MaterialTheme.typography.bodyMedium,
                    color = VendorPalette.inkSoft,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    "${PrepClock.MAX_BUMPS - sheet.bumpsUsed} of ${PrepClock.MAX_BUMPS} changes left",
                    style = MaterialTheme.typography.labelMedium,
                    color = VendorPalette.inkSoft,
                )
            }

            Stepper(
                minutes = sheet.minutes,
                canDecrease = sheet.minutes > PrepClock.ALLOWED_MINUTES.first,
                canIncrease = sheet.minutes < PrepClock.ALLOWED_MINUTES.last,
                onChange = onMinutes,
            )

            Text(
                sheet.preview,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                color = VendorPalette.ink,
            )
            if (sheet.minutes - sheet.currentMinutes >= state.notifyFrom) {
                Text(
                    "Because this moves by ${state.notifyFrom} minutes or more, the customer is messaged automatically.",
                    style = MaterialTheme.typography.labelMedium,
                    color = VendorPalette.role,
                )
            }

            OutlinedTextField(
                value = sheet.reason,
                onValueChange = onReason,
                singleLine = false,
                label = { Text("Why it is taking longer") },
                supportingText = {
                    Text(
                        "${sheet.reason.length}/300 — the customer reads this.",
                        style = MaterialTheme.typography.labelSmall,
                    )
                },
                isError = sheet.reason.isNotBlank() && sheet.problem.isNotBlank(),
                modifier = Modifier.fillMaxWidth(),
            )

            if (sheet.problem.isNotBlank()) {
                Text(
                    sheet.problem,
                    style = MaterialTheme.typography.labelMedium,
                    color = VendorPalette.danger,
                )
            }
            val blocked = sheet.blockedReason
            if (blocked.isNotBlank()) {
                Text(blocked, style = MaterialTheme.typography.labelMedium, color = VendorPalette.danger)
            }

            Spacer(Modifier.height(2.dp))
            Button(
                onClick = onSend,
                enabled = sheet.canSend && blocked.isBlank(),
                colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(if (sheet.sending) "Saving…" else "Tell the customer", color = VendorPalette.surfaceAlt)
            }
            OutlinedButton(onClick = onClose, modifier = Modifier.fillMaxWidth()) {
                Text("Cancel", color = VendorPalette.role)
            }
        }
    }
}

/**
 * The time stepper.
 *
 * Five-minute steps, because a kitchen that is late is not late by one minute, and a stepper
 * that moves in single minutes is forty taps away from the useful number. The bounds are the
 * database's (`1..200`), mirrored in `PrepClock.ALLOWED_MINUTES`.
 */
@Composable
private fun Stepper(
    minutes: Int,
    canDecrease: Boolean,
    canIncrease: Boolean,
    onChange: (Int) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OutlinedButton(
            onClick = { onChange((minutes - 5).coerceAtLeast(PrepClock.ALLOWED_MINUTES.first)) },
            enabled = canDecrease,
        ) { Text("−5") }
        Text(
            "$minutes minutes",
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            color = VendorPalette.ink,
            modifier = Modifier.weight(1f),
        )
        OutlinedButton(
            onClick = { onChange((minutes + 5).coerceAtMost(PrepClock.ALLOWED_MINUTES.last)) },
            enabled = canIncrease,
        ) { Text("+5") }
    }
}
