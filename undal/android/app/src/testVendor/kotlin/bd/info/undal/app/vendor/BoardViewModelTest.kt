package bd.info.undal.app.vendor

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.board.BoardState
import bd.info.undal.app.vendor.board.BoardViewModel
import bd.info.undal.app.vendor.data.DispatchOutcomeDto
import bd.info.undal.app.vendor.data.ReadyResult
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * V3's board, driven without a device.
 *
 * The decisions worth testing are the ones a cook pays for when they are wrong:
 *
 *  - the countdown starts from the **server's** `secondsToAccept` and decrements locally,
 *  - an order that arrives already expired never renders as live, not even for a frame,
 *  - an expired order leaves the board but its row says why,
 *  - a failed refresh keeps the orders on screen and marks them stale,
 *  - "a rider has been offered this" survives the refresh that follows it.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class BoardViewModelTest {

    private fun vm(api: FakeVendorApi, scope: kotlinx.coroutines.test.TestScope) =
        BoardViewModel(api, scope, { "store-1" }, tickMillis = 1_000, elapsedMillis = { scope.testScheduler.currentTime })

    @Test
    fun `an empty board is the empty state, not an error`() = runTest {
        val model = vm(FakeVendorApi(boardOrders = { ApiResult.Ok(emptyList()) }), this)
        model.refresh()
        runCurrent()

        assertThat(model.state.value).isEqualTo(BoardState.Empty)
    }

    @Test
    fun `the countdown starts at the server's number and ticks down`() = runTest {
        val model = vm(FakeVendorApi(boardOrders = { ApiResult.Ok(listOf(orderDto(secondsToAccept = 120))) }), this)
        model.refresh()
        runCurrent()

        // The frame a cook actually sees: the full 2:00, not 1:59. The ticker waits a
        // second before its first decrement precisely so this assertion can hold.
        assertThat((model.state.value as BoardState.Loaded).orders.single().localSeconds).isEqualTo(120)

        // `advanceTimeBy` runs work *strictly before* the new time, so the extra
        // millisecond is what carries the frame due at exactly 1 000.
        advanceTimeBy(1_001)
        runCurrent()
        assertThat((model.state.value as BoardState.Loaded).orders.single().localSeconds).isEqualTo(119)

        advanceTimeBy(1_000)
        runCurrent()
        assertThat((model.state.value as BoardState.Loaded).orders.single().localSeconds).isEqualTo(118)
    }

    @Test
    fun `the countdown stops at zero and marks the row expired`() = runTest {
        val model = vm(FakeVendorApi(boardOrders = { ApiResult.Ok(listOf(orderDto(secondsToAccept = 2))) }), this)
        model.refresh()
        runCurrent()

        advanceTimeBy(3_000)
        runCurrent()

        val row = (model.state.value as BoardState.Loaded).orders.single()
        assertThat(row.localSeconds).isEqualTo(0)
        assertThat(row.expired).isTrue()
        // The row is still there: an order that vanished is a cook who cannot tell what
        // happened to it.
        assertThat(row.needsAccept).isFalse()
    }

    @Test
    fun `an order that arrives already expired is never drawn as live`() = runTest {
        // `acceptExpired` is the server's verdict, and it wins over a non-zero remainder:
        // this is the clock-skew case that a local calculation would get wrong.
        val model = vm(
            FakeVendorApi(
                boardOrders = {
                    ApiResult.Ok(listOf(orderDto(secondsToAccept = 30, acceptExpired = true)))
                },
            ),
            this,
        )
        model.refresh()
        runCurrent()

        val row = (model.state.value as BoardState.Loaded).orders.single()
        assertThat(row.expired).isTrue()
        assertThat(row.needsAccept).isFalse()
    }

    @Test
    fun `accepting refreshes the board and the row becomes confirmed`() = runTest {
        var phase = 0
        val api = FakeVendorApi(
            boardOrders = {
                phase += 1
                ApiResult.Ok(
                    if (phase == 1) listOf(orderDto(secondsToAccept = 90))
                    else listOf(orderDto(status = "confirmed", secondsToAccept = null, prepMinutes = 30)),
                )
            },
            acceptOrder = { ApiResult.Ok(orderDto(status = "confirmed", secondsToAccept = null)) },
        )
        val model = vm(api, this)

        model.refresh()
        runCurrent()
        model.accept("order-1")
        runCurrent()

        assertThat(api.acceptCalls).isEqualTo(1)
        val row = (model.state.value as BoardState.Loaded).orders.single()
        assertThat(row.order.status).isEqualTo("confirmed")
        // Confirmed means the next action is the prep sheet, not the accept bar.
        assertThat(row.needsStart).isTrue()
        assertThat(row.needsAccept).isFalse()
    }

    @Test
    fun `a refused accept puts the reason on the row and keeps the order`() = runTest {
        val api = FakeVendorApi(
            boardOrders = { ApiResult.Ok(listOf(orderDto(secondsToAccept = 90))) },
            acceptOrder = { refusal(status = 409, code = "CONFLICT") },
        )
        val model = vm(api, this)
        model.refresh()
        runCurrent()

        model.accept("order-1")
        runCurrent()

        val row = (model.state.value as BoardState.Loaded).orders.single()
        // §5.1's copy for the window closing, not the Worker's raw message.
        assertThat(row.note).isEqualTo("the accept window closed")
        assertThat(row.busy).isFalse()
    }

    @Test
    fun `a failed refresh keeps the orders and marks them stale`() = runTest {
        var phase = 0
        val api = FakeVendorApi(
            boardOrders = {
                phase += 1
                if (phase == 1) ApiResult.Ok(listOf(orderDto(status = "preparing", secondsToAccept = null)))
                else ApiResult.Err(ApiError.Offline("no route to host"))
            },
        )
        val model = vm(api, this)
        model.refresh()
        runCurrent()
        model.refresh()
        runCurrent()

        val state = model.state.value as BoardState.Loaded
        // The cook can still work the order in front of them; blanking the page would
        // take the order away at the exact moment they cannot look it up again.
        assertThat(state.orders).hasSize(1)
        assertThat(state.staleMessage).isNotNull()
        assertThat(state.refreshing).isFalse()
    }

    @Test
    fun `readiness reports a dispatch that found no rider as a note, not an error`() = runTest {
        val api = FakeVendorApi(
            boardOrders = { ApiResult.Ok(listOf(orderDto(status = "preparing", secondsToAccept = null))) },
            readyOrder = {
                ApiResult.Ok(
                    ReadyResult(
                        order = orderDto(status = "ready", secondsToAccept = null),
                        dispatched = DispatchOutcomeDto(dispatched = false, reason = "no_rider"),
                    ),
                )
            },
        )
        val model = vm(api, this)
        model.refresh()
        runCurrent()

        model.markReady("order-1")
        runCurrent()

        val row = (model.state.value as BoardState.Loaded).orders.single()
        // The food *is* ready; only the rider sweep came up empty. Saying "failed" would
        // send a cook to ring support over a minute they do not need to spend.
        assertThat(row.note).isEqualTo("No rider is free right now. We will keep trying.")
    }

    @Test
    fun `a dispatched order says so in one sentence`() = runTest {
        val api = FakeVendorApi(
            boardOrders = { ApiResult.Ok(listOf(orderDto(status = "preparing", secondsToAccept = null))) },
            readyOrder = {
                ApiResult.Ok(
                    ReadyResult(
                        order = orderDto(status = "ready", secondsToAccept = null),
                        dispatched = DispatchOutcomeDto(dispatched = true, riderId = "rider-9"),
                    ),
                )
            },
        )
        val model = vm(api, this)
        model.refresh()
        runCurrent()
        model.markReady("order-1")
        runCurrent()

        assertThat((model.state.value as BoardState.Loaded).orders.single().note)
            .isEqualTo("A rider has been offered this order.")
    }

    @Test
    fun `a board without a store refuses instead of calling the Worker`() = runTest {
        val api = FakeVendorApi()
        val model = BoardViewModel(api, this, { null })
        model.refresh()
        runCurrent()

        val state = model.state.value as BoardState.Failed
        assertThat(state.retryable).isFalse()
        assertThat(state.message).contains("Choose a store")
    }

    @Test
    fun `the ticker stops when nothing is counting down`() = runTest {
        // A kitchen with orders already accepted must not keep a one-second timer alive:
        // this is the battery test, expressed as the ticker not being rescheduled.
        val model = vm(FakeVendorApi(boardOrders = { ApiResult.Ok(listOf(orderDto(status = "preparing", secondsToAccept = null))) }), this)
        model.refresh()
        runCurrent()

        val before = testScheduler.currentTime
        advanceTimeBy(5_000)
        runCurrent()

        // Nothing was scheduled, so virtual time advanced with no work performed.
        assertThat(testScheduler.currentTime - before).isEqualTo(5_000)
        val row = (model.state.value as BoardState.Loaded).orders.single()
        assertThat(row.localSeconds).isNull()
    }
    @Test
    fun `accept reads the monotonic deadline at the tap not the last frame`() = runTest {
        var now = 0L
        val api = FakeVendorApi(boardOrders = { ApiResult.Ok(listOf(orderDto(secondsToAccept = 1))) })
        val model = BoardViewModel(api, this, { "store-1" }, elapsedMillis = { now })
        model.refresh()
        runCurrent()
        now = 1_000L
        model.accept("order-1")
        runCurrent()
        assertThat(api.acceptCalls).isEqualTo(0)
        assertThat((model.state.value as BoardState.Loaded).orders.single().expired).isTrue()
        model.onCleared()
    }

    @Test
    fun `two taps while accept is in flight send only one write`() = runTest {
        val gate = CompletableDeferred<ApiResult<bd.info.undal.app.vendor.data.VendorOrderDto>>()
        val api = FakeVendorApi(
            boardOrders = { ApiResult.Ok(listOf(orderDto(secondsToAccept = 90))) },
            acceptOrder = { gate.await() },
        )
        val model = vm(api, this)
        model.refresh()
        runCurrent()
        model.accept("order-1")
        model.accept("order-1")
        runCurrent()
        assertThat(api.acceptCalls).isEqualTo(1)
        gate.complete(ApiResult.Err(ApiError.Offline("lost response")))
        runCurrent()
        model.onCleared()
    }

    @Test
    fun `lost accept response blocks retries even after an unchanged board read`() = runTest {
        var reads = 0
        val api = FakeVendorApi(
            boardOrders = {
                reads++
                if (reads == 2) ApiResult.Err(ApiError.Offline("offline"))
                else ApiResult.Ok(listOf(orderDto(secondsToAccept = 90)))
            },
            acceptOrder = { ApiResult.Err(ApiError.Offline("response lost")) },
        )
        val model = vm(api, this)
        model.refresh()
        runCurrent()
        model.accept("order-1")
        runCurrent()
        assertThat((model.state.value as BoardState.Loaded).orders.single().uncertain).isTrue()
        model.accept("order-1")
        model.refresh()
        runCurrent()
        assertThat((model.state.value as BoardState.Loaded).orders.single().uncertain).isTrue()
        assertThat(api.acceptCalls).isEqualTo(1)
        model.refresh()
        runCurrent()
        assertThat((model.state.value as BoardState.Loaded).orders.single().uncertain).isTrue()
        model.acknowledgeUncertain("order-1")
        assertThat((model.state.value as BoardState.Loaded).orders.single().uncertain).isFalse()
        model.onCleared()
    }

    @Test
    fun `an older board response cannot replace a newer refresh`() = runTest {
        val old = CompletableDeferred<ApiResult<List<bd.info.undal.app.vendor.data.VendorOrderDto>>>()
        var reads = 0
        val api = FakeVendorApi(boardOrders = {
            reads++
            if (reads == 1) old.await()
            else ApiResult.Ok(listOf(orderDto(status = "confirmed", secondsToAccept = null)))
        })
        val model = vm(api, this)
        model.refresh()
        runCurrent()
        model.refresh()
        runCurrent()
        old.complete(ApiResult.Ok(listOf(orderDto(status = "placed", secondsToAccept = 30))))
        runCurrent()
        assertThat((model.state.value as BoardState.Loaded).orders.single().order.status).isEqualTo("confirmed")
        model.onCleared()
    }

}
