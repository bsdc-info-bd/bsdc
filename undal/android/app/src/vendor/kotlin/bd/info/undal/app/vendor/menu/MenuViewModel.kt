package bd.info.undal.app.vendor.menu

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.MenuItemDto
import bd.info.undal.app.vendor.data.VendorApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * V2 — the menu manager.
 *
 * Two things a cook does here, and only one of them at speed: mark an item sold out.
 * The other — changing a price — is a deliberate act with a keyboard, so it is a
 * separate path with its own failure copy.
 *
 * The sold-out toggle is **optimistic and reverted**: a service-time tap must feel
 * instant even on a 3G handover, but if the platform refuses it the switch must go back
 * rather than leave a cook believing a dish is off the menu when it is not. The revert
 * is also the moment the message appears, so the screen never shows a changed state and
 * an unchanged platform.
 */
data class MenuState(
    val loading: Boolean = true,
    val items: List<MenuItemDto> = emptyList(),
    /** Ids whose availability is mid-flight; their switch is disabled but drawn. */
    val pending: Set<String> = emptySet(),
    val message: String? = null,
) {
    val isEmpty: Boolean get() = !loading && items.isEmpty()
    val availableCount: Int get() = items.count { it.available }
    val soldOutCount: Int get() = items.count { !it.available }

    /**
     * Section header, so a 120-item menu is scannable.
     *
     * Sold out first: a cook opening this screen mid-service is looking for the dish
     * they have to switch off, not the one they have plenty of.
     */
    val soldOut: List<MenuItemDto> get() = items.filter { !it.available }
    val available: List<MenuItemDto> get() = items.filter { it.available }
}

class MenuViewModel(
    private val api: VendorApiContract,
    private val scope: CoroutineScope,
    private val storeId: () -> String?,
) {
    private val _state = MutableStateFlow(MenuState())
    val state: StateFlow<MenuState> = _state.asStateFlow()

    fun refresh() {
        val id = storeId()
        if (id == null) {
            _state.value = MenuState(loading = false, message = "Choose a store first.")
            return
        }
        _state.value = _state.value.copy(loading = true, message = null)
        scope.launch {
            when (val result = api.menu(id)) {
                is ApiResult.Ok -> _state.value = MenuState(loading = false, items = result.value)
                is ApiResult.Err -> _state.value = MenuState(
                    loading = false,
                    items = _state.value.items,
                    message = result.error.menuCopy(),
                )
            }
        }
    }

    /**
     * Mark an item available or sold out.
     *
     * One field is sent (`{ available }`), because the endpoint takes a partial draft
     * and sending the whole item back would let a stale screen overwrite a price that a
     * second tablet changed a minute ago.
     */
    fun setAvailable(itemId: String, available: Boolean) {
        if (itemId in _state.value.pending) return
        val previous = _state.value.items.firstOrNull { it.id == itemId } ?: return

        _state.value = _state.value.copy(
            pending = _state.value.pending + itemId,
            message = null,
            items = _state.value.items.map { if (it.id == itemId) it.copy(available = available) else it },
        )

        scope.launch {
            when (val result = api.setAvailable(itemId, available)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    pending = _state.value.pending - itemId,
                    items = _state.value.items.map { if (it.id == itemId) result.value else it },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    pending = _state.value.pending - itemId,
                    // Reverted, not left changed: a switch that stayed flipped while the
                    // platform disagreed would sell a dish the kitchen cannot cook.
                    items = _state.value.items.map { if (it.id == itemId) previous else it },
                    message = result.error.menuCopy(),
                )
            }
        }
    }

    fun clearMessage() {
        _state.value = _state.value.copy(message = null)
    }
}

internal fun ApiError.menuCopy(): String = when (this) {
    is ApiError.Offline -> "You are offline. The menu did not change."
    is ApiError.Unauthorized -> "Your session ended. Sign in again."
    is ApiError.Transient -> "The platform did not answer. Try again."
    is ApiError.Refused -> when (code) {
        "FORBIDDEN" -> "This store is not yours to edit."
        "NOT_FOUND" -> "That item no longer exists. Refresh the menu."
        else -> message
    }
}
