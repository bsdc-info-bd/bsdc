package bd.info.undal.app.rider.onboard

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.DocumentField
import bd.info.undal.app.core.OnboardingStep
import bd.info.undal.app.core.RiderPath
import bd.info.undal.app.ui.theme.RiderPalette

/**
 * R0 — the rider's onboarding, R44f (`0198`).
 *
 * The screen is four blocks and shows only the ones the current step needs:
 *
 *  1. **Where you are** — the step's name and, when the form is the current step, a bar.
 *  2. **The bike and the area** — asked first because the *documents depend on the vehicle*: a
 *     bicycle rider is not asked for a tax token. This is the one ordering decision on the
 *     screen and it is why the first step is "How you will ride" rather than "Your details".
 *  3. **The documents, one at a time.** The field being asked for is expanded; the rest are
 *     rows with a state. Four empty upload boxes at once is how a form gets abandoned.
 *  4. **The one button.** Its label is the state ("Sending…", "Send again") and it is disabled
 *     with a reason rather than silently doing nothing.
 *
 * A rejection does not clear the form: the reason is at the top in the operator's own words,
 * and only the flagged document has to be replaced.
 */
@Composable
fun RiderOnboardingScreen(
    state: RiderOnboardingState,
    onVehicle: (String) -> Unit,
    onArea: (String) -> Unit,
    onRadius: (Float) -> Unit,
    onHours: (Int) -> Unit,
    onPick: (DocumentField) -> Unit,
    onClear: (DocumentField) -> Unit,
    onSaveDetails: () -> Unit,
    onSubmit: () -> Unit,
    onStartRiding: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(RiderPalette.surface)
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
    ) {
        Text(state.title, style = MaterialTheme.typography.headlineSmall, color = RiderPalette.ink)
        Spacer(Modifier.height(6.dp))
        Text(state.statusLine, style = MaterialTheme.typography.bodyMedium, color = RiderPalette.inkSoft)

        state.message?.let { message ->
            Spacer(Modifier.height(12.dp))
            Surface(shape = RoundedCornerShape(10.dp), color = RiderPalette.surfaceAlt) {
                Text(
                    message,
                    modifier = Modifier.padding(12.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = RiderPalette.ink,
                )
            }
        }

        // The rejection is a notice, not an error: the operator's sentence, in their words.
        state.rejection?.let { notice ->
            Spacer(Modifier.height(12.dp))
            Surface(shape = RoundedCornerShape(10.dp), color = RiderPalette.warningBg) {
                Column(Modifier.padding(14.dp)) {
                    Text(
                        notice.headline,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = RiderPalette.warningInk,
                    )
                    Text(
                        notice.reason,
                        style = MaterialTheme.typography.bodySmall,
                        color = RiderPalette.warningInk,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        notice.action,
                        style = MaterialTheme.typography.bodySmall,
                        color = RiderPalette.inkSoft,
                    )
                }
            }
        }

        Spacer(Modifier.height(20.dp))

        when (state.step) {
            OnboardingStep.START, OnboardingStep.DETAILS -> DetailsBlock(
                state = state,
                onVehicle = onVehicle,
                onArea = onArea,
                onRadius = onRadius,
                onHours = onHours,
                onSave = onSaveDetails,
            )

            OnboardingStep.DOCUMENTS, OnboardingStep.REVIEW -> DocumentsBlock(
                state = state,
                onPick = onPick,
                onClear = onClear,
                onSubmit = onSubmit,
            )

            OnboardingStep.DONE -> Surface(
                shape = RoundedCornerShape(12.dp),
                color = RiderPalette.surfaceAlt,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(Modifier.padding(16.dp)) {
                    Text(
                        state.onboarding.application?.planLine ?: "",
                        style = MaterialTheme.typography.titleMedium,
                        color = RiderPalette.ink,
                    )
                    Text(
                        "You will appear to dispatch when you go on shift.",
                        style = MaterialTheme.typography.bodySmall,
                        color = RiderPalette.inkSoft,
                    )
                }
            }
        }

        // Approval and onboarding are two states, so the button is on both — a person who is
        // approved but not yet onboarded still cannot take an order.
        if (state.phase == OnboardPhase.APPROVED || state.phase == OnboardPhase.READY) {
            Spacer(Modifier.height(20.dp))
            Button(
                onClick = onStartRiding,
                enabled = state.phase != OnboardPhase.READY,
                modifier = Modifier.fillMaxWidth().height(52.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
            ) {
                Text(if (state.phase == OnboardPhase.READY) "Set up" else "Start riding")
            }
        }

        if (state.busy) {
            Spacer(Modifier.height(16.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(
                    modifier = Modifier.width(18.dp).height(18.dp),
                    strokeWidth = 2.dp,
                    color = RiderPalette.role,
                )
                Spacer(Modifier.width(10.dp))
                Text("Working…", style = MaterialTheme.typography.bodySmall, color = RiderPalette.inkSoft)
            }
        }
    }
}

@Composable
private fun DetailsBlock(
    state: RiderOnboardingState,
    onVehicle: (String) -> Unit,
    onArea: (String) -> Unit,
    onRadius: (Float) -> Unit,
    onHours: (Int) -> Unit,
    onSave: () -> Unit,
) {
    Text("How you will ride", style = MaterialTheme.typography.titleMedium, color = RiderPalette.ink)
    Spacer(Modifier.height(8.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        VehicleChoice("Motorbike", state.vehicle == "motorbike") { onVehicle("motorbike") }
        VehicleChoice("Bicycle", state.vehicle == "bicycle") { onVehicle("bicycle") }
    }

    Spacer(Modifier.height(16.dp))
    OutlinedTextField(
        value = state.area,
        onValueChange = onArea,
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
        label = { Text("The area you will ride in") },
        placeholder = { Text("Zindabazar, Sylhet") },
        shape = RoundedCornerShape(10.dp),
        isError = state.area.isBlank(),
    )

    Spacer(Modifier.height(16.dp))
    // The radius and the hours are the two numbers the dispatch engine actually uses: a rider
    // who said 2 km will never be offered an order 6 km away, and a rider who said 5 hours a
    // week is not put on a Friday-night shift they did not agree to.
    Text(
        "How far you will ride: ${state.radiusKm.toInt()} km",
        style = MaterialTheme.typography.bodyMedium,
        color = RiderPalette.ink,
    )
    Slider(
        value = state.radiusKm,
        onValueChange = onRadius,
        valueRange = RiderPath.RADIUS_MIN..RiderPath.RADIUS_MAX,
    )
    Text(
        "Hours a week: ${state.hoursPerWeek}",
        style = MaterialTheme.typography.bodyMedium,
        color = RiderPalette.ink,
    )
    Slider(
        value = state.hoursPerWeek.toFloat(),
        onValueChange = { onHours(it.toInt()) },
        valueRange = 0f..RiderPath.HOURS_MAX.toFloat(),
    )

    Spacer(Modifier.height(16.dp))
    Button(
        onClick = onSave,
        enabled = state.area.isNotBlank() && !state.busy,
        modifier = Modifier.fillMaxWidth().height(50.dp),
        shape = RoundedCornerShape(12.dp),
        colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
    ) {
        Text("Next: your documents")
    }
}

@Composable
private fun VehicleChoice(label: String, selected: Boolean, onClick: () -> Unit) {
    if (selected) {
        Button(
            onClick = onClick,
            shape = RoundedCornerShape(10.dp),
            colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
        ) {
            Text(label)
        }
    } else {
        OutlinedButton(onClick = onClick, shape = RoundedCornerShape(10.dp)) {
            Text(label, color = RiderPalette.ink)
        }
    }
}

@Composable
private fun DocumentsBlock(
    state: RiderOnboardingState,
    onPick: (DocumentField) -> Unit,
    onClear: (DocumentField) -> Unit,
    onSubmit: () -> Unit,
) {
    if (state.requirements == null) {
        Text(
            "Tell us how you will ride first, so we know which documents to ask for.",
            style = MaterialTheme.typography.bodyMedium,
            color = RiderPalette.inkSoft,
        )
        return
    }

    Text(state.progressLine, style = MaterialTheme.typography.bodyMedium, color = RiderPalette.ink)
    Spacer(Modifier.height(8.dp))
    LinearProgressIndicator(
        progress = { state.percent / 100f },
        modifier = Modifier.fillMaxWidth().height(6.dp),
        color = RiderPalette.role,
        trackColor = RiderPalette.neutral,
    )

    Spacer(Modifier.height(16.dp))
    state.documentRows.forEach { row ->
        DocumentRowView(row, onPick = onPick, onClear = onClear)
    }

    // The note is the only free-text field, and it exists because the reviewer needs a place to
    // be told "the licence is in my old name" — a sentence that saves a rejection.
    Spacer(Modifier.height(12.dp))
    Text(
        state.requirements?.note ?: "",
        style = MaterialTheme.typography.bodySmall,
        color = RiderPalette.inkSoft,
    )

    Spacer(Modifier.height(20.dp))
    Button(
        onClick = onSubmit,
        enabled = state.canSubmit,
        modifier = Modifier.fillMaxWidth().height(52.dp),
        shape = RoundedCornerShape(12.dp),
        colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.role),
    ) {
        Text(state.submitLabel)
    }
    if (!state.canSubmit) {
        Spacer(Modifier.height(6.dp))
        Text(
            when {
                state.phase == OnboardPhase.REVIEW -> "This is with support. You will hear within two working days."
                state.missing > 0 -> "${state.missing} document${if (state.missing == 1) "" else "s"} still to add."
                else -> state.progressLine
            },
            style = MaterialTheme.typography.bodySmall,
            color = RiderPalette.inkSoft,
        )
    }
}

@Composable
private fun DocumentRowView(
    row: RiderOnboardingState.DocumentRow,
    onPick: (DocumentField) -> Unit,
    onClear: (DocumentField) -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (row.asking) RiderPalette.surfaceAlt else RiderPalette.surface,
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Row(
            Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        row.label.replaceFirstChar { it.uppercase() },
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = if (row.done) RiderPalette.ok else RiderPalette.ink,
                    )
                    if (!row.required) {
                        Spacer(Modifier.width(6.dp))
                        Text(
                            "optional",
                            style = MaterialTheme.typography.labelSmall,
                            color = RiderPalette.inkSoft,
                        )
                    }
                }
                Text(
                    row.detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (row.state is bd.info.undal.app.core.UploadState.Failed) {
                        RiderPalette.danger
                    } else {
                        RiderPalette.inkSoft
                    },
                )
            }
            if (row.done) {
                TextButton(onClick = { onClear(row.field) }) {
                    Text("Replace", color = RiderPalette.role)
                }
            } else {
                TextButton(onClick = { onPick(row.field) }) {
                    Text("Add", color = RiderPalette.role)
                }
            }
        }
    }
}
