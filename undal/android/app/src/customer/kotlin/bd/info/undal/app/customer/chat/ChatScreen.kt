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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.ChatThread
import bd.info.undal.app.ui.theme.CustomerPalette
import bd.info.undal.app.ui.theme.CustomerType

/**
 * C6 — the order thread.
 *
 * The layout is a chat because a chat is what people already know how to read, and the
 * differences from a consumer chat are all in the details:
 *
 *  * **A failed bubble stays.** It turns red, says "Not sent", and offers retry and
 *    discard. Removing it on failure is how a customer believes they complained.
 *  * **Quick replies are chips above the field**, not a menu: three thumb-reachable
 *    sentences that answer the nine things people actually ask.
 *  * **A closed order has no field.** It has one line — "Message support" — because a
 *    text box the server will refuse is worse than no text box.
 *  * **Day separators are sticky labels**, computed once per render against one instant,
 *    so midnight cannot split a conversation into two "Today"s.
 */
@Composable
fun ChatScreen(
    state: ChatUiState,
    nowMillis: Long,
    onDraft: (String) -> Unit,
    onSend: (String?) -> Unit,
    onRetry: (String) -> Unit,
    onDiscard: (String) -> Unit,
    onQuickReply: (QuickReply) -> Unit,
    onSupport: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val rows = state.rows(nowMillis)
    val list = rememberLazyListState()

    // New messages and the customer's own send both scroll to the end. `rows.size`
    // rather than the last id: the separator count changes when a day rolls over.
    LaunchedEffect(rows.size) {
        if (rows.isNotEmpty()) list.animateScrollToItem(rows.lastIndex)
    }

    Column(modifier = modifier.fillMaxSize().background(CustomerPalette.surface).imePadding()) {
        ChatHeader(state)

        if (state.message != null) {
            NoticeBar(state.message, onDismiss)
        }

        when {
            state.phase == ChatPhase.LOADING && rows.isEmpty() -> ChatSkeleton()
            state.phase == ChatPhase.FAILED && rows.isEmpty() -> ChatFailure()
            rows.isEmpty() -> EmptyThread(state.counterpart)
            else -> LazyColumn(
                state = list,
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
                modifier = Modifier.weight(1f),
            ) {
                items(rows, key = { it.key }) { row ->
                    when (row) {
                        is ChatThread.Row.Day -> DaySeparator(row.label)
                        is ChatThread.Row.Message -> Bubble(
                            row = row,
                            onRetry = onRetry,
                            onDiscard = onDiscard,
                        )
                    }
                }
            }
        }

        if (state.canReply) {
            if (state.quickReplies.isNotEmpty()) {
                QuickReplyStrip(state.quickReplies, onQuickReply)
            }
            Composer(state, onDraft, onSend)
        } else {
            ClosedFooter(onSupport)
        }
    }
}

@Composable
private fun ChatHeader(state: ChatUiState) {
    Surface(color = CustomerPalette.role, contentColor = Color.White) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text(
                state.header,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
            )
            Text(
                when {
                    !state.canReply -> "This order is finished — support can still help."
                    state.messages.isEmpty() -> "Nobody has written yet. Ask anything."
                    else -> "${state.messages.size} messages"
                },
                style = MaterialTheme.typography.labelSmall,
                color = Color.White.copy(alpha = 0.78f),
            )
        }
    }
}

@Composable
private fun NoticeBar(text: String, onDismiss: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(CustomerPalette.warningBg)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text,
            style = MaterialTheme.typography.bodySmall,
            color = CustomerPalette.warningInk,
            modifier = Modifier.weight(1f),
        )
        TextButton(onClick = onDismiss) { Text("OK", color = CustomerPalette.warningInk) }
    }
}

@Composable
private fun DaySeparator(label: String) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.Center,
    ) {
        Surface(shape = RoundedCornerShape(10.dp), color = CustomerPalette.surfaceAlt) {
            Text(
                label,
                style = MaterialTheme.typography.labelSmall,
                color = CustomerPalette.inkSoft,
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            )
        }
    }
}

@Composable
private fun Bubble(row: ChatThread.Row.Message, onRetry: (String) -> Unit, onDiscard: (String) -> Unit) {
    val failed = row.state == ChatThread.Row.Message.State.FAILED
    val bubbleColor = when {
        failed -> CustomerPalette.dangerBg
        row.mine -> CustomerPalette.role
        else -> CustomerPalette.surfaceAlt
    }
    val ink = when {
        failed -> CustomerPalette.danger
        row.mine -> Color.White
        else -> CustomerPalette.ink
    }
    // A tail is the last bubble of a sender's run: it gets the corner that points.
    val shape = if (row.mine) {
        RoundedCornerShape(14.dp, 14.dp, if (row.tail) 4.dp else 14.dp, 14.dp)
    } else {
        RoundedCornerShape(14.dp, 14.dp, 14.dp, if (row.tail) 4.dp else 14.dp)
    }

    Column(
        Modifier.fillMaxWidth().padding(top = if (row.tail) 6.dp else 1.dp),
        horizontalAlignment = if (row.mine) Alignment.End else Alignment.Start,
    ) {
        Surface(shape = shape, color = bubbleColor) {
            Column(Modifier.widthIn(max = 300.dp).padding(horizontal = 12.dp, vertical = 8.dp)) {
                Text(row.body, style = MaterialTheme.typography.bodyMedium, color = ink)
                Spacer(Modifier.height(2.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        ChatThread.timeOf(row.atMillis),
                        style = CustomerType.price,
                        color = ink.copy(alpha = 0.72f),
                    )
                    if (row.quickKey.isNotBlank()) {
                        Text(
                            "  ·  quick reply",
                            style = CustomerType.price,
                            color = ink.copy(alpha = 0.55f),
                        )
                    }
                }
            }
        }
        val note = ChatThread.bubbleNote(row.state, row.mine, row.tail, seen = false)
        if (note != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    note,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (failed) CustomerPalette.danger else CustomerPalette.inkSoft,
                    modifier = Modifier.padding(top = 2.dp),
                )
                if (failed) {
                    TextButton(onClick = { onRetry(row.token) }) {
                        Text("Retry", color = CustomerPalette.role, style = MaterialTheme.typography.labelSmall)
                    }
                    TextButton(onClick = { onDiscard(row.token) }) {
                        Text("Discard", color = CustomerPalette.inkSoft, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        }
    }
}

@Composable
private fun QuickReplyStrip(lines: List<QuickReply>, onPick: (QuickReply) -> Unit) {
    LazyColumn(
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier.fillMaxWidth().height(96.dp),
    ) {
        items(lines, key = { it.key }) { line ->
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = CustomerPalette.surfaceAlt,
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { onPick(line) },
            ) {
                Text(
                    line.body,
                    style = MaterialTheme.typography.bodySmall,
                    color = CustomerPalette.ink,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                )
            }
        }
    }
}

@Composable
private fun Composer(state: ChatUiState, onDraft: (String) -> Unit, onSend: (String?) -> Unit) {
    Surface(color = CustomerPalette.surfaceAlt) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
            Row(verticalAlignment = Alignment.Bottom) {
                OutlinedTextField(
                    value = state.draft,
                    onValueChange = onDraft,
                    placeholder = { Text("Write to ${state.counterpart}") },
                    maxLines = 4,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.height(0.dp))
                Button(
                    onClick = { onSend(null) },
                    enabled = state.canSend,
                    colors = ButtonDefaults.buttonColors(containerColor = CustomerPalette.role),
                    modifier = Modifier.padding(start = 8.dp),
                ) { Text("Send") }
            }
            val problem = state.draftProblem
            if (problem != null) {
                Text(
                    problem,
                    style = MaterialTheme.typography.labelSmall,
                    color = CustomerPalette.danger,
                    modifier = Modifier.padding(top = 4.dp),
                )
            }
        }
    }
}

@Composable
private fun ClosedFooter(onSupport: () -> Unit) {
    Surface(color = CustomerPalette.surfaceAlt) {
        Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                "This order's chat is closed.",
                style = MaterialTheme.typography.bodySmall,
                color = CustomerPalette.inkSoft,
            )
            TextButton(onClick = onSupport) { Text("Message support", color = CustomerPalette.role) }
        }
    }
}

@Composable
private fun EmptyThread(counterpart: String) {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("No messages yet", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(
            "Ask $counterpart anything about this order — where it is, what is in it, or " +
                "what to do if something is wrong.",
            style = MaterialTheme.typography.bodySmall,
            color = CustomerPalette.inkSoft,
        )
    }
}

@Composable
private fun ChatFailure() {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("Could not load this conversation", fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(
            "Check the connection and come back — nothing has been lost.",
            style = MaterialTheme.typography.bodySmall,
            color = CustomerPalette.inkSoft,
        )
    }
}

@Composable
private fun ChatSkeleton() {
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        repeat(5) {
            Surface(
                shape = RoundedCornerShape(14.dp),
                color = CustomerPalette.line.copy(alpha = 0.7f),
                modifier = Modifier.fillMaxWidth(if (it % 2 == 0) 0.7f else 0.55f).height(44.dp),
            ) {}
        }
    }
}
