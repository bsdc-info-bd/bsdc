package bd.info.undal.app.vendor.board

import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.PrepSuggestionView
import bd.info.undal.app.vendor.data.VendorApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * V4 — the prep-time control.
 *
 * The brief's rule is that the smart default is **shown with its reason** ("store avg,
 * order size, weather"), and that the `+`/`−` control is a suggestion the cook confirms.
 * Two consequences decide this class:
 *
 *  1. **The stepper is arithmetic, and it happens on the server.** `POST
 *     .../prep/step` takes `{ from, delta }` and answers the clamped next value. Doing
 *     it locally would need a second copy of `adjustPrepMinutes()` — and the day the
 *     two disagree, the number jumps when the cook taps. So the local value is
 *     *optimistic for one frame* and the server's answer replaces it.
 *  2. **The bounds come from the server too** (`min`, `max`), so a change to the 200-minute
 *     cap is a Worker deploy rather than a store release. The button disables at the
 *     bound the server gave, not at a constant in a Kotlin file.
 */
data class PrepState(
    val loading: Boolean = true,
    val minutes: Int = 20,
    val suggested: Int = 20,
    val itemCount: Int = 0,
    val min: Int = 5,
    val max: Int = 200,
    /** Set when the last read failed; the stepper still works on the last known value. */
    val message: String? = null,
    val stepping: Boolean = false,
) {
    val canDecrease: Boolean get() = !stepping && minutes > min
    val canIncrease: Boolean get() = !stepping && minutes < max
    val changed: Boolean get() = minutes != suggested

    /**
     * Why this number — the sentence §4.2 requires beside the suggestion.
     *
     * It names the two factors that actually moved it, so a cook who disagrees with 32
     * minutes can see the item count that produced it rather than an unexplained number.
     */
    val rationale: String
        get() = when {
            itemCount > 3 -> "$itemCount items · your usual base is $suggested min or less"
            else -> "Your store's base time · $itemCount ${if (itemCount == 1) "item" else "items"}"
        }
}

class PrepViewModel(
    private val api: VendorApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(PrepState())
    val state: StateFlow<PrepState> = _state.asStateFlow()

    fun load(orderId: String) {
        _state.value = _state.value.copy(loading = true, message = null)
        scope.launch {
            when (val result = api.prepSuggestion(orderId)) {
                is ApiResult.Ok -> _state.value = result.value.toState()
                is ApiResult.Err -> _state.value = _state.value.copy(
                    loading = false,
                    // The stepper keeps working on the last known number: a cook who
                    // cannot reach the platform still knows their own kitchen.
                    message = "Could not load the suggestion. Adjust and try again.",
                )
            }
        }
    }

    fun step(delta: Int) {
        val current = _state.value
        if (current.stepping) return
        if (delta > 0 && !current.canIncrease) return
        if (delta < 0 && !current.canDecrease) return

        // Optimistic for one frame, then replaced by the server's clamped answer.
        _state.value = current.copy(minutes = current.minutes + delta, stepping = true)
        scope.launch {
            when (val result = api.stepPrep(current.minutes, delta)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    minutes = result.value.minutes,
                    stepping = false,
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    // Roll back to the number that was true, not to the optimistic one.
                    minutes = current.minutes,
                    stepping = false,
                    message = "The time did not save. Try again.",
                )
            }
        }
    }

    fun acceptSuggestion() {
        _state.value = _state.value.copy(minutes = _state.value.suggested)
    }

    fun clearMessage() {
        _state.value = _state.value.copy(message = null)
    }

    private fun PrepSuggestionView.toState(): PrepState = PrepState(
        loading = false,
        // `current` is the promise already made, when there is one; otherwise the
        // suggestion is what the cook is about to confirm.
        minutes = current ?: suggested,
        suggested = suggested,
        itemCount = itemCount,
        min = min,
        max = max,
    )
}
