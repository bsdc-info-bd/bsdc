package bd.info.undal.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import bd.info.undal.app.ui.theme.UndalVendorTheme
import bd.info.undal.app.vendor.board.BoardScreen
import bd.info.undal.app.vendor.board.BoardState
import bd.info.undal.app.vendor.board.BoardViewModel
import bd.info.undal.app.vendor.board.PrepSheet
import bd.info.undal.app.vendor.board.PrepViewModel
import bd.info.undal.app.vendor.menu.MenuScreen
import bd.info.undal.app.vendor.menu.MenuViewModel
import bd.info.undal.app.vendor.profile.ProfileScreen
import bd.info.undal.app.vendor.profile.ProfileViewModel
import bd.info.undal.app.vendor.statement.StatementScreen
import bd.info.undal.app.vendor.statement.StatementViewModel

/**
 * The vendor app's shell.
 *
 * Four tabs — **Orders, Menu, Money, Shop** — mapped to the brief's V3/V4, V2, the weekly
 * statement and V6 with V1's KYC status folded into the Shop screen. QR scanning (V5)
 * arrives with the pickup-verification endpoints the rider app will use.
 *
 * Navigation is a `when` over an enum, as in the rider app: three destinations do not
 * justify a graph, and the prep sheet is a `ModalBottomSheet` over the board rather than
 * a fourth destination, because a cook choosing a time must still see the order.
 *
 * The store is resolved once, at startup, from `GET /vendor/stores`: a vendor account
 * can own several, and the board is meaningless without knowing which one it shows. The
 * `storeId` lambda rather than a value is what lets the view models be constructed before
 * the read lands — they simply report "choose a store first" until it does.
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val container = AppContainer.fromBuildConfig()

        setContent {
            UndalVendorTheme {
                VendorApp(container)
            }
        }
    }
}

private enum class Tab(val label: String, val icon: String) {
    BOARD("Orders", "▤"),
    MENU("Menu", "≡"),
    SHOP("Shop", "⌂"),
    MONEY("Money", "৳"),
}

@Composable
private fun VendorApp(container: AppContainer) {
    val scope = rememberCoroutineScope()
    var storeId by remember { mutableStateOf<String?>(null) }
    var storeName by remember { mutableStateOf("Your store") }

    // Constructed once. The lambda reads the state, so the view models see the id as soon
    // as it arrives without being rebuilt.
    val boardVm = remember { BoardViewModel(container.vendorApi, scope, { storeId }) }
    val prepVm = remember { PrepViewModel(container.vendorApi, scope) }
    val menuVm = remember { MenuViewModel(container.vendorApi, scope, { storeId }) }
    val profileVm = remember { ProfileViewModel(container.vendorApi, scope, { storeId }) }
    val statementVm = remember { StatementViewModel(container.vendorApi, scope, { storeId }) }

    var tab by remember { mutableStateOf(Tab.BOARD) }
    var prepOrderId by remember { mutableStateOf<String?>(null) }
    var prepOrderNumber by remember { mutableStateOf("") }

    val boardState by boardVm.state.collectAsState()
    val prepState by prepVm.state.collectAsState()
    val menuState by menuVm.state.collectAsState()
    val profileState by profileVm.state.collectAsState()
    val statementState by statementVm.state.collectAsState()

    // Resolve the store, then load the board. One effect, because a board without a
    // store is a request waiting to 400.
    LaunchedEffect(Unit) {
        when (val result = container.vendorApi.stores()) {
            is bd.info.undal.app.net.ApiResult.Ok -> {
                val first = result.value.firstOrNull()
                if (first != null) {
                    storeId = first.id
                    storeName = first.name.ifBlank { "Your store" }
                    boardVm.refresh()
                }
            }
            is bd.info.undal.app.net.ApiResult.Err -> Unit // the board reports it
        }
    }

    // The board's clock outlives nothing: a ticker left running behind the Menu tab is
    // a battery complaint, and the board refreshes on return anyway.
    DisposableEffect(Unit) {
        onDispose { boardVm.onCleared() }
    }

    Scaffold(
        bottomBar = {
            NavigationBar {
                for (destination in Tab.entries) {
                    NavigationBarItem(
                        selected = tab == destination,
                        onClick = {
                            tab = destination
                            when (destination) {
                                Tab.BOARD -> boardVm.refresh()
                                Tab.MENU -> menuVm.refresh()
                                Tab.SHOP -> profileVm.refresh()
                                Tab.MONEY -> statementVm.refresh()
                            }
                        },
                        icon = { Text(destination.icon) },
                        label = { Text(destination.label) },
                    )
                }
            }
        },
    ) { padding ->
        val body = Modifier.padding(padding)

        when (tab) {
            Tab.BOARD -> BoardScreen(
                state = boardState,
                storeName = storeName,
                signedInAs = if (storeId == null) "Not signed in" else "Signed in · vendor account",
                onRefresh = boardVm::refresh,
                onAccept = boardVm::accept,
                onReady = boardVm::markReady,
                onAcknowledgeUncertain = boardVm::acknowledgeUncertain,
                onOpenPrep = { orderId ->
                    val row = (boardState as? BoardState.Loaded)?.orders?.firstOrNull { it.id == orderId }
                    prepOrderId = orderId
                    prepOrderNumber = row?.order?.orderNumber ?: ""
                    prepVm.clearMessage()
                    prepVm.load(orderId)
                },
                modifier = body,
            )

            Tab.MENU -> MenuScreen(
                state = menuState,
                onToggle = menuVm::setAvailable,
                onRefresh = menuVm::refresh,
                onDismissMessage = menuVm::clearMessage,
                modifier = body,
            )

            Tab.MONEY -> StatementScreen(
                state = statementState,
                onRefresh = { statementVm.refresh() },
                modifier = body,
            )

            Tab.SHOP -> ProfileScreen(
                state = profileState,
                onToggleDay = profileVm::toggleDay,
                onStep = { day, closing, delta -> profileVm.step(day, closing, delta) },
                onApplyToAll = profileVm::applyToAll,
                onSave = profileVm::save,
                onRefresh = profileVm::refresh,
                onDismissMessage = profileVm::clearMessage,
                modifier = body,
            )
        }
    }

    // The prep sheet, over whatever tab is showing: a cook choosing a time keeps the
    // order's row in view behind it.
    val openOrder = prepOrderId
    if (openOrder != null) {
        PrepSheet(
            state = prepState,
            orderNumber = prepOrderNumber,
            onStep = prepVm::step,
            onReset = prepVm::acceptSuggestion,
            onRetry = { prepVm.load(openOrder) },
            onConfirm = {
                if (!prepState.available || prepState.loading || prepState.stepping) return@PrepSheet
                boardVm.start(openOrder, prepState.minutes)
                prepOrderId = null
            },
            onDismiss = { prepOrderId = null },
        )
    }
}
