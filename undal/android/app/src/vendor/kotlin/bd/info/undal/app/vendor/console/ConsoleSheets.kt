package bd.info.undal.app.vendor.console

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.ui.theme.VendorPalette
import bd.info.undal.app.vendor.data.MenuStatusDto
import bd.info.undal.app.vendor.data.ReviewRowDto

/**
 * C4 — the 86 sheet: why, and until when.
 *
 * Three reasons in one tap ("out of stock", "kitchen overloaded", "waiting on the market") and
 * a free-text field for the rest, because a cook will not type a sentence during a rush. The
 * time is optional and defaults to *nothing*, which the row renders as "until you say
 * otherwise" — the honest answer when the delivery has not been called.
 */
@Composable
fun BlackoutSheet(
    item: MenuStatusDto,
    busy: Boolean,
    onConfirm: (reason: String, endsAtMillis: Long?, minutes: Int?) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val presets = listOf("Out of stock", "Kitchen overloaded", "Waiting on the market")
    var reason by remember(item.itemId) { mutableStateOf("") }
    var chosen by remember(item.itemId) { mutableStateOf<String?>(null) }
    var window by remember(item.itemId) { mutableStateOf<Int?>(null) }
    val effective = chosen ?: reason
    val windows = listOf(30, 60, 120)

    Surface(
        color = VendorPalette.surface,
        shape = RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(20.dp)) {
            Text("86 — ${item.name}", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(4.dp))
            Text(
                "Customers stop seeing it immediately. Nothing is deleted.",
                style = MaterialTheme.typography.bodySmall,
                color = VendorPalette.inkSoft,
            )
            Spacer(Modifier.height(14.dp))

            Text("Why", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                presets.take(2).forEach { preset ->
                    PresetChip(preset, chosen == preset) {
                        chosen = preset
                        reason = ""
                    }
                }
            }
            Spacer(Modifier.height(6.dp))
            PresetChip(presets[2], chosen == presets[2]) {
                chosen = presets[2]
                reason = ""
            }
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = reason,
                onValueChange = {
                    reason = it.take(120)
                    chosen = null
                },
                label = { Text("Or say it in your own words") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )

            Spacer(Modifier.height(14.dp))
            Text("Back when", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                windows.forEach { minutes ->
                    PresetChip("$minutes min", window == minutes) { window = minutes }
                }
                PresetChip("Don't know", window == null) { window = null }
            }

            Spacer(Modifier.height(18.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                TextButton(onClick = onDismiss, modifier = Modifier.weight(1f)) { Text("Cancel") }
                Button(
                    onClick = {
                        val endsAt = window?.let { mins -> System.currentTimeMillis() + mins * 60_000L }
                        onConfirm(effective, endsAt, window)
                    },
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.danger),
                    modifier = Modifier.weight(2f),
                ) { Text(if (busy) "Saving…" else "Mark sold out") }
            }
        }
    }
}

@Composable
private fun PresetChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = if (selected) VendorPalette.role else VendorPalette.surfaceAlt,
        contentColor = if (selected) Color.White else VendorPalette.ink,
    ) {
        TextButton(onClick = onClick) {
            Text(
                label,
                style = MaterialTheme.typography.labelMedium,
                color = if (selected) Color.White else VendorPalette.ink,
            )
        }
    }
}

/**
 * C5 — the review queue.
 *
 * Unanswered first, and only two-star-and-under is marked red: a five-star review with no
 * answer is a missed thank-you, not a problem, and colouring both the same teaches a manager
 * to ignore the colour. The answer field is inline because a modal loses the review's text.
 */
@Composable
fun ConsoleReviewsScreen(
    state: ConsoleUiState,
    onReply: (reviewId: String, body: String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxSize().background(VendorPalette.surface)) {
        Surface(color = VendorPalette.role, contentColor = Color.White) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Reviews", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                    Text(
                        state.reviewBadge ?: "Nothing to answer",
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White.copy(alpha = 0.78f),
                    )
                }
            }
        }
        if (state.reviews.isEmpty()) {
            EmptyReviews()
            return@Column
        }
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            val unanswered = state.reviews.filter { !it.answered }
            val answered = state.reviews.filter { it.answered }
            if (unanswered.isNotEmpty()) item { Label("Waiting for you · ${unanswered.size}") }
            items(unanswered, key = { it.reviewId }) { review ->
                ReviewCard(review, onReply)
            }
            if (answered.isNotEmpty()) item { Label("Answered · ${answered.size}") }
            items(answered, key = { it.reviewId }) { review ->
                ReviewCard(review, onReply)
            }
        }
    }
}

@Composable
private fun Label(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.Bold,
        color = VendorPalette.inkSoft,
        modifier = Modifier.padding(top = 6.dp),
    )
}

@Composable
private fun ReviewCard(review: ReviewRowDto, onReply: (String, String) -> Unit) {
    var draft by remember(review.reviewId) { mutableStateOf("") }
    var answering by remember(review.reviewId) { mutableStateOf(false) }
    val unhappy = review.stars <= 2

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = VendorPalette.surfaceAlt,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "★".repeat(review.stars.coerceIn(0, 5)),
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (unhappy) VendorPalette.danger else VendorPalette.ok,
                )
                Spacer(Modifier.height(0.dp))
                Text(
                    "  ${review.orderNumber}",
                    style = MaterialTheme.typography.labelSmall,
                    color = VendorPalette.inkSoft,
                    modifier = Modifier.weight(1f),
                )
            }
            if (review.body.isNotBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(review.body, style = MaterialTheme.typography.bodyMedium)
            }
            if (review.answered) {
                Spacer(Modifier.height(10.dp))
                Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = VendorPalette.surface,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(Modifier.padding(10.dp)) {
                        Text(
                            "Your answer",
                            style = MaterialTheme.typography.labelSmall,
                            color = VendorPalette.inkSoft,
                        )
                        Text(review.replyBody, style = MaterialTheme.typography.bodySmall)
                    }
                }
            } else if (answering) {
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = draft,
                    onValueChange = { draft = it.take(600) },
                    label = { Text("Your answer — the customer sees this") },
                    minLines = 2,
                    modifier = Modifier.fillMaxWidth(),
                )
                Row {
                    TextButton(onClick = { answering = false }) { Text("Cancel") }
                    Spacer(Modifier.height(0.dp))
                    Button(
                        onClick = {
                            onReply(review.reviewId, draft)
                            answering = false
                        },
                        enabled = draft.trim().length >= 4,
                        colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role),
                    ) { Text("Send") }
                }
            } else {
                Spacer(Modifier.height(8.dp))
                TextButton(onClick = { answering = true }) {
                    Text("Answer", color = VendorPalette.role)
                }
            }
        }
    }
}

@Composable
private fun EmptyReviews() {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("No reviews yet", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(
            "Customers can rate a delivered order for two weeks.",
            style = MaterialTheme.typography.bodySmall,
            color = VendorPalette.inkSoft,
        )
    }
}
