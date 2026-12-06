package bd.info.undal.app.vendor.menu

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.ui.theme.VendorPalette

/**
 * V34 — the options editor.
 *
 * Two levels visible at once, because the whole point of the feature is that a shopkeeper
 * can see "Portion: Half ৳120, Full ৳180" on one screen and change one number. Anything
 * that hides the second level behind a tap is a screen a busy kitchen will not use.
 *
 * The absolute price is shown next to every delta. The platform stores "base + 60", but the
 * number that matters is what the customer pays, and a vendor reasoning about "plus 60" has
 * to do arithmetic at 8 PM with a pan in their hand.
 */
@Composable
fun VariantsScreen(
    viewModel: VariantsViewModel,
    modifier: Modifier = Modifier,
) {
    val state by viewModel.state.collectAsState()

    Column(modifier = modifier.padding(horizontal = 16.dp)) {
        Spacer(Modifier.height(12.dp))
        Text(
            text = state.itemName,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold,
        )
        Text(
            text = "Base ${MoneyFormat.format(state.base)} · every option adds to this",
            style = MaterialTheme.typography.bodySmall,
            color = VendorPalette.inkSoft,
        )

        Spacer(Modifier.height(12.dp))
        state.message?.let { message ->
            Card(
                colors = CardDefaults.cardColors(
                    containerColor = if (state.phase == VariantsPhase.SAVED) {
                        VendorPalette.surfaceSunken
                    } else {
                        VendorPalette.warningBg
                    },
                ),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(message, Modifier.padding(12.dp), style = MaterialTheme.typography.bodySmall)
            }
            Spacer(Modifier.height(12.dp))
        }

        LazyColumn(
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.weight(1f),
        ) {
            itemsIndexed(state.groups) { index, group ->
                GroupCard(
                    group = group,
                    base = state.base,
                    onRename = { viewModel.renameGroup(index, it) },
                    onRequired = { viewModel.setRequired(index, it) },
                    onRemove = { viewModel.removeGroup(index) },
                    onAddVariant = { viewModel.addVariant(index) },
                    onVariantName = { at, name -> viewModel.setVariantName(index, at, name) },
                    onVariantDelta = { at, typed -> viewModel.setDelta(index, at, typed) },
                    onVariantAvailable = { at -> viewModel.toggleAvailable(index, at) },
                    onRemoveVariant = { at -> viewModel.removeVariant(index, at) },
                )
            }
            item {
                TextButton(onClick = viewModel::addGroup) { Text("Add a group") }
            }
        }

        state.blocker?.let { blocker ->
            Text(
                text = blocker,
                style = MaterialTheme.typography.bodySmall,
                color = VendorPalette.danger,
                modifier = Modifier.padding(vertical = 8.dp),
            )
        }

        Button(
            onClick = viewModel::save,
            enabled = state.canSave,
            modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp),
        ) {
            Text(if (state.phase == VariantsPhase.SAVING) "Saving…" else "Save options")
        }
    }
}

/** One group: its name, whether it is required, and its options. */
@Composable
private fun GroupCard(
    group: GroupRow,
    base: bd.info.undal.app.core.Money,
    onRename: (String) -> Unit,
    onRequired: (Boolean) -> Unit,
    onRemove: () -> Unit,
    onAddVariant: () -> Unit,
    onVariantName: (Int, String) -> Unit,
    onVariantDelta: (Int, String) -> Unit,
    onVariantAvailable: (Int) -> Unit,
    onRemoveVariant: (Int) -> Unit,
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = VendorPalette.surfaceAlt),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = group.name,
                    onValueChange = onRename,
                    label = { Text("Group") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onRemove) { Text("Remove") }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Customer must choose", style = MaterialTheme.typography.bodyMedium)
                    Text(
                        // A required group with one option is not a choice, and the server
                        // refuses it. Saying so here is what stops the save button being
                        // pressed on a body that cannot succeed.
                        text = if (group.required) "Required" else "Optional",
                        style = MaterialTheme.typography.bodySmall,
                        color = VendorPalette.inkSoft,
                    )
                }
                Switch(checked = group.required, onCheckedChange = onRequired)
            }

            group.problem?.let { problem ->
                // The group's own sentence, under the group: "Portion needs two options" is
                // only actionable if it is next to Portion.
                Text(
                    text = problem,
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.danger,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }

            Spacer(Modifier.height(8.dp))
            group.variants.forEachIndexed { index, variant ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                ) {
                    OutlinedTextField(
                        value = variant.name,
                        onValueChange = { onVariantName(index, it) },
                        label = { Text("Option") },
                        singleLine = true,
                        modifier = Modifier.weight(1.2f),
                    )
                    Spacer(Modifier.padding(horizontal = 4.dp))
                    OutlinedTextField(
                        value = if (variant.deltaPoisha == 0L) "0" else (variant.deltaPoisha / 100).toString(),
                        onValueChange = { onVariantDelta(index, it) },
                        label = { Text("+ ৳") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        modifier = Modifier.weight(0.7f),
                    )
                    Switch(
                        checked = variant.available,
                        onCheckedChange = { onVariantAvailable(index) },
                    )
                }
                Text(
                    text = deltaExplanation(base, variant),
                    style = MaterialTheme.typography.bodySmall,
                    color = VendorPalette.inkSoft,
                )
                if (group.variants.size > 1) {
                    TextButton(onClick = { onRemoveVariant(index) }) { Text("Remove option") }
                }
            }

            TextButton(onClick = onAddVariant) { Text("Add an option") }
        }
    }
}
