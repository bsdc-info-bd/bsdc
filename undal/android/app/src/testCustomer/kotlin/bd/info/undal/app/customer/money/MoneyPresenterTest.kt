package bd.info.undal.app.customer.money

import bd.info.undal.app.customer.data.CreditKind
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * The wallet's arithmetic and its ordering rules.
 *
 * Every case here is a rule the screen cannot be seen to follow — which is exactly why it is
 * written down as a function rather than left inside a composable. The four that matter most:
 *
 *   * the breakdown is ordered by **size**, because "where did this come from" is answered by the
 *     largest grant first and a `Map`'s iteration order is not a promise;
 *   * entries are grouped by **kind**, not by date, for the reason `shared-math`'s docstring gives;
 *   * a reorder is offered for **delivered** orders only;
 *   * credit is capped by the **order total**, never the other way round — the platform does not
 *     hand cash back through a wallet.
 */
class MoneyPresenterTest {

    @Test
    fun `the balance, the grants and the spending are each formatted as taka`() = runTest {
        val wallet = aWallet()

        assertThat(MoneyPresenter.balanceLabel(wallet)).isEqualTo("৳110")
        assertThat(MoneyPresenter.grantedLabel(wallet)).isEqualTo("৳170")
        assertThat(MoneyPresenter.spentLabel(wallet)).isEqualTo("৳60")
        assertThat(MoneyPresenter.label(-150L)).isEqualTo("−৳1.50")
    }

    @Test
    fun `the breakdown is biggest first, and a spend row is shown as a positive figure`() = runTest {
        val rows = MoneyPresenter.kindRows(aWallet())

        assertThat(rows.map { it.label }).containsExactly("Referrals", "Spent", "Goodwill", "Promotions").inOrder()
        // ৳100, ৳60, ৳50, ৳20 — descending by size, and the spend's sign is the ledger's business.
        assertThat(rows.map { it.poisha })
            .containsExactly(10_000L, -6_000L, 5_000L, 2_000L).inOrder()
        assertThat(rows.map { it.amountLabel }).containsExactly("৳100", "৳60", "৳50", "৳20").inOrder()
    }

    @Test
    fun `a kind with nothing on it is left out of the breakdown`() = runTest {
        val rows = MoneyPresenter.kindRows(aWallet(byKind = mapOf("referral" to 10_000L, "promo" to 0L)))

        assertThat(rows.map { it.label }).containsExactly("Referrals")
    }

    @Test
    fun `every kind carries the sentence that explains it, and an unknown one still does`() = runTest {
        assertThat(CreditKind.Referral.sentence).isEqualTo("For inviting somebody who ordered")
        assertThat(CreditKind.Spend.sentence).isEqualTo("Credit used on an order")
        // A sixth kind on the server would decode here, and a row of money with no explanation is
        // worse than one labelled "Other": the customer cannot tell whether the app is hiding it.
        val unknown = CreditKind.of("airdrop")
        assertThat(unknown).isEqualTo(CreditKind.Unknown)
        assertThat(unknown.label).isEqualTo("Other")
        assertThat(unknown.labelBn).isEqualTo("অন্যান্য")
        assertThat(unknown.sentence).isNotEmpty()
    }

    @Test
    fun `the five wire names are the five the server's ledger uses`() = runTest {
        assertThat(CreditKind.entries.map { it.wire }.filter { it.isNotEmpty() })
            .containsExactly("referral", "goodwill", "refund", "promo", "spend")
        assertThat(CreditKind.of(null)).isEqualTo(CreditKind.Unknown)
        assertThat(CreditKind.of("")).isEqualTo(CreditKind.Unknown)
    }

    @Test
    fun `entries are grouped by kind, and the server's order inside a group is kept`() = runTest {
        val groups = MoneyPresenter.entryGroups(aWallet())

        assertThat(groups.map { it.label })
            .containsExactly("Referrals", "Goodwill", "Promotions", "Spent").inOrder()
        assertThat(groups.first().entries.map { it.memo })
            .containsExactly("invited AFM, who ordered")
        assertThat(groups.first().totalPoisha).isEqualTo(10_000L)
        assertThat(groups.last().totalPoisha).isEqualTo(-6_000L)
    }

    @Test
    fun `two rows of the same kind land in one group, newest first`() = runTest {
        val wallet = aWallet(
            entries = listOf(
                bd.info.undal.app.customer.data.WalletEntryDto("referral", 10_000L, "first friend", "2026-12-01T09:00:00Z"),
                bd.info.undal.app.customer.data.WalletEntryDto("referral", 5_000L, "second friend", "2026-11-20T09:00:00Z"),
            ),
        )

        val groups = MoneyPresenter.entryGroups(wallet)

        assertThat(groups).hasSize(1)
        assertThat(groups.single().entries.map { it.memo }).containsExactly("first friend", "second friend").inOrder()
        assertThat(groups.single().totalPoisha).isEqualTo(15_000L)
    }

    @Test
    fun `an empty wallet is empty, not an error`() = runTest {
        val wallet = anEmptyWallet()

        assertThat(MoneyPresenter.balanceLabel(wallet)).isEqualTo("৳0")
        assertThat(MoneyPresenter.kindRows(wallet)).isEmpty()
        assertThat(MoneyPresenter.entryGroups(wallet)).isEmpty()
        assertThat(wallet.hasCredit).isFalse()
        assertThat(aWallet().hasCredit).isTrue()
    }

    @Test
    fun `a reorder is offered for delivered orders only`() = runTest {
        val orders = someOrders()

        val offered = MoneyPresenter.reorderable(orders)

        // A cancelled order has a refund path, and an order still in the kitchen is already paid for.
        assertThat(offered.map { it.id }).containsExactly("order-1")
        assertThat(offered.single().storeName).isEqualTo("Nanna Biryani")
    }

    @Test
    fun `credit is capped by the order total, never the other way round`() = runTest {
        // ৳60 order, ৳90 of credit: the order wins. The leftover stays in the wallet.
        assertThat(MoneyPresenter.allowance(6_000L, 9_000L)).isEqualTo(6_000L)
        // ৳100 order, ৳90 of credit: the wallet wins.
        assertThat(MoneyPresenter.allowance(10_000L, 9_000L)).isEqualTo(9_000L)
        // Exactly equal is the whole order.
        assertThat(MoneyPresenter.allowance(9_000L, 9_000L)).isEqualTo(9_000L)
    }

    @Test
    fun `no credit and no order both mean nothing to spend`() = runTest {
        assertThat(MoneyPresenter.allowance(6_000L, 0L)).isEqualTo(0L)
        assertThat(MoneyPresenter.allowance(0L, 9_000L)).isEqualTo(0L)
        assertThat(MoneyPresenter.allowance(-1L, 9_000L)).isEqualTo(0L)
        assertThat(MoneyPresenter.allowanceLabel(6_000L, aWallet(balancePoisha = 9_000L))).isEqualTo("৳60")
    }
}
