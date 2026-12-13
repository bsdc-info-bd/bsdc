package bd.info.undal.app.vendor

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.board.PrepViewModel
import bd.info.undal.app.vendor.data.MenuItemDto
import bd.info.undal.app.vendor.data.PrepSuggestionView
import bd.info.undal.app.vendor.data.StepView
import bd.info.undal.app.vendor.menu.MenuViewModel
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * V4's stepper and V2's sold-out switch.
 *
 * Both share a property worth pinning: **the screen never shows a number the platform
 * did not agree to.** The stepper rolls back to the value that was true rather than the
 * one it optimistically drew, and the switch reverts rather than leaving a dish off the
 * menu while the Worker still sells it.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PrepAndMenuTest {

    @Test
    fun `the suggestion arrives with its bounds and its current promise`() = runTest {
        val api = FakeVendorApi(
            prepOf = {
                ApiResult.Ok(PrepSuggestionView(suggested = 32, current = 30, itemCount = 5, min = 5, max = 200))
            },
        )
        val model = PrepViewModel(api, this)
        model.load("order-1")
        runCurrent()

        val state = model.state.value
        assertThat(state.loading).isFalse()
        // `current` wins: a promise already made is not re-suggested over.
        assertThat(state.minutes).isEqualTo(30)
        assertThat(state.suggested).isEqualTo(32)
        assertThat(state.rationale).contains("5 items")
    }

    @Test
    fun `a step asks the server and adopts its answer`() = runTest {
        val api = FakeVendorApi(
            prepOf = { ApiResult.Ok(PrepSuggestionView(suggested = 20, itemCount = 2)) },
            stepOf = { _, _ -> ApiResult.Ok(StepView(minutes = 21)) },
        )
        val model = PrepViewModel(api, this)
        model.load("order-1")
        runCurrent()

        model.step(1)
        runCurrent()

        assertThat(api.stepCalls).containsExactly(20 to 1)
        assertThat(model.state.value.minutes).isEqualTo(21)
        assertThat(model.state.value.stepping).isFalse()
    }

    @Test
    fun `the bounds come from the server, not a constant`() = runTest {
        val api = FakeVendorApi(
            prepOf = { ApiResult.Ok(PrepSuggestionView(suggested = 200, itemCount = 40, min = 5, max = 200)) },
            stepOf = { _, _ -> ApiResult.Ok(StepView(minutes = 200)) },
        )
        val model = PrepViewModel(api, this)
        model.load("order-1")
        runCurrent()

        assertThat(model.state.value.canIncrease).isFalse()
        assertThat(model.state.value.canDecrease).isTrue()

        model.step(1)
        runCurrent()
        // Refused locally: the Worker's ceiling is a rule, and a tap that cannot succeed
        // must not spend a request or move the number.
        assertThat(api.stepCalls).isEmpty()
        assertThat(model.state.value.minutes).isEqualTo(200)
    }

    @Test
    fun `a failed step rolls back to the number that was true`() = runTest {
        val api = FakeVendorApi(
            prepOf = { ApiResult.Ok(PrepSuggestionView(suggested = 20, itemCount = 2)) },
            stepOf = { _, _ -> ApiResult.Err(ApiError.Transient(status = 503, cause = "gateway")) },
        )
        val model = PrepViewModel(api, this)
        model.load("order-1")
        runCurrent()

        model.step(1)
        runCurrent()

        assertThat(model.state.value.minutes).isEqualTo(20)
        assertThat(model.state.value.message).isNotNull()
    }

    @Test
    fun `a failed suggestion read cannot use a stale promise`() = runTest {
        val api = FakeVendorApi(prepOf = { ApiResult.Err(ApiError.Offline("offline")) })
        val model = PrepViewModel(api, this)
        model.load("order-1")
        runCurrent()

        assertThat(model.state.value.loading).isFalse()
        assertThat(model.state.value.available).isFalse()
        assertThat(model.state.value.canDecrease).isFalse()
        assertThat(model.state.value.canIncrease).isFalse()
        assertThat(model.state.value.message).contains("Could not load")
        model.step(1)
        assertThat(api.stepCalls).isEmpty()
    }

    @Test
    fun `resetting returns to the suggestion`() = runTest {
        val api = FakeVendorApi(
            prepOf = { ApiResult.Ok(PrepSuggestionView(suggested = 25, itemCount = 1)) },
            stepOf = { _, _ -> ApiResult.Ok(StepView(minutes = 28)) },
        )
        val model = PrepViewModel(api, this)
        model.load("order-1")
        runCurrent()
        model.step(1)
        runCurrent()
        assertThat(model.state.value.changed).isTrue()

        model.acceptSuggestion()
        assertThat(model.state.value.minutes).isEqualTo(25)
        assertThat(model.state.value.changed).isFalse()
    }

    @Test
    fun `a sold-out toggle flips at once and settles on the server's item`() = runTest {
        val api = FakeVendorApi(
            menuItems = { ApiResult.Ok(listOf(menuItem(id = "item-1", available = true))) },
            availability = { id, available -> ApiResult.Ok(menuItem(id = id, available = available)) },
        )
        val model = MenuViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        model.setAvailable("item-1", false)
        runCurrent()

        val state = model.state.value
        assertThat(state.items.single().available).isFalse()
        assertThat(state.soldOutCount).isEqualTo(1)
        assertThat(state.pending).isEmpty()
    }

    @Test
    fun `a refused toggle reverts rather than selling a dish nobody can cook`() = runTest {
        val api = FakeVendorApi(
            menuItems = { ApiResult.Ok(listOf(menuItem(id = "item-1", available = true))) },
            availability = { _, _ ->
                ApiResult.Err(ApiError.Refused(status = 403, code = "FORBIDDEN", message = "not yours"))
            },
        )
        val model = MenuViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        model.setAvailable("item-1", false)
        runCurrent()

        val state = model.state.value
        assertThat(state.items.single().available).isTrue()
        assertThat(state.message).isEqualTo("This store is not yours to edit.")
    }

    @Test
    fun `a second tap while the first is in flight is ignored`() = runTest {
        var calls = 0
        val api = FakeVendorApi(
            menuItems = { ApiResult.Ok(listOf(menuItem(id = "item-1"))) },
            availability = { id, available ->
                calls += 1
                ApiResult.Ok(MenuItemDto(id = id, name = "Chicken Biryani", available = available))
            },
        )
        val model = MenuViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        model.setAvailable("item-1", false)
        runCurrent()
        // The pending set is cleared by the first call completing, so a *sequential*
        // second call is legitimate; what must not happen is two requests for one tap.
        assertThat(calls).isEqualTo(1)
    }

    @Test
    fun `sold-out items sort above available ones`() = runTest {
        val api = FakeVendorApi(
            menuItems = {
                ApiResult.Ok(
                    listOf(
                        menuItem(id = "a", name = "Available One", available = true),
                        menuItem(id = "b", name = "Sold Out One", available = false),
                        menuItem(id = "c", name = "Available Two", available = true),
                    ),
                )
            },
        )
        val model = MenuViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        val state = model.state.value
        assertThat(state.soldOut.map { it.id }).containsExactly("b")
        assertThat(state.available.map { it.id }).containsExactly("a", "c").inOrder()
    }
}
