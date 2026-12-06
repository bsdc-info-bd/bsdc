package bd.info.undal.app.vendor.profile

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import bd.info.undal.app.core.Hours
import bd.info.undal.app.ui.theme.VendorPalette
import bd.info.undal.app.ui.theme.VendorType

/**
 * V6 — the store profile and the hours editor, with V1's KYC status above it.
 *
 * The verdict is the point of this screen: **"3 of 5 days long enough"** appears while
 * the vendor types, in the same warning colours as the accept bar, and the Save button
 * is never disabled by it — a vendor may always save a phone number. What the verdict
 * *does* control is [ProfileState.canGoLive], the sentence that says whether the shop
 * can be live, so "not approved yet" is never a mystery.
 */
@Composable
fun ProfileScreen(
    state: ProfileState,
    onToggleDay: (String) -> Unit,
    onStep: (String, Boolean, Int) -> Unit,
    onApplyToAll: (String) -> Unit,
    onSave: () -> Unit,
    onRefresh: () -> Unit,
    onDismissMessage: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxSize().background(VendorPalette.surface)) {
        Surface(color = VendorPalette.role, contentColor = Color.White) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        state.store?.name ?: "Your store",
                        fontWeight = FontWeight.Bold,
                        style = MaterialTheme.typography.titleMedium,
                    )
                    Text(
                        state.statusLine,
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White.copy(alpha = 0.78f),
                    )
                }
                TextButton(onClick = onRefresh) { Text("Refresh", color = Color.White) }
            }
        }

        if (state.message != null) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .padding(top = 12.dp)
                    .background(VendorPalette.warningBg, RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    state.message,
                    color = VendorPalette.warningInk,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onDismissMessage) { Text("OK", color = VendorPalette.warningInk) }
            }
        }

        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
        ) {
            KycCard(state.kyc)
            Spacer(Modifier.height(16.dp))
            HoursCard(state, onToggleDay, onStep, onApplyToAll)
            Spacer(Modifier.height(16.dp))
            SaveBar(state, onSave)
        }
    }
}

/**
 * V1's KYC status, in the four states a vendor actually experiences.
 *
 * "Rejected" carries the admin's reason verbatim: a vendor who is told only "rejected"
 * resubmits the same document, which wastes a day for both sides.
 */
@Composable
private fun KycCard(kyc: KycSummary?) {
    val tone = when (kyc?.status) {
        "approved" -> VendorPalette.ok
        "rejected" -> VendorPalette.danger
        else -> VendorPalette.inkSoft
    }
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = VendorPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Verification", style = MaterialTheme.typography.labelMedium, color = VendorPalette.inkSoft)
                Spacer(Modifier.height(2.dp))
                Text(
                    kyc?.line ?: "Not submitted yet",
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = tone,
                )
            }
            Text(
                when (kyc?.status) {
                    "approved" -> "✓"
                    "rejected" -> "!"
                    "pending" -> "…"
                    else -> "→"
                },
                style = VendorType.countdown,
                color = tone,
            )
        }
    }
}

@Composable
private fun HoursCard(
    state: ProfileState,
    onToggleDay: (String) -> Unit,
    onStep: (String, Boolean, Int) -> Unit,
    onApplyToAll: (String) -> Unit,
) {
    val verdict = state.verdict
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = VendorPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp)) {
            Text("Opening hours", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(2.dp))
            Text(
                "A shop needs at least 4 open hours on 5 days to be live.",
                style = MaterialTheme.typography.bodySmall,
                color = VendorPalette.inkSoft,
            )
            Spacer(Modifier.height(12.dp))

            // The verdict, live, in the warning pair — never a red box with a tick in it.
            Row(
                Modifier
                    .fillMaxWidth()
                    .background(
                        if (verdict.valid) VendorPalette.surface else VendorPalette.warningBg,
                        RoundedCornerShape(8.dp),
                    )
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    verdict.summary,
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.SemiBold,
                    color = if (verdict.valid) VendorPalette.ok else VendorPalette.warningInk,
                )
            }

            Spacer(Modifier.height(8.dp))

            for (day in Hours.DAYS) {
                val hours = state.week[day] ?: continue
                DayRow(
                    day = day,
                    hours = hours,
                    onToggle = { onToggleDay(day) },
                    onStep = { closing, delta -> onStep(day, closing, delta) },
                    onApplyToAll = { onApplyToAll(day) },
                )
            }
        }
    }
}

/**
 * One day: a switch, then two clock steppers.
 *
 * The steppers are 15 minutes at a time — a vendor sets hours in quarter hours, and a
 * one-minute step makes 22:00 six taps away. The value itself is drawn in monospace so
 * a column of times lines up and 10:15 does not read as 10:45 across a counter.
 */
@Composable
private fun DayRow(
    day: String,
    hours: Hours.Day,
    onToggle: () -> Unit,
    onStep: (Boolean, Int) -> Unit,
    onApplyToAll: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                Hours.label(day),
                style = MaterialTheme.typography.bodyMedium,
                color = if (hours.open) VendorPalette.ink else VendorPalette.inkSoft,
            )
            if (hours.open) {
                Text(
                    "${hours.from} – ${hours.to}",
                    style = VendorType.price,
                    color = VendorPalette.ink,
                )
            } else {
                Text("Closed", style = MaterialTheme.typography.labelSmall, color = VendorPalette.inkSoft)
            }
        }

        if (hours.open) {
            StepButton("−", { onStep(true, -STEP_MINUTES) })
            StepButton("+", { onStep(true, STEP_MINUTES) })
            Spacer(Modifier.size(4.dp))
            StepButton("◷", { onStep(false, STEP_MINUTES) })
            TextButton(onClick = onApplyToAll, modifier = Modifier.width(40.dp).height(32.dp)) {
                Text("↧", color = VendorPalette.role, fontSize = 15.sp)
            }
        }

        Switch(
            checked = hours.open,
            onCheckedChange = { onToggle() },
            colors = SwitchDefaults.colors(
                checkedThumbColor = Color.White,
                checkedTrackColor = VendorPalette.role,
                uncheckedTrackColor = VendorPalette.neutral,
            ),
        )
    }
}

@Composable
private fun StepButton(label: String, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        modifier = Modifier.width(38.dp).height(32.dp),
        contentPadding = PaddingValues(0.dp),
    ) {
        Text(label, fontSize = 14.sp, color = VendorPalette.ink)
    }
}

private const val STEP_MINUTES = 15

@Composable
private fun SaveBar(state: ProfileState, onSave: () -> Unit) {
    Column {
        if (!state.canGoLive) {
            Text(
                "You can save now, but the shop stays offline until the hours clear the rule.",
                style = MaterialTheme.typography.bodySmall,
                color = VendorPalette.warningInk,
            )
            Spacer(Modifier.height(6.dp))
        }
        Button(
            onClick = onSave,
            enabled = state.dirty && !state.saving,
            colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role),
            modifier = Modifier.fillMaxWidth().height(50.dp),
        ) {
            Text(
                when {
                    state.saving -> "Saving…"
                    state.dirty -> "Save hours"
                    else -> "Saved"
                },
                fontWeight = FontWeight.Bold,
            )
        }
    }
}
