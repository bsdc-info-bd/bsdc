package bd.info.undal.app.vendor.profile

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
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.CuisineChoice
import bd.info.undal.app.core.DayHours
import bd.info.undal.app.core.FlowStepKind
import bd.info.undal.app.ui.theme.VendorPalette

/**
 * The vendor's fifteen screens — R45, `0201`.
 *
 * One composable and a `when` over the screen's *kind*, for the same reason the rider's is:
 * the header, the progress bar, the checklist and the two buttons are the contract, and only
 * the body changes.
 *
 * Four decisions:
 *
 *   1. **The kind is a choice with consequences, so it is a card and not a chip.** A restaurant
 *      and a home kitchen take different documents; a person who taps the wrong one should be
 *      reading what it costs them at the moment they tap.
 *   2. **The floor is a live sentence, not a validation error.** The eighth screen shows the
 *      week's total and whether it clears four-hours-five-days as the person edits it, so the
 *      refusal at the end is never a surprise.
 *   3. **Cuisines are grouped by section and capped at eight**, with the count on screen. A
 *      picker that silently refuses the ninth tap is a picker that looks broken.
 *   4. **Every document screen says which kind it is asking about**, because the requirements
 *      come from the server and a home kitchen must not be shown a trade-licence box.
 */
@Composable
fun VendorOnboardingFlowScreen(
    state: VendorFlowState,
    onForward: () -> Unit,
    onBack: () -> Unit,
    onKind: (String) -> Unit,
    onDisplayName: (String) -> Unit,
    onLegalName: (String) -> Unit,
    onPhone: (String) -> Unit,
    onEmail: (String) -> Unit,
    onCuisine: (String) -> Unit,
    onCuisineSearch: (String) -> Unit,
    onDay: (DayHours) -> Unit,
    onPayoutMethod: (String) -> Unit,
    onPayoutName: (String) -> Unit,
    onPayoutNumber: (String) -> Unit,
    onPayoutBank: (String) -> Unit,
    onPayoutRouting: (String) -> Unit,
    onAddress: (String) -> Unit,
    onPinPreview: (Double, Double) -> Unit,
    onSavePin: () -> Unit,
    onSaveProfile: () -> Unit,
    onSaveHours: () -> Unit,
    onSaveDevice: () -> Unit,
    onAcceptAgreement: () -> Unit,
    onSubmit: () -> Unit,
    onOpenStore: () -> Unit,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxSize()
            .background(VendorPalette.surface)
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
    ) {
        Header(state = state)
        Spacer(Modifier.height(18.dp))

        state.message?.let { message ->
            Surface(shape = RoundedCornerShape(10.dp), color = VendorPalette.surfaceAlt) {
                Text(
                    text = message,
                    style = MaterialTheme.typography.bodyMedium,
                    color = VendorPalette.ink,
                    modifier = Modifier.padding(12.dp),
                )
            }
            Spacer(Modifier.height(14.dp))
        }

        when (state.step?.kind) {
            FlowStepKind.INFO -> InfoBody(state)
            FlowStepKind.CHOICE -> KindBody(state = state, onKind = onKind)
            FlowStepKind.FORM -> FormBody(
                state = state,
                onDisplayName = onDisplayName,
                onLegalName = onLegalName,
                onPhone = onPhone,
                onEmail = onEmail,
                onCuisine = onCuisine,
                onCuisineSearch = onCuisineSearch,
                onPayoutMethod = onPayoutMethod,
                onPayoutName = onPayoutName,
                onPayoutNumber = onPayoutNumber,
                onPayoutBank = onPayoutBank,
                onPayoutRouting = onPayoutRouting,
            )
            FlowStepKind.MAP -> MapBody(
                state = state,
                onAddress = onAddress,
                onPinPreview = onPinPreview,
                onSavePin = onSavePin,
            )
            FlowStepKind.HOURS -> HoursBody(state = state, onDay = onDay)
            FlowStepKind.DOCUMENTS -> DocumentsBody(state = state)
            FlowStepKind.REVIEW -> ReviewBody(
                state = state,
                onAcceptAgreement = onAcceptAgreement,
                onSubmit = onSubmit,
            )
            FlowStepKind.DONE -> DoneBody(
                state = state,
                onSubmit = onSubmit,
                onOpenStore = onOpenStore,
            )
            null -> InfoBody(state)
        }

        Spacer(Modifier.height(26.dp))
        Footer(
            state = state,
            onForward = onForward,
            onBack = onBack,
            onSaveProfile = onSaveProfile,
            onSaveHours = onSaveHours,
            onSaveDevice = onSaveDevice,
        )
        Spacer(Modifier.height(20.dp))
        Text(
            "Every screen saves on its own. Closing the app does not lose a photograph you took.",
            style = MaterialTheme.typography.bodySmall,
            color = VendorPalette.inkSoft,
        )
    }
}

@Composable
private fun Header(state: VendorFlowState) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.fillMaxWidth(0.78f)) {
            Text(state.screenLabel, style = MaterialTheme.typography.labelMedium, color = VendorPalette.inkSoft)
            Text(state.title, style = MaterialTheme.typography.headlineSmall, color = VendorPalette.ink)
        }
        Text("${state.percent}%", style = MaterialTheme.typography.titleMedium, color = VendorPalette.ink)
    }
    Spacer(Modifier.height(10.dp))
    LinearProgressIndicator(
        progress = { state.percent / 100f },
        modifier = Modifier
            .fillMaxWidth()
            .height(6.dp),
        color = VendorPalette.ink,
        trackColor = VendorPalette.neutral,
    )
    Spacer(Modifier.height(10.dp))
    Text(state.subtitle, style = MaterialTheme.typography.bodyMedium, color = VendorPalette.inkSoft)
}

@Composable
private fun InfoBody(state: VendorFlowState) {
    Surface(shape = RoundedCornerShape(14.dp), color = VendorPalette.surfaceAlt) {
        Column(Modifier.padding(16.dp)) {
            Text(
                text = when (state.step?.key) {
                    "welcome" -> "Undal takes 15% commission and 5% VAT on each order. You are " +
                        "paid every Saturday by bKash, for the week that ended Friday, and the " +
                        "cash-out charge is on us. A statement PDF is in the app every week."
                    else -> "One short read, then the next screen."
                },
                style = MaterialTheme.typography.bodyLarge,
                color = VendorPalette.ink,
            )
            Spacer(Modifier.height(10.dp))
            Text(state.payoutLine, style = MaterialTheme.typography.bodySmall, color = VendorPalette.inkSoft)
        }
    }
    Spacer(Modifier.height(14.dp))
    ChecklistStrip(state = state)
}

@Composable
private fun KindBody(state: VendorFlowState, onKind: (String) -> Unit) {
    KindCard(
        title = "Restaurant",
        detail = "Trade licence, TIN and BIN, the owner's ID, a payout proof, a shopfront photo " +
            "and your menu.",
        selected = state.kind == "vendor_restaurant",
        onClick = { onKind("vendor_restaurant") },
    )
    Spacer(Modifier.height(10.dp))
    KindCard(
        title = "Home kitchen",
        detail = "Your ID, a utility bill for the address, a payout proof, your menu and a photo " +
            "of the kitchen. No trade licence needed.",
        selected = state.kind == "vendor_home_kitchen",
        onClick = { onKind("vendor_home_kitchen") },
    )
    Spacer(Modifier.height(12.dp))
    Text(
        "A home kitchen sells on demand only: no pre-orders and no pick-up. Four hours a day, " +
            "five days a week.",
        style = MaterialTheme.typography.bodySmall,
        color = VendorPalette.inkSoft,
    )
}

@Composable
private fun KindCard(title: String, detail: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = if (selected) VendorPalette.surfaceAlt else VendorPalette.neutral,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = VendorPalette.ink)
            Spacer(Modifier.height(4.dp))
            Text(detail, style = MaterialTheme.typography.bodySmall, color = VendorPalette.inkSoft)
            Spacer(Modifier.height(10.dp))
            OutlinedButton(onClick = onClick) { Text(if (selected) "Selected" else "Choose") }
        }
    }
}

@Composable
private fun FormBody(
    state: VendorFlowState,
    onDisplayName: (String) -> Unit,
    onLegalName: (String) -> Unit,
    onPhone: (String) -> Unit,
    onEmail: (String) -> Unit,
    onCuisine: (String) -> Unit,
    onPayoutMethod: (String) -> Unit,
    onPayoutName: (String) -> Unit,
    onPayoutNumber: (String) -> Unit,
    onPayoutBank: (String) -> Unit,
    onPayoutRouting: (String) -> Unit,
    onCuisineSearch: (String) -> Unit,
) {
    when (state.step?.key) {
        "name" -> {
            Field("The name customers see", state.displayName, onDisplayName)
            Field("The name on your papers", state.legalName, onLegalName)
        }
        "contact" -> {
            Field("Mobile number", state.phone, onPhone)
            Field("Email", state.email, onEmail)
            Text(
                "This is the number an operator calls if a document is unreadable.",
                style = MaterialTheme.typography.bodySmall,
                color = VendorPalette.inkSoft,
            )
        }
        "cuisines" -> {
            Text(
                "${state.cuisines.size} of ${CuisineChoice.MAX} chosen",
                style = MaterialTheme.typography.labelLarge,
                color = VendorPalette.inkSoft,
            )
            // The search box is the reason the brief asked for "search and select": a hundred and
            // ninety-six chips is a wall, and the term goes to the server so Bengali finds too.
            Field("Search: burger, biryani, বার্গার…", state.cuisineSearch, onCuisineSearch)
            if (state.catalogueLineText.isNotBlank()) {
                Text(
                    state.catalogueLineText,
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.inkSoft,
                )
            }
            Spacer(Modifier.height(8.dp))
            state.cuisineGroups().forEach { (section, choices) ->
                Text(section, style = MaterialTheme.typography.titleSmall, color = VendorPalette.ink)
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                    choices.take(2).forEach { choice ->
                        FilterChip(
                            selected = choice.slug in state.cuisines,
                            onClick = { onCuisine(choice.slug) },
                            label = { Text(choice.label) },
                        )
                    }
                }
                Spacer(Modifier.height(4.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                    choices.drop(2).forEach { choice ->
                        FilterChip(
                            selected = choice.slug in state.cuisines,
                            onClick = { onCuisine(choice.slug) },
                            label = { Text(choice.label) },
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
            }
        }
        "payout" -> {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("bkash", "nagad", "bank").forEach { method ->
                    FilterChip(
                        selected = state.payoutMethod == method,
                        onClick = { onPayoutMethod(method) },
                        label = { Text(method.replaceFirstChar { it.uppercase() }) },
                    )
                }
            }
            Spacer(Modifier.height(12.dp))
            Field("Account holder's name", state.payoutName, onPayoutName)
            if (state.payoutMethod == "bank") {
                Field("Bank name", state.payoutBank, onPayoutBank)
                Field("Routing or branch code", state.payoutRouting, onPayoutRouting)
                Field("Account number", state.payoutNumber, onPayoutNumber)
            } else {
                Field("The number to send to", state.payoutNumber, onPayoutNumber)
            }
            Spacer(Modifier.height(8.dp))
            Text(state.payoutLine, style = MaterialTheme.typography.bodySmall, color = VendorPalette.inkSoft)
        }
        else -> {
            Field("Your shop's name", state.displayName, onDisplayName)
            Field("Mobile number", state.phone, onPhone)
        }
    }
}

@Composable
private fun Field(label: String, value: String, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        singleLine = true,
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 10.dp),
    )
}

@Composable
private fun MapBody(
    state: VendorFlowState,
    onAddress: (String) -> Unit,
    onPinPreview: (Double, Double) -> Unit,
    onSavePin: () -> Unit,
) {
    Text(
        "Search the address, use your current location, or drag the pin. We check the zone " +
            "before you spend time on documents.",
        style = MaterialTheme.typography.bodyMedium,
        color = VendorPalette.inkSoft,
    )
    Spacer(Modifier.height(12.dp))
    Field("Full address, with the flat or house number", state.address, onAddress)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Button(onClick = { onPinPreview(24.8949, 91.8687) }) { Text("Use my location") }
        OutlinedButton(onClick = onSavePin) { Text("Save the pin") }
    }
    Spacer(Modifier.height(12.dp))
    Surface(shape = RoundedCornerShape(12.dp), color = VendorPalette.surfaceAlt) {
        Column(Modifier.padding(14.dp)) {
            Text(
                state.pin?.line ?: "Drop the pin to see whether Undal delivers to your street.",
                style = MaterialTheme.typography.bodyMedium,
                color = VendorPalette.ink,
            )
            state.pin?.let { pin ->
                Spacer(Modifier.height(6.dp))
                Text(
                    if (pin.delivers) "Inside a delivery zone" else "Outside every delivery zone",
                    style = MaterialTheme.typography.bodySmall,
                    color = if (pin.delivers) VendorPalette.ok else VendorPalette.danger,
                )
            }
        }
    }
}

@Composable
private fun HoursBody(state: VendorFlowState, onDay: (DayHours) -> Unit) {
    state.week.days.forEach { day ->
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.fillMaxWidth(0.36f)) {
                Text(day.dayName, style = MaterialTheme.typography.bodyMedium, color = VendorPalette.ink)
                Text(
                    if (day.closed) "Closed" else "${day.opensAt} – ${day.closesAt}",
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.inkSoft,
                )
            }
            Switch(
                checked = !day.closed,
                onCheckedChange = { open -> onDay(day.copy(closed = !open)) },
            )
            Spacer(Modifier.size(8.dp))
            TextButton(
                onClick = {
                    // A twelve-hour day, ten to ten, is the shape most kitchens keep; the
                    // toggle above is for the day off, this is for the hours.
                    onDay(day.copy(opensAt = "10:00", closesAt = "22:00", closed = false))
                },
            ) { Text("10–10") }
        }
    }
    Spacer(Modifier.height(14.dp))
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (state.meetsFloor) VendorPalette.surfaceAlt else VendorPalette.warningBg,
    ) {
        Column(Modifier.padding(14.dp)) {
            Text(
                state.weekLine,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                color = if (state.meetsFloor) VendorPalette.ink else VendorPalette.warningInk,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                "The floor is four hours a day, five days a week. You can save a partial week " +
                    "and come back to it.",
                style = MaterialTheme.typography.bodySmall,
                color = VendorPalette.inkSoft,
            )
        }
    }
}

@Composable
private fun DocumentsBody(state: VendorFlowState) {
    Text(
        if (state.isHomeKitchen) {
            "A home kitchen needs your ID, a utility bill for this address, a payout proof, " +
                "your menu and a photo of the kitchen."
        } else {
            "A restaurant needs its trade licence, TIN and BIN, the owner's ID, a payout proof, " +
                "a shopfront photo and your menu."
        },
        style = MaterialTheme.typography.bodyMedium,
        color = VendorPalette.inkSoft,
    )
    Spacer(Modifier.height(12.dp))
    ChecklistStrip(state = state)
    Spacer(Modifier.height(12.dp))
    Text(
        "The document form asks for one at a time, in the order a reviewer reads them.",
        style = MaterialTheme.typography.bodySmall,
        color = VendorPalette.inkSoft,
    )
}

@Composable
private fun ReviewBody(
    state: VendorFlowState,
    onAcceptAgreement: () -> Unit,
    onSubmit: () -> Unit,
) {
    ChecklistStrip(state = state)
    Spacer(Modifier.height(16.dp))
    if (state.step?.satisfies?.contains("agreement") == true) {
        Surface(shape = RoundedCornerShape(14.dp), color = VendorPalette.surfaceAlt) {
            Column(Modifier.padding(16.dp)) {
                Text(
                    "Undal keeps 15% commission and 5% VAT on each order. You keep the rest, " +
                        "plus your share of the small-order fee. Paid every Saturday by bKash.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = VendorPalette.ink,
                )
                Spacer(Modifier.height(12.dp))
                Button(onClick = onAcceptAgreement) {
                    Text(if (state.agreementAccepted) "Accepted" else "I accept the agreement")
                }
            }
        }
    } else {
        Text(state.summaryLine, style = MaterialTheme.typography.bodyLarge, color = VendorPalette.ink)
        Spacer(Modifier.height(8.dp))
        Text(state.weekLine, style = MaterialTheme.typography.bodySmall, color = VendorPalette.inkSoft)
        Spacer(Modifier.height(12.dp))
        Button(onClick = onSubmit, enabled = state.flow?.canSubmit == true) {
            Text("Send to Undal")
        }
    }
}

@Composable
private fun DoneBody(
    state: VendorFlowState,
    onSubmit: () -> Unit,
    onOpenStore: () -> Unit,
) {
    Text(state.summaryLine, style = MaterialTheme.typography.bodyLarge, color = VendorPalette.ink)
    Spacer(Modifier.height(12.dp))
    ChecklistStrip(state = state)
    Spacer(Modifier.height(16.dp))
    if (state.storeId == null) {
        Button(onClick = onSubmit, enabled = state.flow?.canSubmit == true) { Text("Send to Undal") }
        Spacer(Modifier.height(8.dp))
        OutlinedButton(onClick = onOpenStore) { Text("Create my storefront") }
        Spacer(Modifier.height(6.dp))
        Text(
            "A storefront can only be created after Undal approves your documents.",
            style = MaterialTheme.typography.bodySmall,
            color = VendorPalette.inkSoft,
        )
    } else {
        Text(
            "Your storefront exists and is waiting for a catalog check. Add your menu in the " +
                "console and it goes live.",
            style = MaterialTheme.typography.bodyMedium,
            color = VendorPalette.ink,
        )
    }
}

@Composable
private fun ChecklistStrip(state: VendorFlowState) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        state.checklist.forEach { item ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (item.done) "✓" else "○",
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (item.done) VendorPalette.ok else VendorPalette.inkSoft,
                )
                Spacer(Modifier.size(8.dp))
                Text(
                    item.label,
                    style = if (item.done) {
                        MaterialTheme.typography.bodyMedium
                    } else {
                        MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold)
                    },
                    color = if (item.done) VendorPalette.inkSoft else VendorPalette.ink,
                )
            }
        }
    }
}

@Composable
private fun Footer(
    state: VendorFlowState,
    onForward: () -> Unit,
    onBack: () -> Unit,
    onSaveProfile: () -> Unit,
    onSaveHours: () -> Unit,
    onSaveDevice: () -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        state.backLabel?.let { label -> TextButton(onClick = onBack) { Text("Back to $label") } }
        Button(
            onClick = {
                when (state.step?.key) {
                    "phone" -> onSaveDevice()
                    "hours" -> onSaveHours()
                    "name", "contact", "cuisines", "payout" -> onSaveProfile()
                    else -> onForward()
                }
            },
            enabled = state.canContinue && !state.busy,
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
            when (state.step?.kind) {
                FlowStepKind.MAP -> "Save a pin inside a delivery zone to continue."
                FlowStepKind.HOURS -> "Open at least one day to continue."
                FlowStepKind.REVIEW -> "Accept the agreement to continue."
                FlowStepKind.DONE -> "The checklist must be complete before sending."
                else -> "Finish this screen to continue."
            },
            style = MaterialTheme.typography.bodySmall,
            color = VendorPalette.inkSoft,
        )
    }
}
