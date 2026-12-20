package bd.info.undal.app.customer.money

import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.customer.data.CreditKind
import bd.info.undal.app.customer.data.MoneyApiContract
import bd.info.undal.app.customer.data.OrderDto
import bd.info.undal.app.customer.data.ReorderDto
import bd.info.undal.app.customer.data.WalletDto
import bd.info.undal.app.customer.data.WalletEntryDto
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * R49 — the customer's money: what they have, where it came from, and ordering it all again.
 *
 * Two reads and one write, and the shape of the state follows from what a customer actually asks:
 * **"what is my balance"** (the wallet), **"where did it come from"** (the entries, grouped by the
 * kind of grant rather than by date, because that is the question), and **"can I just have last
 * week's basket again"** (reorder).
 *
 * The wallet and the history are read together but *fail separately*: a customer who cannot see
 * their balance because a history read timed out is a screen that broke for a secondary reason.
 * The balance arrives, and a note says the orders did not.
 */
sealed interface MoneyUiState {
    data object Loading : MoneyUiState

    data class Ready(
        val wallet: WalletDto,
        val orders: List<OrderDto>,
        /** The order a reorder is in flight for, so the row can say "adding…" and refuse a second tap. */
        val busyOrderId: String? = null,
        val reorderUncertain: Boolean = false,
        val report: ReorderReport? = null,
        val note: MoneyNote? = null,
    ) : MoneyUiState

    data class Failed(val text: String, val textBn: String, val retryable: Boolean) : MoneyUiState

    data class Unreachable(val text: String, val textBn: String) : MoneyUiState
}

/**
 * What a reorder did.
 *
 * Carries the store's name and the skipped lines, because "3 added" on its own is the half of the
 * answer that gets a customer to checkout with a basket they did not expect.
 */
data class ReorderReport(
    val orderId: String,
    val storeName: String,
    val added: Int,
    val skipped: List<bd.info.undal.app.customer.data.SkippedLineDto>,
) {
    val isWhole: Boolean get() = skipped.isEmpty() && added > 0
}

data class MoneyNote(val text: String, val textBn: String, val tone: Tone) {
    enum class Tone { Progress, Refusal, Waiting }
}

class MoneyViewModel(
    private val api: MoneyApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow<MoneyUiState>(MoneyUiState.Loading)
    val state: StateFlow<MoneyUiState> = _state.asStateFlow()
    private var reorderUncertain = false
    private var loadGeneration = 0

    /** Read the wallet and the history. Safe on every resume. */
    fun load() {
        if ((_state.value as? MoneyUiState.Ready)?.busyOrderId != null) return
        val generation = ++loadGeneration
        _state.value = MoneyUiState.Loading
        scope.launch {
            val wallet = api.wallet()
            if (generation != loadGeneration) return@launch
            val balance = when (wallet) {
                is ApiResult.Ok -> wallet.value
                is ApiResult.Err -> {
                    _state.value = wallet.error.toState()
                    return@launch
                }
            }
            val history = api.orders()
            if (generation != loadGeneration) return@launch
            when (history) {
                is ApiResult.Ok -> _state.value = MoneyUiState.Ready(
                    wallet = balance,
                    orders = history.value,
                    reorderUncertain = reorderUncertain,
                    note = if (reorderUncertain) uncertainNote() else null,
                )
                is ApiResult.Err -> _state.value = MoneyUiState.Ready(
                    wallet = balance,
                    orders = emptyList(),
                    reorderUncertain = reorderUncertain,
                    // The balance is the reason this screen exists. Losing it because a history
                    // read failed would be a screen that broke for a secondary reason.
                    note = if (reorderUncertain) uncertainNote() else MoneyNote(
                        text = MoneySentences.HISTORY_FAILED.text,
                        textBn = MoneySentences.HISTORY_FAILED.textBn,
                        tone = MoneyNote.Tone.Waiting,
                    ),
                )
            }
        }
    }

    /**
     * Put an old order's lines back in the basket.
     *
     * One at a time: two reorders in flight would produce one basket and two reports, and the
     * customer would read the second one as the whole truth. The report is the point of the call —
     * `added` and `skipped` are what the server decided, and the phone's job is to show both
     * halves rather than to guess which lines still exist.
     */
    fun reorder(orderId: String) {
        val ready = _state.value as? MoneyUiState.Ready ?: return
        if (ready.busyOrderId != null || reorderUncertain) return

        val order = ready.orders.firstOrNull { it.id == orderId }
        _state.value = ready.copy(busyOrderId = orderId, report = null, note = null)
        scope.launch {
            when (val result = api.reorder(orderId)) {
                is ApiResult.Ok -> {
                    val report = ReorderReport(
                        orderId = orderId,
                        storeName = order?.storeName ?: "",
                        added = result.value.added,
                        skipped = result.value.skipped,
                    )
                    _state.value = MoneyUiState.Ready(
                        wallet = ready.wallet,
                        orders = ready.orders,
                        report = report,
                        note = noteFor(report, result.value),
                    )
                }
                is ApiResult.Err -> when (val error = result.error) {
                    // A failed response does not establish whether the server committed the write.
                    is ApiError.Offline, is ApiError.Transient -> {
                        reorderUncertain = true
                        _state.value = ready.copy(reorderUncertain = true, note = uncertainNote())
                    }
                    is ApiError.Unauthorized -> _state.value = error.toState()
                    is ApiError.Refused -> _state.value = ready.copy(
                        note = MoneyNote(
                            text = error.message,
                            textBn = MoneySentences.REORDER_REFUSED.textBn,
                            tone = MoneyNote.Tone.Refusal,
                        ),
                    )
                }
            }
        }
    }

    /**
     * The sentence that goes with a report.
     *
     * Three cases, because they need three different tones: the whole order came back (progress),
     * some of it did not (a refusal, in the sense that the platform refused part of it — and the
     * skipped lines are listed beside it), and nothing came back at all (a refusal that has to
     * stop the customer walking to checkout with an empty basket).
     */
    private fun noteFor(report: ReorderReport, result: ReorderDto): MoneyNote? = when {
        result.addedNothing -> MoneyNote(
            text = MoneySentences.REORDER_NOTHING.text,
            textBn = MoneySentences.REORDER_NOTHING.textBn,
            tone = MoneyNote.Tone.Refusal,
        )
        report.skipped.isNotEmpty() -> MoneyNote(
            text = MoneySentences.REORDER_PARTIAL.text,
            textBn = MoneySentences.REORDER_PARTIAL.textBn,
            tone = MoneyNote.Tone.Refusal,
        )
        report.added > 0 -> MoneyNote(
            text = MoneySentences.REORDER_WHOLE.text,
            textBn = MoneySentences.REORDER_WHOLE.textBn,
            tone = MoneyNote.Tone.Progress,
        )
        else -> null
    }

    private fun uncertainNote() = MoneyNote(
        text = MoneySentences.REORDER_OFFLINE.text,
        textBn = MoneySentences.REORDER_OFFLINE.textBn,
        tone = MoneyNote.Tone.Waiting,
    )

    /** Explicit acknowledgement after the customer has checked the basket. */
    fun acknowledgeUncertainReorder() {
        val ready = _state.value as? MoneyUiState.Ready ?: return
        if (!reorderUncertain) return
        reorderUncertain = false
        _state.value = ready.copy(reorderUncertain = false, note = null)
    }

    fun dismissReport() {
        val ready = _state.value as? MoneyUiState.Ready ?: return
        _state.value = ready.copy(report = null, note = if (reorderUncertain) uncertainNote() else null)
    }

    private fun ApiError.toState(): MoneyUiState = when (this) {
        is ApiError.Offline -> MoneyUiState.Failed(
            text = MoneySentences.OFFLINE.text,
            textBn = MoneySentences.OFFLINE.textBn,
            retryable = true,
        )
        is ApiError.Unauthorized -> MoneyUiState.Unreachable(
            text = MoneySentences.SESSION_ENDED.text,
            textBn = MoneySentences.SESSION_ENDED.textBn,
        )
        is ApiError.Transient -> MoneyUiState.Failed(
            text = MoneySentences.NO_ANSWER.text,
            textBn = MoneySentences.NO_ANSWER.textBn,
            retryable = true,
        )
        is ApiError.Refused -> MoneyUiState.Failed(
            text = message,
            textBn = MoneySentences.REFUSED.textBn,
            retryable = status >= 500,
        )
    }
}

data class MoneySentence(val text: String, val textBn: String)

object MoneySentences {
    val OFFLINE = MoneySentence(
        "You are offline. Your wallet could not be loaded.",
        "আপনি অফলাইন। আপনার ওয়ালেট লোড করা যায়নি।",
    )
    val NO_ANSWER = MoneySentence(
        "The platform did not answer.",
        "প্ল্যাটফর্ম সাড়া দেয়নি।",
    )
    val SESSION_ENDED = MoneySentence(
        "Your session ended. Sign in again to see your wallet.",
        "আপনার সেশন শেষ হয়েছে। ওয়ালেট দেখতে আবার সাইন ইন করুন।",
    )
    val REFUSED = MoneySentence(
        "The platform refused that.",
        "প্ল্যাটফর্ম এটি প্রত্যাখ্যান করেছে।",
    )
    val HISTORY_FAILED = MoneySentence(
        "Your balance is here; your order history did not load.",
        "আপনার ব্যালেন্স এখানে আছে; অর্ডারের তালিকা আসেনি।",
    )
    val REORDER_WHOLE = MoneySentence(
        "Everything from that order is in your basket.",
        "সেই অর্ডারের সব কিছু আপনার ঝুড়িতে আছে।",
    )
    val REORDER_PARTIAL = MoneySentence(
        "Some of that order could not be added. Check the reasons below.",
        "সেই অর্ডারের কিছু যোগ করা যায়নি। নিচে কারণ দেখুন।",
    )
    val REORDER_NOTHING = MoneySentence(
        "Nothing from that order can be ordered again.",
        "সেই অর্ডারের কিছুই আবার অর্ডার করা যাবে না।",
    )
    val REORDER_OFFLINE = MoneySentence(
        "We could not confirm the reorder. Check your basket before trying again.",
        "অর্ডারটি যোগ হয়েছে কি না নিশ্চিত হওয়া যায়নি। আবার চেষ্টার আগে ঝুড়ি দেখুন।",
    )
    val REORDER_REFUSED = MoneySentence(
        "That order could not be added again.",
        "অর্ডারটি আবার যোগ করা যায়নি।",
    )
    val CREDIT_NEVER_CASH = MoneySentence(
        "Credit is spent on an order. It is never paid out as cash.",
        "ক্রেডিট অর্ডারে খরচ হয়। কখনও নগদ ফেরত দেওয়া হয় না।",
    )
}

/**
 * The wallet screen's arithmetic and its ordering rules, as pure functions.
 *
 * Split out of the composable so a test can hold them without a device — a screen that totals its
 * own ledger rows is a screen nobody can prove.
 */
object MoneyPresenter {

    /** Any poisha figure, as the customer reads it. One formatter for the whole screen. */
    fun label(poisha: Long): String =
        if (poisha < 0) "−" + MoneyFormat.format(Money(-poisha)) else MoneyFormat.format(Money(poisha))

    fun balanceLabel(wallet: WalletDto): String = MoneyFormat.format(Money(wallet.balancePoisha))

    fun grantedLabel(wallet: WalletDto): String = MoneyFormat.format(Money(wallet.grantedPoisha))

    fun spentLabel(wallet: WalletDto): String = MoneyFormat.format(Money(wallet.spentPoisha))

    /**
     * The breakdown, biggest first, zero kinds left out.
     *
     * Ordered by size rather than by the server's key order because "where did this come from" is
     * answered by the largest grant first, and a `Map`'s iteration order is not a promise.
     */
    fun kindRows(wallet: WalletDto): List<KindRow> =
        wallet.byKind.entries
            .filter { it.value != 0L }
            .sortedByDescending { kotlin.math.abs(it.value) }
            .map { entry ->
                val kind = CreditKind.of(entry.key)
                KindRow(
                    kind = kind,
                    label = kind.label,
                    sentence = kind.sentence,
                    poisha = entry.value,
                )
            }

    /**
     * The entries, grouped by kind rather than by date.
     *
     * `shared-math`'s docstring makes the same choice for the same reason: "where did this come
     * from" is the question, not "when". Within a group the server's order is kept, which is
     * newest first.
     */
    fun entryGroups(wallet: WalletDto): List<EntryGroup> {
        val order = mutableListOf<CreditKind>()
        val grouped = linkedMapOf<CreditKind, MutableList<WalletEntryDto>>()
        for (entry in wallet.entries) {
            val kind = entry.creditKind
            if (grouped[kind] == null) {
                grouped[kind] = mutableListOf()
                order += kind
            }
            grouped[kind]?.add(entry)
        }
        return order.map { kind ->
            EntryGroup(
                kind = kind,
                label = kind.label,
                sentence = kind.sentence,
                entries = grouped[kind] ?: emptyList(),
            )
        }
    }

    /**
     * Which orders may be offered "order again".
     *
     * Delivered only. A cancelled order has a refund path, and offering a reorder on it invites a
     * customer to pay twice for the same complaint; an order still in the kitchen is already in the
     * basket they paid for.
     */
    fun reorderable(orders: List<OrderDto>): List<OrderDto> = orders.filter { it.status == "delivered" }

    /**
     * How much of the wallet one order may consume.
     *
     * Never more than the order total, because the platform does not hand cash back through a
     * wallet: ৳100 of credit against a ৳60 order leaves ৳40 in the wallet, not ৳40 in the
     * customer's bKash. This is `shared-math`'s `creditAllowance`, and
     * `undal/test/android-wallet-parity.test.ts` runs the TypeScript over the same cases and
     * compares, so the checkout toggle and the server cannot drift apart.
     */
    fun allowance(orderTotalPoisha: Long, balancePoisha: Long): Long {
        if (orderTotalPoisha <= 0 || balancePoisha <= 0) return 0
        return minOf(orderTotalPoisha, balancePoisha)
    }

    fun allowanceLabel(orderTotalPoisha: Long, wallet: WalletDto): String =
        MoneyFormat.format(Money(allowance(orderTotalPoisha, wallet.balancePoisha)))
}

data class KindRow(
    val kind: CreditKind,
    val label: String,
    val sentence: String,
    val poisha: Long,
) {
    /** Absolute, because a `spend` row's sign is the ledger's business, not the reader's. */
    val amountLabel: String get() = MoneyFormat.format(Money(kotlin.math.abs(poisha)))
}

data class EntryGroup(
    val kind: CreditKind,
    val label: String,
    val sentence: String,
    val entries: List<WalletEntryDto>,
) {
    val totalPoisha: Long get() = entries.sumOf { it.amountPoisha }
}
