package bd.info.undal.app.customer.invite

import androidx.compose.foundation.background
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
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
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
import bd.info.undal.app.core.ReferralCard
import bd.info.undal.app.ui.theme.CustomerPalette

/**
 * C10 — the invitation screen.
 *
 * The order of the blocks is the order of the argument the screen is making:
 *
 *  1. **What your friend gets**, first, because that is the sentence a customer repeats.
 *  2. **The code**, large and monospaced, with one share button. A code you cannot read out
 *     across a table is a code nobody uses.
 *  3. **How many invitations are left**, so the cap is never a surprise.
 *  4. **Who you are waiting on**, with the reminder after a week — the only growth mechanic a
 *     referral programme actually has.
 *  5. **Somebody else's code**, at the bottom: the customer who was invited opens this screen
 *     looking for a field, and it exists on the same screen as the card so the two never
 *     contradict each other about what a code is worth.
 *  6. **The streak**, which is the loyalty surface and belongs beside the invitation because
 *     both are about coming back.
 *
 * Every string that contains a number comes from the server or from `:core`; nothing here
 * formats money, and nothing here decides when a credit is granted.
 */
@Composable
fun InviteScreen(
    state: InviteUiState,
    onRefresh: () -> Unit,
    onShare: () -> Unit,
    onRedeem: () -> Unit,
    onCodeChange: (String) -> Unit,
    onDismissMessage: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(CustomerPalette.surface)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Invite a friend",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = CustomerPalette.ink,
                modifier = Modifier.weight(1f),
            )
            if (state.busy) {
                CircularProgressIndicator(
                    modifier = Modifier.height(18.dp),
                    strokeWidth = 2.dp,
                    color = CustomerPalette.accent,
                )
            } else {
                TextButton(onClick = onRefresh) {
                    Text("Refresh", color = CustomerPalette.accent)
                }
            }
        }

        state.message?.let { message ->
            NoticeCard(
                text = message,
                warning = state.underReview,
                onDismiss = onDismissMessage,
            )
        }

        Surface(
            color = CustomerPalette.surface,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    state.headline,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = CustomerPalette.ink,
                )
                Text(
                    state.rewardLine,
                    style = MaterialTheme.typography.bodyMedium,
                    color = CustomerPalette.inkSoft,
                )
                if (state.code.isNotBlank()) {
                    Spacer(Modifier.height(6.dp))
                    Surface(
                        color = CustomerPalette.surfaceSunken,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            state.code,
                            style = MaterialTheme.typography.headlineSmall,
                            fontWeight = FontWeight.Bold,
                            color = CustomerPalette.accent,
                            // Letter spacing is what makes twelve characters readable aloud.
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
                        )
                    }
                }
                Text(
                    state.capLine,
                    style = MaterialTheme.typography.labelLarge,
                    color = CustomerPalette.inkSoft,
                )
                if (state.earnedPoisha > 0) {
                    Text(
                        "Earned so far: ৳${state.earnedPoisha / 100}",
                        style = MaterialTheme.typography.labelLarge,
                        color = CustomerPalette.ok,
                    )
                }
                Spacer(Modifier.height(2.dp))
                Button(
                    onClick = onShare,
                    enabled = state.canShare && state.code.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(containerColor = CustomerPalette.accent),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        if (state.canShare) "Share the code" else "Invitations are paused",
                        color = CustomerPalette.surfaceAlt,
                    )
                }
            }
        }

        SectionCard(title = "Who you are waiting on") {
            Text(
                state.pendingLine,
                style = MaterialTheme.typography.bodyMedium,
                color = CustomerPalette.inkSoft,
            )
            state.invitations.forEach { invitation ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        invitation.inviteeName,
                        style = MaterialTheme.typography.bodyMedium,
                        color = CustomerPalette.ink,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        waitingLine(invitation),
                        style = MaterialTheme.typography.labelMedium,
                        color = if (invitation.reminderDue) {
                            CustomerPalette.warningInk
                        } else {
                            CustomerPalette.inkSoft
                        },
                    )
                }
            }
        }

        SectionCard(title = "Your week") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    state.streakBadge,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = CustomerPalette.ink,
                    modifier = Modifier.weight(1f),
                )
                if (state.longestWeeks > state.streakWeeks) {
                    Text(
                        "best ${state.longestWeeks}",
                        style = MaterialTheme.typography.labelMedium,
                        color = CustomerPalette.inkSoft,
                    )
                }
            }
            Text(
                state.streakLine.ifBlank {
                    if (state.orderedThisWeek) {
                        "This week is counted. Order again next week to keep it going."
                    } else {
                        "Order this week to start a streak."
                    }
                },
                style = MaterialTheme.typography.bodyMedium,
                color = CustomerPalette.inkSoft,
            )
        }

        SectionCard(title = "Were you invited?") {
            Text(
                "Paste the code a friend sent you. The credit comes off your first order once it is delivered.",
                style = MaterialTheme.typography.bodyMedium,
                color = CustomerPalette.inkSoft,
            )
            OutlinedTextField(
                value = state.codeInput,
                onValueChange = onCodeChange,
                singleLine = true,
                label = { Text("Invitation code") },
                // Twelve is the whole input; a field that accepts forty characters invites a
                // paste that will be refused, and the refusal looks like the customer's fault.
                isError = state.codeInput.isNotBlank() && !state.codeInputComplete,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedButton(
                onClick = onRedeem,
                enabled = state.codeInputComplete && !state.busy,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    if (state.codeInputComplete) "Use this code" else "Twelve characters",
                    color = CustomerPalette.accent,
                )
            }
        }
    }
}

/** A titled block, so the screen's five sections look like one family. */
@Composable
private fun SectionCard(title: String, content: @Composable () -> Unit) {
    Surface(
        color = CustomerPalette.surface,
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                title,
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                color = CustomerPalette.inkSoft,
            )
            content()
        }
    }
}

/**
 * A message card: a saved invitation, a held one, or a refusal.
 *
 * `warning` is reserved for the held-for-review case, where the customer has done nothing
 * wrong and the app must not use its error colour — a red box for "we are checking" teaches
 * people that the programme is broken.
 */
@Composable
private fun NoticeCard(text: String, warning: Boolean, onDismiss: () -> Unit) {
    Surface(
        color = if (warning) CustomerPalette.warningBg else CustomerPalette.surfaceSunken,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                text,
                style = MaterialTheme.typography.bodyMedium,
                color = if (warning) CustomerPalette.warningInk else CustomerPalette.accent,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = onDismiss) {
                Text("OK", color = CustomerPalette.accent)
            }
        }
    }
}

/**
 * How long one invitation has been waiting, in the customer's words.
 *
 * A week is the reminder threshold; below it the row is quiet, and above it the row says what
 * to do rather than how long it has been. "12 days waiting" is a fact; "still not ordered —
 * a nudge helps" is an instruction.
 */
private fun waitingLine(invitation: PendingInvitationDto): String = when {
    invitation.status == "qualified" -> "first order placed"
    invitation.reminderDue -> "still not ordered — a nudge helps"
    invitation.daysWaiting <= 0 -> "invited today"
    invitation.daysWaiting == 1 -> "invited yesterday"
    else -> "invited ${invitation.daysWaiting} days ago"
}

/** The share text, exposed for the caller that owns the clipboard. See `InviteViewModel`. */
fun shareTextFor(state: InviteUiState): String =
    state.shareText.ifBlank { ReferralCard.shareText(state.code, state.terms) }
