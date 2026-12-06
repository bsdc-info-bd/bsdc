package bd.info.undal.app.vendor.profile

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
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.DocumentField
import bd.info.undal.app.core.UploadState
import bd.info.undal.app.ui.theme.VendorPalette

/**
 * V13 — the vendor's verification form, R44f (`0198`).
 *
 * The screen behind the card. Its order is the argument:
 *
 *  1. **What kind of kitchen**, because that decides the document list. A home kitchen is not
 *     asked for a trade licence and a restaurant is, and the two buttons are the first thing a
 *     new vendor sees because getting it wrong sends the wrong four photos.
 *  2. **The reason a previous submission was rejected**, above the form that replaces it — in
 *     the operator's own words, because that is the only sentence that tells a shop what to fix.
 *  3. **The documents, in the regulator's order**, each with its state. The next one is
 *     highlighted; the rest are rows.
 *  4. **One note**, for the sentence no form field can hold — "the licence is in my father's
 *     name, he owns the shop".
 *  5. **The button**, and under it the reason it is disabled when it is, rather than nothing.
 *
 * Read-only in two states: approved (nothing to do, documents on file) and pending (support is
 * reading what was just sent). In both, the rows show what was submitted instead of vanishing.
 */
@Composable
fun KycFormScreen(
    state: KycFormState,
    onChooseKind: (Boolean) -> Unit,
    onPick: (DocumentField) -> Unit,
    onClear: (DocumentField) -> Unit,
    onNote: (String) -> Unit,
    onSubmit: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(VendorPalette.surface)
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
    ) {
        Text(state.headline, style = MaterialTheme.typography.headlineSmall, color = VendorPalette.ink)
        Spacer(Modifier.height(4.dp))
        Text(state.statusLine, style = MaterialTheme.typography.bodyMedium, color = VendorPalette.inkSoft)

        state.message?.let { message ->
            Spacer(Modifier.height(12.dp))
            Surface(shape = RoundedCornerShape(10.dp), color = VendorPalette.warningBg) {
                Text(
                    message,
                    modifier = Modifier.padding(12.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.warningInk,
                )
            }
        }

        state.rejection?.let { notice ->
            Spacer(Modifier.height(12.dp))
            Surface(shape = RoundedCornerShape(10.dp), color = VendorPalette.warningBg) {
                Column(Modifier.padding(14.dp)) {
                    Text(
                        notice.headline,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = VendorPalette.warningInk,
                    )
                    Text(notice.reason, style = MaterialTheme.typography.bodySmall, color = VendorPalette.warningInk)
                    Spacer(Modifier.height(4.dp))
                    Text(notice.action, style = MaterialTheme.typography.bodySmall, color = VendorPalette.inkSoft)
                }
            }
        }

        if (!state.readOnly) {
            Spacer(Modifier.height(20.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KindChoice("Restaurant", !state.kind.wire.startsWith("vendor_home")) {
                    onChooseKind(false)
                }
                KindChoice("Home kitchen", state.kind.wire.startsWith("vendor_home")) {
                    onChooseKind(true)
                }
            }
        }

        Spacer(Modifier.height(20.dp))
        Text(state.progressLine, style = MaterialTheme.typography.bodyMedium, color = VendorPalette.ink)
        Spacer(Modifier.height(8.dp))
        LinearProgressIndicator(
            progress = { state.percent / 100f },
            modifier = Modifier.fillMaxWidth().height(6.dp),
            color = VendorPalette.role,
            trackColor = VendorPalette.neutral,
        )

        Spacer(Modifier.height(16.dp))
        state.rows.forEach { row ->
            KycRow(row, readOnly = state.readOnly, onPick = onPick, onClear = onClear)
        }

        if (!state.readOnly) {
            Spacer(Modifier.height(16.dp))
            OutlinedTextField(
                value = state.note,
                onValueChange = onNote,
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Anything support should know (optional)") },
                minLines = 2,
                shape = RoundedCornerShape(10.dp),
            )

            Spacer(Modifier.height(20.dp))
            Button(
                onClick = onSubmit,
                enabled = state.canSubmit,
                modifier = Modifier.fillMaxWidth().height(52.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role),
            ) {
                Text(state.submitLabel)
            }
            if (!state.canSubmit && !state.busy) {
                Spacer(Modifier.height(6.dp))
                Text(
                    if (state.missing > 0) {
                        "${state.missing} document${if (state.missing == 1) "" else "s"} still to add."
                    } else {
                        state.progressLine
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.inkSoft,
                )
            }
        }

        if (state.busy) {
            Spacer(Modifier.height(16.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(
                    modifier = Modifier.width(18.dp).height(18.dp),
                    strokeWidth = 2.dp,
                    color = VendorPalette.role,
                )
                Spacer(Modifier.width(10.dp))
                Text("Working…", style = MaterialTheme.typography.bodySmall, color = VendorPalette.inkSoft)
            }
        }
    }
}

@Composable
private fun KindChoice(label: String, selected: Boolean, onClick: () -> Unit) {
    if (selected) {
        Button(
            onClick = onClick,
            shape = RoundedCornerShape(10.dp),
            colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role),
        ) {
            Text(label)
        }
    } else {
        OutlinedButton(onClick = onClick, shape = RoundedCornerShape(10.dp)) {
            Text(label, color = VendorPalette.ink)
        }
    }
}

@Composable
private fun KycRow(
    row: KycFormState.Row,
    readOnly: Boolean,
    onPick: (DocumentField) -> Unit,
    onClear: (DocumentField) -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (row.asking) VendorPalette.surfaceAlt else VendorPalette.surface,
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Row(
            Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        row.label,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = if (row.done) VendorPalette.ok else VendorPalette.ink,
                    )
                    if (!row.required) {
                        Spacer(Modifier.width(6.dp))
                        Text("optional", style = MaterialTheme.typography.labelSmall, color = VendorPalette.inkSoft)
                    }
                }
                Text(
                    row.detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (row.state is UploadState.Failed) VendorPalette.danger else VendorPalette.inkSoft,
                )
            }
            if (!readOnly) {
                if (row.done) {
                    TextButton(onClick = { onClear(row.field) }) {
                        Text("Replace", color = VendorPalette.role)
                    }
                } else {
                    TextButton(onClick = { onPick(row.field) }) {
                        Text("Add", color = VendorPalette.role)
                    }
                }
            }
        }
    }
}
