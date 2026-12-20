package bd.info.undal.app.customer.money

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import bd.info.undal.app.customer.AddressesScreen
import bd.info.undal.app.customer.data.AddressDto
import bd.info.undal.app.customer.data.WalletDto
import bd.info.undal.app.customer.data.WalletEntryDto
import bd.info.undal.app.ui.theme.CustomerPalette
import bd.info.undal.app.ui.theme.CustomerType

/**
 * The wallet — R49.
 *
 * Four things, in the order a customer asks them: **the balance**, then **where it came from**
 * (grouped by the kind of grant, not by date), then **the rows themselves** with the platform's own
 * memo on each, then — last and smallest — the standing note that credit is spent on an order and
 * never paid out as cash.
 *
 * The balance is drawn in [CustomerType.total] because it is a total, and totals are the one place
 * the customer app uses the large monospaced face. Burgundy (`CustomerPalette.accent`) is money;
 * a `spend` row uses the ink, not a colour of its own, so the sheet is never read as two currencies.
 *
 * Every amount carries a leading word ("Referrals ৳100", never a bare number beside a bare label):
 * colour is never the only channel, per `07` §1.
 */
@Composable
fun WalletScreen(
    state: MoneyUiState,
    onRetry: () -> Unit,
    onReorder: (orderId: String) -> Unit,
    onDismissReport: () -> Unit,
    onAcknowledgeUncertain: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var confirmOrderId by remember { mutableStateOf<String?>(null) }
    confirmOrderId?.let { id ->
        AlertDialog(
            onDismissRequest = { confirmOrderId = null },
            title = { Text("Replace your basket?") },
            text = { Text("This replaces your current basket with available items at today's prices. Choices and notes from the old order may not be restored; check them before checkout.") },
            confirmButton = { TextButton(onClick = { confirmOrderId = null; onReorder(id) }) { Text("Replace basket") } },
            dismissButton = { TextButton(onClick = { confirmOrderId = null }) { Text("Cancel") } },
        )
    }
    Column(
        modifier = modifier
            .fillMaxSize()
            .background(CustomerPalette.surface)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Header(onBack, enabled = (state as? MoneyUiState.Ready)?.busyOrderId == null)

        when (state) {
            MoneyUiState.Loading -> Loading()
            is MoneyUiState.Ready -> Ready(
                wallet = state.wallet,
                orders = state.orders,
                busyOrderId = state.busyOrderId,
                reorderUncertain = state.reorderUncertain,
                report = state.report,
                note = state.note,
                onReorder = { confirmOrderId = it },
                onDismissReport = onDismissReport,
                onAcknowledgeUncertain = onAcknowledgeUncertain,
            )
            is MoneyUiState.Failed -> Failure(
                text = state.text,
                textBn = state.textBn,
                retryable = state.retryable,
                onRetry = onRetry,
            )
            is MoneyUiState.Unreachable -> Failure(
                text = state.text,
                textBn = state.textBn,
                retryable = false,
                onRetry = onRetry,
            )
        }
    }
}

/**
 * The You tab: the wallet's door, then the address book — R49.
 *
 * Composed here rather than in `MainActivity` so the tab owns its own layout, and so the wallet
 * row and the wallet screen cannot drift apart: both read [MoneyUiState], and a row that promises
 * a balance the screen does not show is the kind of lie a customer finds at checkout.
 *
 * The address book keeps its own screen untouched — `OrderScreens.kt` is at the file-size gate's
 * edge, and a row that opens the wallet is the wallet's business, not the address book's.
 */
@Composable
fun YouTab(
    wallet: MoneyUiState,
    addresses: List<AddressDto>,
    onOpenWallet: () -> Unit,
    onMakeDefault: (String) -> Unit,
    onAddAddress: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val ready = wallet as? MoneyUiState.Ready
    // A figure only when there is one to show: `hasCredit` is the guard, so "৳0 to spend" is never
    // written, and a wallet that failed to load describes itself instead of quoting a balance.
    val balanceLabel = ready?.wallet?.takeIf { it.hasCredit && it.entries.size < 200 }?.let { MoneyPresenter.balanceLabel(it) }

    Column(modifier.fillMaxSize().background(CustomerPalette.surface)) {
        WalletEntryRow(
            balanceLabel = balanceLabel,
            onOpen = onOpenWallet,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
        )
        AddressesScreen(
            addresses = addresses,
            onMakeDefault = onMakeDefault,
            onAdd = onAddAddress,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
private fun Header(onBack: () -> Unit, enabled: Boolean) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = "Wallet",
                color = CustomerPalette.ink,
                fontSize = 22.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = "What the platform owes you, and what you can spend it on",
                color = CustomerPalette.inkSoft,
                fontSize = 13.sp,
            )
        }
        // `Close` rather than a chevron, matching the delivery-window sheet: the button says what
        // it does, and an icon alone is an affordance a screen reader cannot name.
        TextButton(onClick = onBack, enabled = enabled) { Text("Close", color = CustomerPalette.role) }
    }
}

/**
 * The row on the You tab that opens the wallet — R49.
 *
 * [balanceLabel] is null when the wallet has not been read *and* when it holds nothing, and the
 * row then describes itself instead of quoting a figure. "৳0 to spend" is a sentence that reads as
 * a mistake, and a customer who has ৳110 of credit and is told they have none will not spend it.
 */
@Composable
fun WalletEntryRow(balanceLabel: String?, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(CustomerPalette.surfaceAlt)
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = "Wallet",
                    color = CustomerPalette.ink,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    text = when (balanceLabel) {
                        null -> "Credit, refunds and order again"
                        else -> "$balanceLabel credit · order again"
                    },
                    color = CustomerPalette.inkSoft,
                    fontSize = 12.sp,
                )
            }
            Spacer(Modifier.width(10.dp))
            TextButton(onClick = onOpen) { Text("Open", color = CustomerPalette.role) }
        }
    }
}

@Composable
private fun Loading() {
    Box(
        modifier = Modifier.fillMaxWidth().heightIn(min = 160.dp),
        contentAlignment = Alignment.Center,
    ) {
        CircularProgressIndicator(color = CustomerPalette.ink)
    }
}

@Composable
private fun Failure(text: String, textBn: String, retryable: Boolean, onRetry: () -> Unit) {
    Card {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                text = text,
                color = CustomerPalette.ink,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(text = textBn, color = CustomerPalette.inkSoft, fontSize = 13.sp)
            if (retryable) {
                Spacer(Modifier.height(4.dp))
                Button(
                    onClick = onRetry,
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = CustomerPalette.ink,
                        contentColor = Color.White,
                    ),
                ) { Text("Try again") }
            }
        }
    }
}

@Composable
private fun Ready(
    wallet: WalletDto,
    orders: List<bd.info.undal.app.customer.data.OrderDto>,
    busyOrderId: String?,
    reorderUncertain: Boolean,
    report: ReorderReport?,
    note: MoneyNote?,
    onReorder: (orderId: String) -> Unit,
    onDismissReport: () -> Unit,
    onAcknowledgeUncertain: () -> Unit,
) {
    Balance(wallet)
    if (wallet.entries.size >= 200) {
        Text("Only the latest 200 entries are included. This balance may be incomplete.", color = CustomerPalette.warningInk)
    }
    note?.let { NoteBar(it) }
    if (reorderUncertain) {
        TextButton(onClick = onAcknowledgeUncertain) { Text("I checked my basket — allow reorder") }
    }
    report?.let { ReportCard(it, onDismissReport) }

    val kindRows = MoneyPresenter.kindRows(wallet)
    if (kindRows.isNotEmpty()) {
        SectionTitle("Where it came from")
        kindRows.forEach { row -> KindCard(row) }
    }

    val groups = MoneyPresenter.entryGroups(wallet)
    if (groups.isNotEmpty()) {
        SectionTitle("Every entry")
        groups.forEach { group -> EntryGroupCard(group) }
    } else {
        EmptyWallet()
    }

    val reorderable = MoneyPresenter.reorderable(orders)
    if (reorderable.isNotEmpty()) {
        SectionTitle("Order again")
        reorderable.take(6).forEach { order ->
            ReorderRow(
                order = order,
                busy = busyOrderId == order.id,
                enabled = busyOrderId == null && !reorderUncertain,
                onReorder = onReorder,
            )
        }
    }

    FootNote(MoneySentences.CREDIT_NEVER_CASH)
}

@Composable
private fun Balance(wallet: WalletDto) {
    val accessibilityLabel = if (wallet.entries.size >= 200) "Recent-entry balance, may be incomplete" else "Wallet balance"
    Card {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                text = if (wallet.entries.size >= 200) "Recent-entry balance (may be incomplete)" else "Balance",
                color = CustomerPalette.inkSoft,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = MoneyPresenter.balanceLabel(wallet),
                style = CustomerType.total,
                color = CustomerPalette.accent,
                modifier = Modifier.semantics {
                    contentDescription =
                        "$accessibilityLabel ${MoneyPresenter.balanceLabel(wallet)}"
                },
            )
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                SummaryCell("Granted", MoneyPresenter.grantedLabel(wallet))
                SummaryCell("Spent", MoneyPresenter.spentLabel(wallet))
            }
        }
    }
}

@Composable
private fun SummaryCell(label: String, amount: String) {
    Column {
        Text(text = label, color = CustomerPalette.inkSoft, fontSize = 11.sp)
        Text(
            text = amount,
            color = CustomerPalette.ink,
            fontSize = 15.sp,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

@Composable
private fun NoteBar(note: MoneyNote) {
    val background = when (note.tone) {
        MoneyNote.Tone.Refusal -> CustomerPalette.dangerBg
        MoneyNote.Tone.Waiting -> CustomerPalette.warningBg
        MoneyNote.Tone.Progress -> CustomerPalette.surfaceSunken
    }
    val ink = when (note.tone) {
        MoneyNote.Tone.Refusal -> CustomerPalette.danger
        MoneyNote.Tone.Waiting -> CustomerPalette.warningInk
        MoneyNote.Tone.Progress -> CustomerPalette.ink
    }
    val word = when (note.tone) {
        // The tone's own leading word, because a coloured bar is not an explanation on its own.
        MoneyNote.Tone.Refusal -> "Refused"
        MoneyNote.Tone.Waiting -> "Waiting"
        MoneyNote.Tone.Progress -> "Done"
    }
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(background)
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(text = word, color = ink, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            Text(text = note.text, color = ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            Text(text = note.textBn, color = ink, fontSize = 12.sp)
        }
    }
}

@Composable
private fun ReportCard(report: ReorderReport, onDismiss: () -> Unit) {
    Card {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                text = if (report.storeName.isBlank()) {
                    "${report.added} item(s) added to your basket"
                } else {
                    "${report.added} item(s) from ${report.storeName} added to your basket"
                },
                color = CustomerPalette.ink,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
            )
            if (report.skipped.isNotEmpty()) {
                Text(
                    text = "${report.skipped.size} could not be added:",
                    color = CustomerPalette.inkSoft,
                    fontSize = 12.sp,
                )
                report.skipped.forEach { line ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            text = line.name.ifBlank { "an item" },
                            color = CustomerPalette.ink,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.width(120.dp),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = line.reason,
                            color = CustomerPalette.inkSoft,
                            fontSize = 12.sp,
                        )
                    }
                }
            }
            Spacer(Modifier.height(2.dp))
            TextButton(onClick = onDismiss) {
                Text("Close", color = CustomerPalette.ink)
            }
        }
    }
}

@Composable
private fun KindCard(row: KindRow) {
    Card {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = row.label,
                    color = CustomerPalette.ink,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(text = row.sentence, color = CustomerPalette.inkSoft, fontSize = 12.sp)
            }
            Spacer(Modifier.width(12.dp))
            Text(
                text = row.amountLabel,
                color = CustomerPalette.ink,
                fontSize = 15.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

@Composable
private fun EntryGroupCard(group: EntryGroup) {
    Card {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = group.label,
                    color = CustomerPalette.ink,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = MoneyPresenter.label(group.totalPoisha),
                    color = CustomerPalette.inkSoft,
                    fontSize = 13.sp,
                    fontFamily = FontFamily.Monospace,
                )
            }
            group.entries.forEach { entry -> EntryRow(entry) }
        }
    }
}

@Composable
private fun EntryRow(entry: WalletEntryDto) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Top,
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = entry.memo.ifBlank { entry.creditKind.label },
                color = CustomerPalette.ink,
                fontSize = 13.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (entry.at.isNotBlank()) {
                Text(
                    text = entry.at,
                    color = CustomerPalette.inkFaint,
                    fontSize = 11.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Spacer(Modifier.width(10.dp))
        Text(
            // A spend row keeps its sign: hiding it would make the balance look like it grew.
            text = (if (entry.isGrant) "" else "−") + MoneyPresenter.label(kotlin.math.abs(entry.amountPoisha)),
            color = if (entry.isGrant) CustomerPalette.ink else CustomerPalette.inkSoft,
            fontSize = 13.sp,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

@Composable
private fun ReorderRow(
    order: bd.info.undal.app.customer.data.OrderDto,
    busy: Boolean,
    enabled: Boolean,
    onReorder: (String) -> Unit,
) {
    Card {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = order.storeName.ifBlank { "an order" },
                    color = CustomerPalette.ink,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = "#${order.number.ifBlank { order.id.take(6) }}" +
                        if (order.itemCount > 0) " · ${order.itemCount} item(s)" else "",
                    color = CustomerPalette.inkSoft,
                    fontSize = 12.sp,
                )
            }
            if (busy) {
                CircularProgressIndicator(
                    modifier = Modifier.size(18.dp),
                    color = CustomerPalette.ink,
                    strokeWidth = 2.dp,
                )
            } else {
                Button(
                    onClick = { onReorder(order.id) },
                    enabled = enabled,
                    modifier = Modifier.height(40.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = CustomerPalette.ink,
                        contentColor = Color.White,
                    ),
                ) { Text("Order again", fontSize = 13.sp) }
            }
        }
    }
}

@Composable
private fun EmptyWallet() {
    Card {
        Text(
            text = "No credit yet. Referrals, refunds and goodwill all land here.",
            color = CustomerPalette.inkSoft,
            fontSize = 13.sp,
        )
    }
}

@Composable
private fun FootNote(sentence: MoneySentence) {
    Text(
        text = sentence.text,
        color = CustomerPalette.inkFaint,
        fontSize = 11.sp,
        modifier = Modifier.padding(vertical = 4.dp),
    )
}

@Composable
private fun SectionTitle(text: String) {
    Text(
        text = text,
        color = CustomerPalette.inkSoft,
        fontSize = 12.sp,
        fontWeight = FontWeight.Bold,
    )
}

@Composable
private fun Card(content: @Composable () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(CustomerPalette.surfaceAlt)
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) { content() }
}

/** Local money formatting for a row; the balance and totals use [MoneyPresenter]. */
