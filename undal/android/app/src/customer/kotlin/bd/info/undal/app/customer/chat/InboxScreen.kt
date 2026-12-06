package bd.info.undal.app.customer.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.undal.app.ui.theme.CustomerPalette

/**
 * C7 — the conversation list.
 *
 * One entry per order, newest activity first, with the badge that number comes from the
 * server. Three choices worth naming:
 *
 *  * **The order number is the title**, not the shop's name: two orders from the same
 *    kacchi place are the common case and a list of identical shop names answers nothing.
 *  * **Your own last sentence is prefixed "You:"**, because a preview that looks like an
 *    answer when it is your question is how people open threads expecting news.
 *  * **An empty inbox says what to do**, not merely that it is empty.
 */
@Composable
fun InboxScreen(
    state: InboxUiState,
    nowMillis: Long,
    onOpen: (InboxEntry) -> Unit,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxSize().background(CustomerPalette.surface)) {
        Surface(color = CustomerPalette.role, contentColor = Color.White) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Messages", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                    Text(
                        when {
                            state.unreadTotal == 0 -> "Nothing unread"
                            state.unreadTotal == 1 -> "1 unread"
                            else -> "${state.unreadTotal} unread"
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White.copy(alpha = 0.78f),
                    )
                }
            }
        }

        when {
            state.failed != null -> InboxFailure(state.failed, onRefresh)
            state.isEmpty -> EmptyInbox()
            else -> LazyColumn(
                contentPadding = PaddingValues(vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(1.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                items(state.entries, key = { it.orderId }) { entry ->
                    InboxRow(entry, nowMillis, onOpen)
                }
            }
        }
    }
}

@Composable
private fun InboxRow(entry: InboxEntry, nowMillis: Long, onOpen: (InboxEntry) -> Unit) {
    Surface(
        color = if (entry.unread > 0) CustomerPalette.surfaceAlt else CustomerPalette.surface,
        modifier = Modifier.fillMaxWidth().clickable { onOpen(entry) },
    ) {
        Row(
            Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        entry.orderNumber.ifBlank { "Order" },
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = CustomerPalette.ink,
                    )
                    if (entry.storeName.isNotBlank()) {
                        Text(
                            "  ·  ${entry.storeName}",
                            style = MaterialTheme.typography.labelSmall,
                            color = CustomerPalette.inkSoft,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Spacer(Modifier.height(2.dp))
                Text(
                    entry.preview(),
                    style = MaterialTheme.typography.bodySmall,
                    color = if (entry.unread > 0) CustomerPalette.ink else CustomerPalette.inkSoft,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(
                    entry.whenLabel(nowMillis),
                    style = MaterialTheme.typography.labelSmall,
                    color = CustomerPalette.inkFaint,
                )
                if (entry.unread > 0) {
                    Spacer(Modifier.height(4.dp))
                    Surface(shape = CircleShape, color = CustomerPalette.accent) {
                        Text(
                            if (entry.unread > 9) "9+" else entry.unread.toString(),
                            style = MaterialTheme.typography.labelSmall,
                            color = Color.White,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun EmptyInbox() {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("No conversations yet", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(
            "Once you write to a rider or a shop, the conversation stays here with the order.",
            style = MaterialTheme.typography.bodySmall,
            color = CustomerPalette.inkSoft,
        )
    }
}

@Composable
private fun InboxFailure(text: String, onRefresh: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("Could not load messages", fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(text, style = MaterialTheme.typography.bodySmall, color = CustomerPalette.inkSoft)
        Spacer(Modifier.height(12.dp))
        Surface(shape = RoundedCornerShape(10.dp), color = CustomerPalette.role) {
            Text(
                "Try again",
                color = Color.White,
                style = MaterialTheme.typography.labelMedium,
                modifier = Modifier
                    .clickable { onRefresh() }
                    .padding(horizontal = 16.dp, vertical = 8.dp),
            )
        }
    }
}
