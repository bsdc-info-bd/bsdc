package bd.info.undal.app.vendor.board

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import bd.info.undal.app.core.Duration
import bd.info.undal.app.ui.theme.VendorPalette
import bd.info.undal.app.ui.theme.VendorType

/**
 * V4 — the prep-time sheet.
 *
 * The brief asks for three things and this sheet is exactly those three:
 *
 *  1. **A suggestion with its reason** — "32 min · 5 items", not a bare number.
 *  2. **A `+`/`−` control that steps one minute**, disabled at the server's bounds, with
 *     the minutes the customer will be shown written out (`about 32 min`) because
 *     "32" alone is ambiguous between promise and estimate.
 *  3. **One confirm.** The sheet's button says *what will happen*: "Start · 32 min".
 *
 * The number is 40 pt monospace: a cook reads it at arm's length with one hand, and a
 * proportional font makes 31 and 37 look alike at that size.
 */
// `ModalBottomSheet` is still marked experimental in Material3 1.3.x. Opting in at the
// one call site is deliberate: a sheet is the right control here (the order stays
// visible behind it), and an opt-in that lives beside the usage is one a reviewer sees.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PrepSheet(
    state: PrepState,
    orderNumber: String,
    onStep: (Int) -> Unit,
    onReset: () -> Unit,
    onRetry: () -> Unit,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 28.dp)) {
            Text(
                "How long will $orderNumber take?",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                "The customer sees this number and the rider is timed against it.",
                style = MaterialTheme.typography.bodySmall,
                color = VendorPalette.inkSoft,
            )

            Spacer(Modifier.height(20.dp))

            if (state.loading) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
                    CircularProgressIndicator(Modifier.size(24.dp), color = VendorPalette.role, strokeWidth = 2.dp)
                }
                Spacer(Modifier.height(20.dp))
            }

            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedButton(
                    onClick = { onStep(-1) },
                    enabled = state.canDecrease,
                    modifier = Modifier.size(64.dp),
                    shape = RoundedCornerShape(32.dp),
                ) {
                    Text("−", fontSize = 26.sp, color = VendorPalette.ink)
                }

                Column(
                    Modifier.padding(horizontal = 28.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("${state.minutes}", style = VendorType.money.copy(fontSize = 40.sp))
                    Text(
                        "min",
                        style = MaterialTheme.typography.labelMedium,
                        color = VendorPalette.inkSoft,
                    )
                }

                OutlinedButton(
                    onClick = { onStep(1) },
                    enabled = state.canIncrease,
                    modifier = Modifier.size(64.dp),
                    shape = RoundedCornerShape(32.dp),
                ) {
                    Text("+", fontSize = 26.sp, color = VendorPalette.ink)
                }
            }

            Spacer(Modifier.height(16.dp))

            // The reason, and the sentence the customer will read.
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(VendorPalette.warningBg, RoundedCornerShape(10.dp))
                    .padding(12.dp),
            ) {
                Text(state.rationale, color = VendorPalette.warningInk, style = MaterialTheme.typography.bodySmall)
                Spacer(Modifier.height(4.dp))
                Text(
                    "The customer will see “about ${Duration.hoursMinutes(state.minutes)}”.",
                    color = VendorPalette.warningInk,
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.SemiBold,
                )
            }

            if (state.changed) {
                Spacer(Modifier.height(8.dp))
                TextButton(onClick = onReset) {
                    Text("Back to the suggested ${state.suggested} min", color = VendorPalette.role)
                }
            }

            if (state.message != null) {
                Spacer(Modifier.height(8.dp))
                Text(state.message, color = VendorPalette.danger, style = MaterialTheme.typography.bodySmall)
            }

            if (!state.loading && !state.available) {
                TextButton(onClick = onRetry) { Text("Retry suggestion") }
            }
            Spacer(Modifier.height(20.dp))

            Button(
                onClick = onConfirm,
                enabled = state.available && !state.loading && !state.stepping,
                colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role),
                modifier = Modifier.fillMaxWidth().height(52.dp),
            ) {
                Text(
                    "Start · ${state.minutes} min",
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                )
            }

            Spacer(Modifier.height(6.dp))
            Text(
                "The timer starts when you tap this, not when the order arrived.",
                style = MaterialTheme.typography.labelSmall,
                color = VendorPalette.inkSoft,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}
