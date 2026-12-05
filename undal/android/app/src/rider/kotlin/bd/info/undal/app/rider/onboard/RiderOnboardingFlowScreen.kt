package bd.info.undal.app.rider.onboard

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import bd.info.undal.app.core.FlowStepKind
import bd.info.undal.app.core.RiderJourney
import bd.info.undal.app.ui.theme.RiderPalette

/**
 * The rider's twenty screens — R45, `0201`.
 *
 * One composable, and a `when` over the current screen's *kind* rather than twenty functions
 * that each re-implement the header, the progress bar and the two buttons. The header, the
 * bar and the buttons are the contract between the screens; the body is the only part that
 * changes, and it changes by kind — a `FORM` renders fields, a `MAP` renders the pin, an
 * `INFO` renders a paragraph.
 *
 * Four decisions worth naming:
 *
 *   1. **The cash screen covers everything.** When [RiderFlowState.cashBlocked] is true this
 *      screen renders the fixed cash panel and nothing else — the brief's rule is that the
 *      screen does not go away until the payment is matched, so there is nothing beside it to
 *      tap.
 *   2. **The button always has a reason when it is disabled.** A disabled "Next" with no
 *      sentence is a bug report; the line under it says what is missing.
 *   3. **The progress bar is the server's percentage**, not the screen index: six of the twenty
 *      screens are information, and a bar that moved for reading a paragraph would be a lie.
 *   4. **The information screens carry one fact each.** They are the answers to the six
 *      questions riders actually call about — the phone, the face check, payday, the cash rule,
 *      the wait, the decision — and each is one heading and one paragraph, in the server's or
 *      the platform's own words.
 */
@Composable
fun RiderOnboardingFlowScreen(
    state: RiderFlowState,
    onForward: () -> Unit,
    onBack: () -> Unit,
    onDisplayName: (String) -> Unit,
    onLegalName: (String) -> Unit,
    onPhone: (String) -> Unit,
    onEmail: (String) -> Unit,
    onVehicle: (String) -> Unit,
    onArea: (String) -> Unit,
    onRadius: (Float) -> Unit,
    onHours: (Int) -> Unit,
    onPayoutMethod: (String) -> Unit,
    onPayoutName: (String) -> Unit,
    onPayoutNumber: (String) -> Unit,
    onAddress: (String) -> Unit,
    onPinPreview: (Double, Double) -> Unit,
    onSavePin: () -> Unit,
    onSaveProfile: () -> Unit,
    onSaveDevice: () -> Unit,
    onAcceptAgreement: () -> Unit,
    onSubmit: () -> Unit,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (state.cashBlocked) {
        CashGatePanel(state = state, onRefresh = onRefresh, modifier = modifier)
        return
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(RiderPalette.surface)
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
    ) {
        ProgressHeader(state = state)
        Spacer(Modifier.height(18.dp))

        state.message?.let { message ->
            Surface(shape = RoundedCornerShape(10.dp), color = RiderPalette.surfaceAlt) {
                Text(
                    text = message,
                    style = MaterialTheme.typography.bodyMedium,
                    color = RiderPalette.ink,
                    modifier = Modifier.padding(12.dp),
                )
            }
            Spacer(Modifier.height(14.dp))
        }

        when (state.step?.kind) {
            FlowStepKind.INFO -> InfoBody(state = state)
            FlowStepKind.CHOICE -> VehicleBody(state = state, onVehicle = onVehicle)
            FlowStepKind.FORM -> FormBody(
                state = state,
                onDisplayName = onDisplayName,
                onLegalName = onLegalName,
                onPhone = onPhone,
                onEmail = onEmail,
                onArea = onArea,
                onRadius = onRadius,
                onHours = onHours,
                onPayoutMethod = onPayoutMethod,
                onPayoutName = onPayoutName,
                onPayoutNumber = onPayoutNumber,
            )
            FlowStepKind.MAP -> MapBody(
                state = state,
                onAddress = onAddress,
                onPinPreview = onPinPreview,
                onSavePin = onSavePin,
            )
            FlowStepKind.DOCUMENTS -> DocumentsBody(state = state, onSaveProfile = onSaveProfile)
            FlowStepKind.REVIEW -> ReviewBody(
                state = state,
                onAcceptAgreement = onAcceptAgreement,
                onSubmit = onSubmit,
            )
            FlowStepKind.DONE -> DoneBody(state = state, onSubmit = onSubmit)
            FlowStepKind.HOURS, null -> InfoBody(state = state)
        }

        Spacer(Modifier.height(28.dp))
        Buttons(state = state, onForward = onForward, onBack = onBack, onSaveProfile = onSaveProfile, onSaveDevice = onSaveDevice)
        Spacer(Modifier.height(20.dp))

        Text(
            text = "Undal keeps what you save on each screen, so closing the app does not lose it.",
            style = MaterialTheme.typography.bodySmall,
            color = RiderPalette.inkSoft,
        )
    }
}

@Composable
private fun ProgressHeader(state: RiderFlowState) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.fillMaxWidth(0.72f)) {
            Text(
                text = state.screenLabel,
                style = MaterialTheme.typography.labelMedium,
                color = RiderPalette.inkSoft,
            )
            Text(
                text = state.title,
                style = MaterialTheme.typography.headlineSmall,
                color = RiderPalette.ink,
            )
        }
        Column(horizontalAlignment = Alignment.End, modifier = Modifier.fillMaxWidth()) {
            Text(
                text = "${state.percent}%",
                style = MaterialTheme.typography.titleMedium,
                color = RiderPalette.ink,
            )
        }
    }
    Spacer(Modifier.height(10.dp))
    LinearProgressIndicator(
        progress = { state.percent / 100f },
        modifier = Modifier
            .fillMaxWidth()
            .height(6.dp),
        color = RiderPalette.ink,
        trackColor = RiderPalette.neutral,
    )
    Spacer(Modifier.height(10.dp))
    Text(
        text = state.subtitle,
        style = MaterialTheme.typography.bodyMedium,
        color = RiderPalette.inkSoft,
    )
}

@Composable
private fun InfoBody(state: RiderFlowState) {
    val key = state.step?.key
    val body = when (key) {
        "payday", "cash", "cash-rule" -> state.cashRule
        "camera" -> "The selfie is matched to your national ID photo once. After that it only " +
            "confirms you are the person who started the shift."
        "training" -> "A delivery has four steps and the app will not let you skip one: accept, " +
            "collect, deliver, confirm. The customer's full address appears after you accept."
        "waiting" -> "Nothing else is needed from you. If a document is unreadable we call the " +
            "number you gave before we reject anything."
        "decision" -> "If we reject a document, the reason is on this screen and you replace only " +
            "that document. You do not start again."
        else -> "Everything on this screen is a short read. Press next when you have."
    }
    Surface(shape = RoundedCornerShape(14.dp), color = RiderPalette.surfaceAlt) {
        Column(Modifier.padding(16.dp)) {
            Text(body, style = MaterialTheme.typography.bodyLarge, color = RiderPalette.ink)
            if (key == "payday" || key == "cash" || key == "cash-rule") {
                Spacer(Modifier.height(10.dp))
                Text(state.payday, style = MaterialTheme.typography.bodyMedium, color = RiderPalette.inkSoft)
            }
        }
    }
    if (key == "cash-rule") {
        Spacer(Modifier.height(14.dp))
        Surface(shape = RoundedCornerShape(12.dp), color = RiderPalette.warningBg) {
            Text(
                text = "No shift starts while cash is outstanding. That is the only rule on this " +
                    "screen with a lock behind it.",
                style = MaterialTheme.typography.bodyMedium,
                color = RiderPalette.warningInk,
                modifier = Modifier.padding(14.dp),
            )
        }
    }
    Spacer(Modifier.height(14.dp))
    ChecklistStrip(state = state)
}

@Composable
private fun VehicleBody(state: RiderFlowState, onVehicle: (String) -> Unit) {
    ChoiceRow(
        title = "Motorbike",
        detail = "Licence, registration and tax token. The higher earnings.",
        selected = state.vehicle == "motorbike",
        onClick = { onVehicle("motorbike") },
    )
    Spacer(Modifier.height(10.dp))
    ChoiceRow(
        title = "Bicycle",
        detail = "Your own working bicycle and a photo of it. No licence needed.",
        selected = state.vehicle == "bicycle",
        onClick = { onVehicle("bicycle") },
    )
}

@Composable
private fun ChoiceRow(title: String, detail: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = if (selected) RiderPalette.surfaceAlt else RiderPalette.neutral,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = RiderPalette.ink)
            Spacer(Modifier.height(4.dp))
            Text(detail, style = MaterialTheme.typography.bodySmall, color = RiderPalette.inkSoft)
            Spacer(Modifier.height(10.dp))
            OutlinedButton(onClick = onClick) {
                Text(if (selected) "Selected" else "Choose")
            }
        }
    }
}

@Composable
private fun FormBody(
    state: RiderFlowState,
    onDisplayName: (String) -> Unit,
    onLegalName: (String) -> Unit,
    onPhone: (String) -> Unit,
    onEmail: (String) -> Unit,
    onArea: (String) -> Unit,
    onRadius: (Float) -> Unit,
    onHours: (Int) -> Unit,
    onPayoutMethod: (String) -> Unit,
    onPayoutName: (String) -> Unit,
    onPayoutNumber: (String) -> Unit,
) {
    when (state.step?.key) {
        "profile" -> {
            Field("Your name", state.displayName, onDisplayName)
            Field("The name on your ID", state.legalName, onLegalName)
            Field("Mobile number", state.phone, onPhone, keyboard = true)
            Field("Email (optional)", state.email, onEmail, keyboard = true)
        }
        "payout" -> {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("bkash", "nagad", "bank").forEach { method ->
                    OutlinedButton(
                        onClick = { onPayoutMethod(method) },
                        colors = ButtonDefaults.outlinedButtonColors(
                            contentColor = if (state.payoutMethod == method) {
                                RiderPalette.ink
                            } else {
                                RiderPalette.inkSoft
                            },
                        ),
                    ) { Text(method.replaceFirstChar { it.uppercase() }) }
                }
            }
            Spacer(Modifier.height(12.dp))
            Field("Account holder's name", state.payoutName, onPayoutName)
            Field(
                if (state.payoutMethod == "bank") "Account number" else "The number to send to",
                state.payoutNumber,
                onPayoutNumber,
                keyboard = true,
            )
            Spacer(Modifier.height(10.dp))
            Text(
                "Undal pays by bKash every Friday and covers the cash-out charge.",
                style = MaterialTheme.typography.bodySmall,
                color = RiderPalette.inkSoft,
            )
        }
        "hours" -> {
            Field("The area you will ride in", state.area, onArea)
            Spacer(Modifier.height(14.dp))
            Text(
                "How far will you ride from there? ${state.radiusKm.toInt()} km",
                style = MaterialTheme.typography.bodyMedium,
                color = RiderPalette.ink,
            )
            Slider(
                value = state.radiusKm,
                onValueChange = onRadius,
                valueRange = 1f..30f,
            )
            Spacer(Modifier.height(14.dp))
            Text(
                "About ${state.hoursPerWeek} hours a week",
                style = MaterialTheme.typography.bodyMedium,
                color = RiderPalette.ink,
            )
            Slider(
                value = state.hoursPerWeek.toFloat(),
                onValueChange = { onHours(it.toInt()) },
                valueRange = 4f..60f,
            )
        }
        else -> {
            Field("Your name", state.displayName, onDisplayName)
            Field("Mobile number", state.phone, onPhone, keyboard = true)
        }
    }
}

@Composable
private fun Field(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    keyboard: Boolean = false,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        singleLine = true,
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 10.dp),
    )
    if (keyboard) Spacer(Modifier.height(2.dp))
}

@Composable
private fun MapBody(
    state: RiderFlowState,
    onAddress: (String) -> Unit,
    onPinPreview: (Double, Double) -> Unit,
    onSavePin: () -> Unit,
) {
    Text(
        "Search the address, use your current location, or drag the pin on the map.",
        style = MaterialTheme.typography.bodyMedium,
        color = RiderPalette.inkSoft,
    )
    Spacer(Modifier.height(12.dp))
    Field("Address", state.address, onAddress)
    Spacer(Modifier.height(8.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Button(onClick = { onPinPreview(24.8949, 91.8687) }) { Text("Use my location") }
        OutlinedButton(onClick = onSavePin) { Text("Save this pin") }
    }
    Spacer(Modifier.height(12.dp))
    val pin = state.pin
    Surface(shape = RoundedCornerShape(12.dp), color = RiderPalette.surfaceAlt) {
        Column(Modifier.padding(14.dp)) {
            Text(
                text = pin?.line ?: "Drop the pin to see whether Undal delivers here.",
                style = MaterialTheme.typography.bodyMedium,
                color = RiderPalette.ink,
            )
            if (pin != null) {
                Spacer(Modifier.height(6.dp))
                Text(
                    text = if (pin.delivers) "Inside a delivery zone" else "Outside every delivery zone",
                    style = MaterialTheme.typography.bodySmall,
                    color = if (pin.delivers) RiderPalette.ok else RiderPalette.danger,
                )
            }
        }
    }
}

@Composable
private fun DocumentsBody(state: RiderFlowState, onSaveProfile: () -> Unit) {
    Text(
        "One document at a time. Each upload is saved the moment it finishes.",
        style = MaterialTheme.typography.bodyMedium,
        color = RiderPalette.inkSoft,
    )
    Spacer(Modifier.height(12.dp))
    ChecklistStrip(state = state)
    Spacer(Modifier.height(12.dp))
    OutlinedButton(onClick = onSaveProfile) { Text("Save what I have") }
}

@Composable
private fun ReviewBody(
    state: RiderFlowState,
    onAcceptAgreement: () -> Unit,
    onSubmit: () -> Unit,
) {
    ChecklistStrip(state = state)
    Spacer(Modifier.height(16.dp))
    if (state.step?.satisfies?.contains("agreement") == true) {
        Surface(shape = RoundedCornerShape(14.dp), color = RiderPalette.surfaceAlt) {
            Column(Modifier.padding(16.dp)) {
                Text(
                    "Undal keeps 15% commission and 5% VAT on each order. You are paid every " +
                        "Friday by bKash. Cash you collect is sent to Undal at the end of a shift.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = RiderPalette.ink,
                )
                Spacer(Modifier.height(12.dp))
                Button(onClick = onAcceptAgreement) {
                    Text(if (state.agreementAccepted) "Accepted" else "I accept the agreement")
                }
            }
        }
    } else {
        Text(
            state.summaryLine,
            style = MaterialTheme.typography.bodyLarge,
            color = RiderPalette.ink,
        )
        Spacer(Modifier.height(12.dp))
        Button(onClick = onSubmit, enabled = state.flow?.canSubmit == true) {
            Text("Send to Undal")
        }
        if (state.flow?.canSubmit != true) {
            Spacer(Modifier.height(8.dp))
            Text(
                "The send button unlocks when the checklist above is complete.",
                style = MaterialTheme.typography.bodySmall,
                color = RiderPalette.inkSoft,
            )
        }
    }
}

@Composable
private fun DoneBody(state: RiderFlowState, onSubmit: () -> Unit) {
    Text(state.summaryLine, style = MaterialTheme.typography.bodyLarge, color = RiderPalette.ink)
    Spacer(Modifier.height(12.dp))
    ChecklistStrip(state = state)
    Spacer(Modifier.height(16.dp))
    Button(onClick = onSubmit, enabled = state.flow?.canSubmit == true) { Text("Send to Undal") }
}

/** The checklist, with a tick or a dash and the first missing one emphasised. */
@Composable
private fun ChecklistStrip(state: RiderFlowState) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        state.checklist.forEach { item ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = if (item.done) "✓" else "○",
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (item.done) RiderPalette.ok else RiderPalette.inkSoft,
                )
                Spacer(Modifier.size(8.dp))
                Text(
                    text = item.label,
                    style = if (item.done) {
                        MaterialTheme.typography.bodyMedium
                    } else {
                        MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold)
                    },
                    color = if (item.done) RiderPalette.inkSoft else RiderPalette.ink,
                )
            }
        }
    }
}

@Composable
private fun Buttons(
    state: RiderFlowState,
    onForward: () -> Unit,
    onBack: () -> Unit,
    onSaveProfile: () -> Unit,
    onSaveDevice: () -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        state.backLabel?.let { label ->
            TextButton(onClick = onBack) { Text("Back to $label") }
        }
        val enabled = state.canContinue && !state.busy
        Button(
            onClick = {
                when (state.step?.key) {
                    // The two screens whose save is the point of the screen: saving *is* the
                    // next step, and the server's answer moves the journey on.
                    "phone" -> onSaveDevice()
                    "payout", "profile" -> onSaveProfile()
                    else -> onForward()
                }
            },
            enabled = enabled,
        ) {
            if (state.busy) {
                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
            } else {
                Text(state.nextLabel)
            }
        }
    }
    if (!state.canContinue) {
        Spacer(Modifier.height(8.dp))
        Text(
            text = when (state.step?.kind) {
                FlowStepKind.MAP -> "Save a pin inside a delivery zone to continue."
                FlowStepKind.REVIEW -> "Accept the agreement to continue."
                FlowStepKind.DONE -> "The checklist must be complete before sending."
                else -> "Finish this screen to continue."
            },
            style = MaterialTheme.typography.bodySmall,
            color = RiderPalette.inkSoft,
        )
    }
}

/**
 * The cash screen that does not go away.
 *
 * It is not a dialog and not a banner: while money is outstanding, this is the app. The
 * sentence, the number and the amount are the server's (`cash_gate`), because the deposit
 * number is a setting and a hard-coded number in a release is a number that goes stale.
 */
@Composable
private fun CashGatePanel(
    state: RiderFlowState,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxSize()
            .background(RiderPalette.surface)
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = "Send your cash first",
            style = MaterialTheme.typography.headlineSmall,
            color = RiderPalette.ink,
        )
        Spacer(Modifier.height(10.dp))
        Text(state.cashLine, style = MaterialTheme.typography.bodyLarge, color = RiderPalette.ink)
        Spacer(Modifier.height(18.dp))
        Surface(shape = RoundedCornerShape(14.dp), color = RiderPalette.surfaceAlt) {
            Column(Modifier.padding(16.dp)) {
                Text(
                    "Use bKash → Send Money, not Cash Out.",
                    style = MaterialTheme.typography.titleSmall,
                    color = RiderPalette.ink,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    "Undal pays the cash-out charge, so a Cash Out transfer costs you money " +
                        "and arrives as a different amount.",
                    style = MaterialTheme.typography.bodySmall,
                    color = RiderPalette.inkSoft,
                )
                Spacer(Modifier.height(10.dp))
                Text(
                    text = "Send to ${state.cash?.depositNumber.orEmpty().ifBlank { "the number support gives you" }}",
                    style = MaterialTheme.typography.titleMedium,
                    color = RiderPalette.ink,
                )
            }
        }
        Spacer(Modifier.height(18.dp))
        Button(onClick = onRefresh, modifier = Modifier.fillMaxWidth()) {
            Text("I have sent it — check again")
        }
        Spacer(Modifier.height(8.dp))
        Text(
            "The screen clears the moment support matches your payment. It is usually minutes.",
            style = MaterialTheme.typography.bodySmall,
            color = RiderPalette.inkSoft,
        )
        Spacer(Modifier.height(14.dp))
        Text(
            "Steps: ${RiderJourney.SCREENS.size} in total, and this one comes before all of them.",
            style = MaterialTheme.typography.bodySmall,
            color = RiderPalette.inkSoft,
        )
    }
}
