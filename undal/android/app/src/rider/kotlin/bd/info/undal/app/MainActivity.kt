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
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import bd.info.undal.app.rider.offer.OfferScreen
import bd.info.undal.app.rider.offer.OfferViewModel
import bd.info.undal.app.rider.shift.ShiftPhase
import bd.info.undal.app.rider.shift.ShiftScreen
import bd.info.undal.app.rider.shift.ShiftViewModel
import bd.info.undal.app.ui.theme.UndalRiderTheme

/**
 * The rider app's shell, for Response 15.
 *
 * Two tabs — Shift and Offer — because those are the two screens this response builds;
 * the active delivery (R4), earnings (R5) and the COD lock (R6) arrive with the
 * endpoints they read, and a tab that showed a mock of them would be the one thing the
 * brief forbids.
 *
 * Navigation is a `when` over an enum rather than a navigation library: two
 * destinations do not justify a graph, and a graph added now would be replaced twice
 * before Response 20.
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Built once per process, not once per recomposition: this constructs two OkHttp
        // clients, which a low-end handset feels. A field, not `remember` — `remember`
        // is composable and `onCreate` is not, and a container rebuilt on every
        // configuration change would drop the rider's in-flight offer.
        val container = AppContainer.fromBuildConfig()

        setContent {
            UndalRiderTheme {
                RiderApp(container)
            }
        }
    }
}

private enum class Tab(val label: String) {
    SHIFT("Shift"),
    OFFER("Offer"),
}

@Composable
private fun RiderApp(container: AppContainer) {
    val scope = rememberCoroutineScope()
    val offerVm = remember { OfferViewModel(container.riderApi, scope) }
    val shiftVm = remember { ShiftViewModel(container.riderApi, scope) }

    var tab by remember { mutableStateOf(Tab.SHIFT) }
    val shiftState by shiftVm.state.collectAsState()
    val offerState by offerVm.state.collectAsState()

    // A countdown that outlives its screen is a battery complaint, and a rider who
    // backgrounds the app must not come back to a card that expired silently.
    DisposableEffect(Unit) {
        onDispose { offerVm.onCleared() }
    }

    Scaffold(
        bottomBar = {
            NavigationBar {
                for (destination in Tab.entries) {
                    NavigationBarItem(
                        selected = tab == destination,
                        onClick = {
                            tab = destination
                            // Re-read rather than replay a cached card: an offer is only
                            // true for sixty seconds.
                            if (destination == Tab.OFFER) offerVm.refresh()
                        },
                        icon = { Text(if (destination == Tab.SHIFT) "⇄" else "৳") },
                        label = { Text(destination.label) },
                    )
                }
            }
        },
    ) { padding ->
        val body = Modifier.padding(padding)

        when (tab) {
            Tab.SHIFT -> ShiftScreen(
                state = shiftState,
                onToggle = {
                    val wasOffline = shiftState.phase == ShiftPhase.OFFLINE
                    shiftVm.toggle()
                    // Going online is what makes an offer possible; reading one now
                    // means the Offer tab is already populated when it is opened.
                    if (wasOffline) offerVm.refresh()
                },
                onEndShift = shiftVm::endShift,
                onDismiss = shiftVm::clearMessage,
                modifier = body,
            )

            Tab.OFFER -> OfferScreen(
                state = offerState,
                onAccept = offerVm::accept,
                onOpenReject = offerVm::openRejectSheet,
                onDismissReject = offerVm::dismissRejectSheet,
                onReject = offerVm::reject,
                onRetry = offerVm::refresh,
                modifier = body,
            )
        }
    }
}
