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
import bd.info.undal.app.customer.AddressScreen
import bd.info.undal.app.customer.AddressesScreen
import bd.info.undal.app.customer.AddressViewModel
import bd.info.undal.app.customer.BrowseScreen
import bd.info.undal.app.customer.BrowseViewModel
import bd.info.undal.app.customer.CartScreen
import bd.info.undal.app.customer.CheckoutScreen
import bd.info.undal.app.customer.CheckoutViewModel
import bd.info.undal.app.customer.HistoryScreen
import bd.info.undal.app.customer.InboxScreen
import bd.info.undal.app.customer.OrdersViewModel
import bd.info.undal.app.customer.ReviewScreen
import bd.info.undal.app.customer.StoreScreen
import bd.info.undal.app.customer.TrackScreen
import bd.info.undal.app.customer.data.MenuItemDto
import bd.info.undal.app.ui.theme.UndalCustomerTheme

/**
 * The customer app's shell.
 *
 * Four tabs — **Home, Orders, Updates, You** — over a stack of full-screen destinations
 * (store, cart, checkout, tracking, review, addresses). The tabs are the brief's C1, C9,
 * C12 and C11; store, cart and checkout are pushed from Home because a customer shops in
 * one direction and a bottom bar under a checkout button invites them out of it.
 *
 * Navigation is a `when` over a sealed destination, as in the other two flavours: six
 * screens do not justify a graph, and a sealed class makes "the cart can only be reached
 * from a store" a compile-time fact rather than a convention.
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val container = AppContainer.fromBuildConfig()

        setContent {
            UndalCustomerTheme {
                CustomerApp(container)
            }
        }
    }
}

private enum class Tab(val label: String, val icon: String) {
    HOME("Home", "⌂"),
    ORDERS("Orders", "▤"),
    UPDATES("Updates", "✉"),
    YOU("You", "☺"),
}

/** Where a push has taken the customer; `null` means the tab's own screen. */
private sealed interface Over {
    data class Store(val id: String) : Over
    data object Cart : Over
    data object Checkout : Over
    data class Track(val orderId: String) : Over
    data class Review(val orderId: String) : Over
    data object Addresses : Over
    data object AddAddress : Over
}

@Composable
private fun CustomerApp(container: AppContainer) {
    val scope = rememberCoroutineScope()
    val api = container.customerApi

    val browseVm = remember { BrowseViewModel(api, scope) }
    val cartVm = remember { CheckoutViewModel(api, scope) }
    val ordersVm = remember { OrdersViewModel(api, scope) }
    val addressVm = remember { AddressViewModel(api, scope) }

    var tab by remember { mutableStateOf(Tab.HOME) }
    var over by remember { mutableStateOf<Over?>(null) }

    val stores by browseVm.stores.collectAsState()
    val categories by browseVm.categories.collectAsState()
    val query by browseVm.query.collectAsState()
    val categoryId by browseVm.categoryId.collectAsState()
    val browseLoading by browseVm.loading.collectAsState()
    val browseError by browseVm.error.collectAsState()
    val page by browseVm.page.collectAsState()
    val totalNearby by browseVm.totalNearby.collectAsState()

    val cartUi by cartVm.cart.collectAsState()
    val checkout by cartVm.checkout.collectAsState()

    val groups by ordersVm.groups.collectAsState()
    val track by ordersVm.track.collectAsState()
    val review by ordersVm.review.collectAsState()
    val reviewed by ordersVm.reviewedIds.collectAsState()
    val inbox by ordersVm.inbox.collectAsState()
    val inboxError by ordersVm.inboxError.collectAsState()

    val addresses by addressVm.addresses.collectAsState()
    val form by addressVm.form.collectAsState()

    val cartState = cartUi.screen

    LaunchedEffect(Unit) {
        browseVm.load()
        cartVm.loadCart()
        ordersVm.loadHistory()
        ordersVm.loadInbox()
        addressVm.load()
    }

    // The tracking ticker must stop when the screen is gone: a poll left running behind
    // the Orders tab is a battery complaint, and the screen re-reads on return anyway.
    DisposableEffect(over) {
        val current = over
        if (current is Over.Track) ordersVm.openOrder(current.orderId)
        onDispose {
            if (current is Over.Track) ordersVm.onCleared()
        }
    }

    if (over != null) {
        val destination = over!!
        val back = { over = null }
        when (destination) {
            is Over.Store -> StoreScreen(
                page = page,
                loading = page == null,
                error = browseError,
                cartQty = { itemId ->
                    cartState.lines.firstOrNull { it.itemId == itemId }?.qty ?: 0
                },
                onAdd = { item: MenuItemDto ->
                    val current = cartState.lines.firstOrNull { it.itemId == item.id }?.qty ?: 0
                    cartVm.setItem(item.id, current + 1)
                },
                onOpenCart = { over = Over.Cart },
                onBack = { browseVm.closeStore(); back() },
            )

            Over.Cart -> CartScreen(
                state = cartState,
                onStep = { itemId, qty -> cartVm.setItem(itemId, qty) },
                onClear = cartVm::clearCart,
                onCheckout = {
                    cartVm.openCheckout()
                    over = Over.Checkout
                },
                onContinueShopping = back,
            )

            Over.Checkout -> CheckoutScreen(
                state = checkout,
                onAddress = cartVm::chooseAddress,
                onMethod = cartVm::choosePayment,
                onNote = cartVm::setNote,
                onRefreshQuote = cartVm::refreshQuote,
                onPlace = cartVm::place,
                onPlaced = { orderId ->
                    ordersVm.loadHistory()
                    over = Over.Track(orderId)
                },
                onBack = { over = Over.Cart },
            )

            is Over.Track -> TrackScreen(
                state = track,
                onRefresh = ordersVm::refreshTrack,
                onBack = back,
                onReview = {
                    ordersVm.startReview(destination.orderId, track.review)
                    over = Over.Review(destination.orderId)
                },
            )

            is Over.Review -> ReviewScreen(
                storeName = track.order?.storeName ?: "this shop",
                state = review,
                onStars = ordersVm::setStars,
                onText = ordersVm::setReviewText,
                onSubmit = ordersVm::submitReview,
                onDone = {
                    ordersVm.dismissReview()
                    ordersVm.loadHistory()
                    back()
                },
            )

            Over.Addresses -> AddressesScreen(
                addresses = addresses,
                onMakeDefault = addressVm::makeDefault,
                onAdd = { addressVm.openForm(); over = Over.AddAddress },
            )

            Over.AddAddress -> AddressScreen(
                form = form,
                onLabel = addressVm::setLabel,
                onText = addressVm::setText,
                onPhone = addressVm::setPhone,
                onPin = addressVm::setPin,
                onSave = addressVm::save,
                onBack = { addressVm.closeForm(); over = Over.Addresses },
            )
        }
        return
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
                                Tab.HOME -> browseVm.load()
                                Tab.ORDERS -> ordersVm.loadHistory()
                                Tab.UPDATES -> ordersVm.loadInbox()
                                Tab.YOU -> addressVm.load()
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
            Tab.HOME -> BrowseScreen(
                categories = categories,
                stores = stores,
                totalVendorsNearby = totalNearby,
                query = query,
                selectedCategoryId = categoryId,
                loading = browseLoading,
                error = browseError,
                cart = cartUi.cart,
                onQuery = browseVm::onQuery,
                onCategory = browseVm::onCategory,
                onOpenStore = { id ->
                    browseVm.openStore(id)
                    over = Over.Store(id)
                },
                onOpenCart = { over = Over.Cart },
                onRetry = browseVm::load,
                onWidenSearch = browseVm::widenSearch,
                modifier = body,
            )

            Tab.ORDERS -> HistoryScreen(
                groups = groups,
                reviewedOrders = reviewed,
                onOpen = { orderId -> over = Over.Track(orderId) },
                onBrowse = { tab = Tab.HOME },
                modifier = body,
            )

            Tab.UPDATES -> InboxScreen(
                entries = inbox,
                error = inboxError,
                onOpenOrder = { orderId -> over = Over.Track(orderId) },
                onRefresh = ordersVm::loadInbox,
                modifier = body,
            )

            Tab.YOU -> AddressesScreen(
                addresses = addresses,
                onMakeDefault = addressVm::makeDefault,
                onAdd = { addressVm.openForm(); over = Over.AddAddress },
                modifier = body,
            )
        }
    }
}
