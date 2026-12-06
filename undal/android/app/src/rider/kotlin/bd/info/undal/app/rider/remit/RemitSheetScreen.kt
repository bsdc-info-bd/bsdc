package bd.info.undal.app.rider.remit

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.ui.theme.RiderPalette

/**
 * The sheet that does not close — R45.
 *
 * It is a full-screen surface rather than a dialog because a dialog can be dismissed by a
 * system gesture the app never sees; a surface with [BackHandler] can refuse the back press, and
 * the refusal is the brief's rule rather than a nuisance. Three things are on it and nothing
 * else: what to send, the five facts that prove it was sent, and how long the shift stays
 * blocked.
 *
 * The selfie is taken by the camera screen that calls [onSelfie] with a URL — this composable
 * never holds an image, because a `Bitmap` in a state holder is a `Bitmap` in a heap dump.
 */
@Composable
fun RemitSheetScreen(
    state: RemitSheet,
    onSelfie: () -> Unit,
    onTxid: (String) -> Unit,
    onSenderNumber: (String) -> Unit,
    onSenderName: (String) -> Unit,
    onAddScreenshot: () -> Unit,
    onRemoveScreenshot: (String) -> Unit,
    onSubmit: () -> Unit,
    onChime: () -> Unit,
    modifier: Modifier = Modifier,
) {
    // The one dismissal the brief allows, and only once the money is approved.
    BackHandler(enabled = !state.dismissable) {
        // The press is swallowed *and* answered: a back gesture that does nothing at all reads as
        // a frozen app, so the chime fires and the sheet explains itself below.
        onChime()
    }

    // The tik-tik until somebody acts. It repeats while the sheet is open and unanswered, which
    // is what makes it a reminder rather than an alarm.
    DisposableEffect(state.shouldChime) {
        if (state.shouldChime) onChime()
        onDispose { }
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(RiderPalette.surface)
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(
            text = when (state.stage) {
                RemitStage.COLLECTING -> "Hand the cash back"
                RemitStage.SUBMITTING -> "Sending"
                RemitStage.AWAITING_APPROVAL -> "With Undal"
                RemitStage.SUBMITTED -> "Approved"
                RemitStage.NOT_DUE -> "Nothing outstanding"
            },
            style = MaterialTheme.typography.headlineSmall,
            color = RiderPalette.ink,
        )

        Card(
            colors = CardDefaults.cardColors(containerColor = RiderPalette.surfaceAlt),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(state.instruction, style = MaterialTheme.typography.bodyMedium, color = RiderPalette.ink)
                Text(state.chargeLine, style = MaterialTheme.typography.bodySmall, color = RiderPalette.inkSoft)
            }
        }

        if (state.line.isNotBlank() && state.stage != RemitStage.COLLECTING) {
            Text(state.line, style = MaterialTheme.typography.bodySmall, color = RiderPalette.inkSoft)
        }

        // --- the five facts -------------------------------------------------
        OutlinedButton(
            onClick = onSelfie,
            enabled = !state.uploadingSelfie && state.stage == RemitStage.COLLECTING,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(
                when {
                    state.uploadingSelfie -> "Uploading the selfie…"
                    state.hasSelfie -> "Selfie taken — take another"
                    else -> "Take the selfie"
                },
            )
        }

        OutlinedTextField(
            value = state.txid,
            onValueChange = onTxid,
            label = { Text("bKash transaction id") },
            singleLine = true,
            enabled = state.stage == RemitStage.COLLECTING,
            modifier = Modifier.fillMaxWidth(),
        )

        OutlinedTextField(
            value = state.senderNumber,
            onValueChange = onSenderNumber,
            label = { Text("The number you sent from") },
            singleLine = true,
            enabled = state.stage == RemitStage.COLLECTING,
            modifier = Modifier.fillMaxWidth(),
        )

        OutlinedTextField(
            value = state.senderName,
            onValueChange = onSenderName,
            label = { Text("The name on that account") },
            singleLine = true,
            enabled = state.stage == RemitStage.COLLECTING,
            modifier = Modifier.fillMaxWidth(),
        )

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedButton(
                onClick = onAddScreenshot,
                enabled = state.stage == RemitStage.COLLECTING &&
                    state.attachments.size < RemitValidation.MAX_SCREENSHOTS,
            ) {
                Text("Add a screenshot (${state.attachments.size}/${RemitValidation.MAX_SCREENSHOTS})")
            }
        }

        for (shot in state.attachments) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = if (shot.uploaded) "Screenshot attached" else "Screenshot uploading…",
                    style = MaterialTheme.typography.bodySmall,
                    color = RiderPalette.inkSoft,
                )
                OutlinedButton(
                    onClick = { onRemoveScreenshot(shot.id) },
                    enabled = state.stage == RemitStage.COLLECTING,
                ) { Text("Remove") }
            }
        }

        state.error?.let { message ->
            Text(message, style = MaterialTheme.typography.bodyMedium, color = RiderPalette.danger)
        }

        Spacer(Modifier.height(6.dp))

        Button(
            onClick = onSubmit,
            enabled = state.stage == RemitStage.COLLECTING && state.blocker == null,
            colors = ButtonDefaults.buttonColors(containerColor = RiderPalette.ok),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(state.actionLabel, fontWeight = FontWeight.SemiBold)
        }

        // The lock sentence is on the sheet, not in a dialog after the rider tries to go online:
        // a rule somebody reads before they hit it is a rule they plan around.
        Box(Modifier.fillMaxWidth()) {
            Text(state.lockLine, style = MaterialTheme.typography.bodySmall, color = RiderPalette.warningInk)
        }
    }
}
