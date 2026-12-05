package bd.info.undal.app.customer.browse

import androidx.compose.foundation.background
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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.customer.data.VariantGroupDto
import bd.info.undal.app.ui.theme.CustomerPalette

/**
 * The size picker, as a bottom sheet.
 *
 * The sheet is a pure function of [VariantPickerState] — every number it shows, and the
 * sentence under the disabled button, comes from the state rather than from arithmetic in
 * the composable. That is what lets the arithmetic be tested with no Compose at all
 * (`VariantPickerTest`), which matters because the number here is the one the customer is
 * agreeing to.
 */
@Composable
fun VariantSheet(
    state: VariantPickerState,
    onChoose: (groupId: String, variantId: String) -> Unit,
    onQty: (Int) -> Unit,
    onAdd: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        shape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp),
        color = CustomerPalette.surfaceAlt,
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(
            Modifier
                .padding(20.dp)
                .verticalScroll(rememberScrollState()),
        ) {
            Text(
                text = state.item.name,
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
            )
            if (state.item.description.isNotBlank()) {
                Text(
                    text = state.item.description,
                    style = MaterialTheme.typography.bodySmall,
                    color = CustomerPalette.inkSoft,
                )
            }

            Spacer(Modifier.height(16.dp))
            state.groups.forEach { group ->
                GroupSection(
                    group = group,
                    chosenId = state.selected[group.id],
                    onChoose = { variantId -> onChoose(group.id, variantId) },
                )
                Spacer(Modifier.height(14.dp))
            }

            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    // "৳120 + ৳60 = ৳180": the equation, not just the total, because the
                    // customer chose the second number a moment ago.
                    Text(
                        text = state.priceExplanation(),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                    )
                    if (state.qty > 1) {
                        Text(
                            text = "${state.qty} × = ${MoneyFormat.format(state.total)}",
                            style = MaterialTheme.typography.bodySmall,
                            color = CustomerPalette.inkSoft,
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StepButton("−") { onQty(state.qty - 1) }
                    Text(
                        text = state.qty.toString(),
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.padding(horizontal = 12.dp),
                    )
                    StepButton("+") { onQty(state.qty + 1) }
                }
            }

            state.blocker?.let { blocker ->
                Text(
                    text = blocker,
                    style = MaterialTheme.typography.bodySmall,
                    color = CustomerPalette.danger,
                    modifier = Modifier.padding(top = 8.dp),
                )
            }

            Spacer(Modifier.height(12.dp))
            Button(
                onClick = onAdd,
                enabled = state.canAdd,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = if (state.canAdd) {
                        "Add · ${MoneyFormat.format(state.total)}"
                    } else {
                        state.blocker ?: "Choose an option"
                    },
                )
            }
            Text(
                text = "Not now",
                style = MaterialTheme.typography.bodyMedium,
                color = CustomerPalette.inkSoft,
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(onClick = onDismiss)
                    .padding(vertical = 12.dp),
            )
        }
    }
}

/** One group: its name, and its options as rows a thumb can hit. */
@Composable
private fun GroupSection(
    group: VariantGroupDto,
    chosenId: String?,
    onChoose: (String) -> Unit,
) {
    Text(
        text = if (group.required) group.name else "${group.name} · optional",
        style = MaterialTheme.typography.labelLarge,
        color = CustomerPalette.inkSoft,
    )
    Spacer(Modifier.height(6.dp))
    group.ordered.forEach { variant ->
        val chosen = variant.id == chosenId
        Surface(
            shape = RoundedCornerShape(12.dp),
            color = if (chosen) CustomerPalette.surfaceSunken else CustomerPalette.surface,
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 3.dp)
                .clickable(enabled = variant.available) { onChoose(variant.id) }
                // A sold-out option is shown, struck through and dimmed, rather than hidden:
                // a menu that silently drops the family size looks like the shop shrank.
                .alpha(if (variant.available) 1f else 0.45f),
        ) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = if (variant.available) variant.name else "${variant.name} · sold out",
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = if (chosen) FontWeight.SemiBold else FontWeight.Normal,
                    textDecoration = if (variant.available) null else TextDecoration.LineThrough,
                )
                // "Included" reads better than "+৳0" for the cheapest size, and a delta is
                // always a plus — the schema refuses a negative one.
                Text(
                    text = if (variant.priceDeltaPoisha == 0L) {
                        "Included"
                    } else {
                        "+" + MoneyFormat.format(Money(variant.priceDeltaPoisha))
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = CustomerPalette.inkSoft,
                )
            }
        }
    }
}

@Composable
private fun StepButton(label: String, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = CustomerPalette.surface,
        modifier = Modifier
            .background(CustomerPalette.surface)
            .clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.titleLarge,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
        )
    }
}
