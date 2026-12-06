package bd.info.undal.app.customer.browse

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.Discovery
import bd.info.undal.app.core.ItemResult
import bd.info.undal.app.core.StoreResult
import bd.info.undal.app.core.Suggestion
import bd.info.undal.app.ui.theme.CustomerPalette

/**
 * C2 — search and discovery, R44g (`0199`).
 *
 * The order is the order of the question:
 *
 *  1. **The field**, with the echo under it — what the server understood. A filter a customer
 *     cannot see is a filter they believe is broken, and "under ৳300 · Zindabazar" is the line
 *     that makes a filter visible.
 *  2. **The suggestions while typing**, before results: at two characters there is nothing to
 *     show but a guess, and the guess is what saves the keystrokes.
 *  3. **The correction, as a button.** Never applied silently: the customer asked for something,
 *     and replacing it without asking is how a search looks like it ignores them.
 *  4. **The dead end with suggestions**, because a failed search is the moment a recommendation
 *     is welcome — and "we do not have that yet" is honest in a way "0 results" is not.
 *  5. **Kitchens, then dishes.** Two sections, for `0187`'s reason: one is a destination and the
 *     other is a decision, and mixing them makes the second result unintelligible.
 */
@Composable
fun SearchScreen(
    state: SearchUiState,
    onQueryChange: (String) -> Unit,
    onSubmit: () -> Unit,
    onPickSuggestion: (String) -> Unit,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth().background(CustomerPalette.surface)) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = state.query,
                    onValueChange = onQueryChange,
                    modifier = Modifier.weight(1f),
                    singleLine = true,
                    label = { Text("Dish, kitchen or area") },
                    placeholder = { Text("kacchi biryani under 300") },
                    shape = RoundedCornerShape(12.dp),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { onSubmit() }),
                    trailingIcon = {
                        if (state.query.isNotEmpty()) {
                            TextButton(onClick = onClear) { Text("Clear", color = CustomerPalette.accent) }
                        }
                    },
                )
            }

            // The echo: only when something was actually filtered on. A line that reports the
            // defaults is noise under a full-width field.
            if (state.echoLine.isNotBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(
                    state.echoLine,
                    style = MaterialTheme.typography.bodySmall,
                    color = CustomerPalette.inkSoft,
                )
            }

            state.message?.let { message ->
                Spacer(Modifier.height(6.dp))
                Text(message, style = MaterialTheme.typography.bodySmall, color = CustomerPalette.warningInk)
            }
        }

        if (state.busy) {
            Row(
                Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CircularProgressIndicator(
                    modifier = Modifier.width(16.dp).height(16.dp),
                    strokeWidth = 2.dp,
                    color = CustomerPalette.role,
                )
                Spacer(Modifier.width(8.dp))
                Text("Searching…", style = MaterialTheme.typography.bodySmall, color = CustomerPalette.inkSoft)
            }
        }

        if (state.showSuggestions) {
            LazyColumn(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                items(state.suggestions, key = { it }) { suggestion ->
                    SuggestionRow(suggestion) { onPickSuggestion(suggestion) }
                }
            }
        } else {
            Results(state, onPickSuggestion)
        }
    }
}

@Composable
private fun Results(state: SearchUiState, onPick: (String) -> Unit) {
    val discovery = state.discovery
    LazyColumn(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        if (state.state == Discovery.State.CORRECTION) {
            item {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = CustomerPalette.warningBg,
                    modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                ) {
                    Column(Modifier.padding(14.dp)) {
                        Text(
                            state.line,
                            style = MaterialTheme.typography.bodyMedium,
                            color = CustomerPalette.warningInk,
                        )
                        state.correctionAction?.let { action ->
                            TextButton(onClick = { onPick(action.newQuery) }) {
                                Text(action.label, color = CustomerPalette.accent)
                            }
                        }
                    }
                }
            }
        }

        if (state.state == Discovery.State.DEAD_END) {
            item {
                Column(Modifier.padding(vertical = 8.dp)) {
                    Text(
                        state.deadEnd,
                        style = MaterialTheme.typography.bodyLarge,
                        color = CustomerPalette.ink,
                    )
                }
            }
            item {
                Text(
                    "Popular right now",
                    style = MaterialTheme.typography.labelMedium,
                    color = CustomerPalette.inkSoft,
                    modifier = Modifier.padding(vertical = 8.dp),
                )
            }
            items(discovery.suggestions, key = { it.itemId }) { SuggestionRow(it.itemName) { onPick(it.itemName) } }
        }

        if (state.state == Discovery.State.RESULTS) {
            item {
                Text(
                    state.resultCountLine,
                    style = MaterialTheme.typography.labelMedium,
                    color = CustomerPalette.inkSoft,
                    modifier = Modifier.padding(vertical = 8.dp),
                )
            }
            if (discovery.stores.isNotEmpty()) {
                item { SectionHeader("Kitchens") }
                items(discovery.stores, key = { it.storeId }) { StoreRow(it) }
            }
            if (discovery.items.isNotEmpty()) {
                item { SectionHeader("Dishes") }
                items(discovery.items, key = { it.itemId }) { ItemRow(it) }
            }
        }
    }
}

@Composable
private fun SectionHeader(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelMedium,
        color = CustomerPalette.inkSoft,
        modifier = Modifier.padding(top = 12.dp, bottom = 4.dp),
    )
}

@Composable
private fun StoreRow(store: StoreResult) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = CustomerPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Column(Modifier.padding(14.dp)) {
            Text(
                store.storeName,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = CustomerPalette.ink,
            )
            Text(store.metaLine, style = MaterialTheme.typography.bodySmall, color = CustomerPalette.inkSoft)
            if (store.matchLine.isNotBlank()) {
                Text(
                    store.matchLine,
                    style = MaterialTheme.typography.labelSmall,
                    color = CustomerPalette.ok,
                )
            }
        }
    }
}

@Composable
private fun ItemRow(item: ItemResult) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = CustomerPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Row(
            Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    item.itemName,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = CustomerPalette.ink,
                )
                Text(item.metaLine, style = MaterialTheme.typography.bodySmall, color = CustomerPalette.inkSoft)
            }
            Text(item.priceLine, style = MaterialTheme.typography.titleMedium, color = CustomerPalette.accent)
        }
    }
}

@Composable
private fun SuggestionRow(text: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TextButton(onClick = onClick) {
            Text(text, color = CustomerPalette.ink)
        }
    }
}
