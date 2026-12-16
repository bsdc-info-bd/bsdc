package bd.info.undal.app.customer.money

import bd.info.undal.app.customer.data.ReorderDto
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * What the wallet does with an answer, a refusal and no signal at all — R49.
 *
 * The two cases this file exists for:
 *
 *   * **the balance and the order history fail separately.** A customer who cannot see ৳110 because
 *     a *history* read timed out is a screen that broke for a secondary reason, so the balance is
 *     shown with a note that the orders did not come.
 *   * **a reorder that added nothing says so.** Silence after "order again" is the tap that gets
 *     repeated, and the second tap may well land on a basket the customer did not mean to fill.
 */
class MoneyViewModelTest {

    @Test
    fun `loading reads the wallet and the history, and shows both`() = runTest {
        val vm = moneyVm(this)

        val ready = vm.state.value as MoneyUiState.Ready
        assertThat(MoneyPresenter.balanceLabel(ready.wallet)).isEqualTo("৳110")
        assertThat(ready.orders.map { it.id }).containsExactly("order-1", "order-2", "order-3")
        assertThat(ready.busyOrderId).isNull()
        assertThat(ready.report).isNull()
        assertThat(ready.note).isNull()
    }

    @Test
    fun `an empty wallet is a screen, not a failure`() = runTest {
        val vm = moneyVm(this, wallet = ApiResult.Ok(anEmptyWallet()))

        val ready = vm.state.value as MoneyUiState.Ready
        assertThat(ready.wallet.balancePoisha).isEqualTo(0L)
        assertThat(MoneyPresenter.kindRows(ready.wallet)).isEmpty()
    }

    @Test
    fun `no signal on the wallet is a screen that can be tried again`() = runTest {
        val vm = moneyVm(this, wallet = ApiResult.Err(ApiError.Offline("no signal")))

        val failed = vm.state.value as MoneyUiState.Failed
        assertThat(failed.text).isEqualTo(MoneySentences.OFFLINE.text)
        assertThat(failed.textBn).isEqualTo(MoneySentences.OFFLINE.textBn)
        assertThat(failed.retryable).isTrue()
    }

    @Test
    fun `an ended session says so, and does not offer a retry that cannot work`() = runTest {
        val vm = moneyVm(this, wallet = ApiResult.Err(ApiError.Unauthorized("UNAUTHORIZED", "session ended")))

        val unreachable = vm.state.value as MoneyUiState.Unreachable
        assertThat(unreachable.text).isEqualTo(MoneySentences.SESSION_ENDED.text)
    }

    @Test
    fun `the balance survives a history read that failed, with a note saying so`() = runTest {
        val vm = moneyVm(this, orders = ApiResult.Err(ApiError.Transient(502, "no answer")))

        val ready = vm.state.value as MoneyUiState.Ready
        assertThat(MoneyPresenter.balanceLabel(ready.wallet)).isEqualTo("৳110")
        assertThat(ready.orders).isEmpty()
        assertThat(ready.note?.text).isEqualTo(MoneySentences.HISTORY_FAILED.text)
        assertThat(ready.note?.tone).isEqualTo(MoneyNote.Tone.Waiting)
    }

    @Test
    fun `a whole reorder says everything came back, and clears the busy row`() = runTest {
        val vm = moneyVm(this, onReorder = { ApiResult.Ok(aWholeReorder()) })

        vm.reorder("order-1")
        advanceUntilIdle()

        val ready = vm.state.value as MoneyUiState.Ready
        assertThat(ready.report?.added).isEqualTo(3)
        assertThat(ready.report?.isWhole).isTrue()
        assertThat(ready.report?.storeName).isEqualTo("Nanna Biryani")
        assertThat(ready.note?.text).isEqualTo(MoneySentences.REORDER_WHOLE.text)
        assertThat(ready.note?.tone).isEqualTo(MoneyNote.Tone.Progress)
        assertThat(ready.busyOrderId).isNull()
    }

    @Test
    fun `a partial reorder names every line the kitchen could not serve`() = runTest {
        val vm = moneyVm(this, onReorder = { ApiResult.Ok(aPartialReorder()) })

        vm.reorder("order-1")
        advanceUntilIdle()

        val ready = vm.state.value as MoneyUiState.Ready
        assertThat(ready.report?.added).isEqualTo(2)
        assertThat(ready.report?.isWhole).isFalse()
        assertThat(ready.report?.skipped?.single()?.name).isEqualTo("Borhani")
        assertThat(ready.report?.skipped?.single()?.reason)
            .isEqualTo("the kitchen does not serve it any more")
        assertThat(ready.note?.tone).isEqualTo(MoneyNote.Tone.Refusal)
        assertThat(ready.note?.text).isEqualTo(MoneySentences.REORDER_PARTIAL.text)
    }

    @Test
    fun `a reorder that added nothing says nothing was added`() = runTest {
        val vm = moneyVm(this, onReorder = { ApiResult.Ok(anEmptyReorder()) })

        vm.reorder("order-1")
        advanceUntilIdle()

        val ready = vm.state.value as MoneyUiState.Ready
        assertThat(ready.report?.added).isEqualTo(0)
        assertThat(ready.note?.text).isEqualTo(MoneySentences.REORDER_NOTHING.text)
        assertThat(ready.note?.tone).isEqualTo(MoneyNote.Tone.Refusal)
    }

    @Test
    fun `a reorder with no signal has an unknown outcome and blocks another attempt`() = runTest {
        val vm = moneyVm(this, onReorder = { ApiResult.Err(ApiError.Offline("no signal")) })

        vm.reorder("order-1")
        advanceUntilIdle()

        val ready = vm.state.value as MoneyUiState.Ready
        // No report: the response was lost, so the basket outcome is unknown.
        assertThat(ready.report).isNull()
        assertThat(ready.note?.text).isEqualTo(MoneySentences.REORDER_OFFLINE.text)
        assertThat(ready.note?.tone).isEqualTo(MoneyNote.Tone.Waiting)
        assertThat(ready.busyOrderId).isNull()
        assertThat(ready.reorderUncertain).isTrue()
        vm.reorder("order-1")
        advanceUntilIdle()
        assertThat((vm.state.value as MoneyUiState.Ready).reorderUncertain).isTrue()
        vm.load()
        advanceUntilIdle()
        assertThat((vm.state.value as MoneyUiState.Ready).reorderUncertain).isTrue()
        vm.acknowledgeUncertainReorder()
        assertThat((vm.state.value as MoneyUiState.Ready).reorderUncertain).isFalse()
    }

    @Test
    fun `a refusal shows the platform's own sentence, not a paraphrase`() = runTest {
        val vm = moneyVm(
            this,
            onReorder = {
                ApiResult.Err(
                    ApiError.Refused(
                        status = 409,
                        code = "BUSINESS_RULE",
                        message = "that order is too old to reorder",
                    ),
                )
            },
        )

        vm.reorder("order-1")
        advanceUntilIdle()

        val ready = vm.state.value as MoneyUiState.Ready
        assertThat(ready.note?.text).isEqualTo("that order is too old to reorder")
        assertThat(ready.note?.tone).isEqualTo(MoneyNote.Tone.Refusal)
        assertThat(ready.busyOrderId).isNull()
    }

    @Test
    fun `a second tap while one reorder is in flight is ignored`() = runTest {
        val gate = CompletableDeferred<ReorderDto>()
        val fake = FakeMoneyApi(ApiResult.Ok(aWallet()), ApiResult.Ok(someOrders())) { ApiResult.Ok(gate.await()) }
        val vm = MoneyViewModel(fake, this)
        vm.load()
        advanceUntilIdle()

        vm.reorder("order-1")
        // Deliberately not advanced: the first call is still suspended on the gate, so the state is
        // the busy one a second tap would see.
        vm.reorder("order-1")

        gate.complete(aWholeReorder())
        advanceUntilIdle()

        assertThat(fake.reorderCalls).containsExactly("order-1")
        assertThat((vm.state.value as MoneyUiState.Ready).report?.added).isEqualTo(3)
    }

    @Test
    fun `a reorder for an order the list does not carry still reports, with no store name`() = runTest {
        val vm = moneyVm(this, onReorder = { ApiResult.Ok(aWholeReorder()) })

        vm.reorder("order-9")
        advanceUntilIdle()

        val ready = vm.state.value as MoneyUiState.Ready
        assertThat(ready.report?.orderId).isEqualTo("order-9")
        assertThat(ready.report?.storeName).isEmpty()
        assertThat(ready.report?.added).isEqualTo(3)
    }

    @Test
    fun `dismissing a report clears it and its note`() = runTest {
        val vm = moneyVm(this, onReorder = { ApiResult.Ok(aPartialReorder()) })
        vm.reorder("order-1")
        advanceUntilIdle()

        vm.dismissReport()

        val ready = vm.state.value as MoneyUiState.Ready
        assertThat(ready.report).isNull()
        assertThat(ready.note).isNull()
        // The balance is untouched by a reorder's aftermath.
        assertThat(ready.wallet.balancePoisha).isEqualTo(WALLET_BALANCE_POISHA)
    }

    @Test
    fun `a reorder before the screen has loaded does nothing`() = runTest {
        val fake = FakeMoneyApi(ApiResult.Ok(aWallet()), ApiResult.Ok(someOrders())) {
            ApiResult.Ok(aWholeReorder())
        }
        val vm = MoneyViewModel(fake, this)

        vm.reorder("order-1")
        advanceUntilIdle()

        assertThat(fake.reorderCalls).isEmpty()
        assertThat(vm.state.value).isEqualTo(MoneyUiState.Loading)
    }

    @Test
    fun `loading again replaces the state rather than stacking on it`() = runTest {
        val fake = FakeMoneyApi(ApiResult.Ok(aWallet()), ApiResult.Ok(someOrders())) {
            ApiResult.Ok(aWholeReorder())
        }
        val vm = MoneyViewModel(fake, this)
        vm.load()
        advanceUntilIdle()
        vm.reorder("order-1")
        advanceUntilIdle()

        vm.load()
        advanceUntilIdle()

        val ready = vm.state.value as MoneyUiState.Ready
        // A pull-to-refresh after a reorder shows a clean screen: the report belonged to the tap.
        assertThat(ready.report).isNull()
        assertThat(ready.note).isNull()
        assertThat(fake.walletCalls).hasSize(2)
        assertThat(fake.ordersCalls).hasSize(2)
    }
}
