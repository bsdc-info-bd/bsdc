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
import bd.info.undal.app.rider.dropoff.DropoffScreen
import bd.info.undal.app.rider.dropoff.DropoffViewModel
import bd.info.undal.app.rider.batch.BatchOfferScreen
import bd.info.undal.app.rider.batch.BatchOfferUiState
import bd.info.undal.app.rider.batch.BatchOfferViewModel
import bd.info.undal.app.rider.offer.OfferScreen
import bd.info.undal.app.rider.offer.OfferUiState
import bd.info.undal.app.rider.offer.OfferViewModel
import bd.info.undal.app.rider.sheet.RunSheetScreen
import bd.info.undal.app.rider.sheet.RunSheetViewModel
import bd.info.undal.app.rider.shifts.ShiftsScreen
import bd.info.undal.app.rider.shifts.ShiftsViewModel
import bd.info.undal.app.rider.shift.ShiftPhase
import bd.info.undal.app.rider.shift.ShiftScreen
import bd.info.undal.app.rider.shift.ShiftViewModel
import bd.info.undal.app.ui.theme.UndalRiderTheme

/**
 * The rider app's shell.
 *
 * Five destinations: **Shift** (go online), **Book** (the week, R42), **Offer** (the 60-second
 * card), **Sheet** (the run sheet, R47) and **Deliver** (the proof of delivery, R42). Each is a
 * tab the rider reaches one-handed.
 *
 * Two of them are about the same bag and are still not the same screen, which is the one
 * navigation decision here worth arguing for. **Deliver** stays a state of the Offer tab, because
 * a rider who has accepted *one order* is on that order until it is delivered and a tab would let
 * them wander off it. **Sheet** is a tab, because a rider carrying a *batch* is not on one order:
 * they are on a sequence of three, and between two doors they have to leave the proof screen to
 * drive. Binding the sheet to the Offer tab the way Deliver is bound would make it disappear at
 * exactly the moment it is needed — mid-batch, with the offer card long since replaced by an
 * accepted state naming one order of the three.
 *
 * Navigation is a `when` over an enum rather than a navigation library: five destinations still
 * do not justify a graph, and a graph whose back stack nobody wrote is how a rider ends up on the
 * earnings screen mid-delivery.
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

private enum class Tab(val label: String, val glyph: String) {
    SHIFT("Shift", "⇄"),
    BOOK("Book", "▦"),
    OFFER("Offer", "৳"),
    // A list glyph, not a map pin: the sheet is an *order* of stops, and the pin is what the
    // navigation app the rider already has is for.
    SHEET("Sheet", "≡"),
    DELIVER("Deliver", "✓"),
}

@Composable
private fun RiderApp(container: AppContainer) {
    val scope = rememberCoroutineScope()
    val offerVm = remember { OfferViewModel(container.riderApi, scope) }
    val shiftVm = remember { ShiftViewModel(container.riderApi, scope) }
    val shiftsVm = remember { ShiftsViewModel(container.riderApi, scope) }
    val dropoffVm = remember { DropoffViewModel(container.riderApi, scope) }
    val sheetVm = remember { RunSheetViewModel(container.runSheetApi, scope) }
    // R48: the batch card and the run sheet are two halves of one decision, so the batch
    // ViewModel holds the sheet's contract too — an accept whose response was lost is resolved
    // by reading the sheet, not by retrying an accept that may already have landed.
    val batchVm = remember {
        BatchOfferViewModel(container.batchApi, container.runSheetApi, scope)
    }

    var tab by remember { mutableStateOf(Tab.SHIFT) }
    val shiftState by shiftVm.state.collectAsState()
    val offerState by offerVm.state.collectAsState()
    val shiftsState by shiftsVm.state.collectAsState()
    val dropoffState by dropoffVm.state.collectAsState()
    val sheetState by sheetVm.state.collectAsState()
    val batchState by batchVm.state.collectAsState()

    // A countdown that outlives its screen is a battery complaint, and a rider who
    // backgrounds the app must not come back to a card that expired silently.
    DisposableEffect(Unit) {
        onDispose {
            offerVm.onCleared()
            batchVm.onCleared()
        }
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
                            // true for sixty seconds, and a bookable slot is a fact with a
                            // capacity that somebody else can take.
                            if (destination == Tab.OFFER) {
                                offerVm.refresh()
                                // Both are read, because a rider who has been driving cannot tell
                                // from the tab which kind of offer the platform is holding: a
                                // batch that expired while they were at a door is a fact they
                                // need, and so is the single order that replaced it.
                                batchVm.refresh()
                            }
                            if (destination == Tab.BOOK) shiftsVm.load()
                            // Re-read on entry, every entry: a door can be cancelled while the
                            // rider is driving to it, and the sheet they left the tab with is
                            // then a list of stops one of which no longer exists.
                            if (destination == Tab.SHEET) sheetVm.refresh()
                        },
                        icon = { Text(destination.glyph) },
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
                    if (wasOffline) {
                        offerVm.refresh()
                        batchVm.refresh()
                    }
                    // And a rider who force-closed the app mid-batch comes back to the sheet they
                    // were driving rather than to an empty tab: `/me/sheet` opens it if accepting
                    // never did, so this one call is the whole resume path.
                    if (wasOffline) sheetVm.refresh()
                },
                onEndShift = shiftVm::endShift,
                onDismiss = shiftVm::clearMessage,
                modifier = body,
            )

            Tab.BOOK -> ShiftsScreen(
                state = shiftsState,
                onBook = shiftsVm::book,
                onRetry = { shiftsVm.load() },
                onDismiss = shiftsVm::clearMessage,
                modifier = body,
            )

            // Deliver is bound to whatever order the offer tab last matched, because the
            // rider has exactly one bag in hand. The rules are re-read on entry so a
            // ৳2,000 order accepted at noon is not completed at 9 pm against a rule the
            // phone remembered from the morning.
            Tab.DELIVER -> {
                val accepted = offerState as? OfferUiState.Accepted
                LaunchedEffect(accepted?.orderId, tab) {
                    if (tab == Tab.DELIVER && accepted != null) {
                        dropoffVm.load(accepted.orderId)
                    }
                }
                DropoffScreen(
                    state = dropoffState,
                    onDigit = dropoffVm::typePin,
                    onBackspace = dropoffVm::backspacePin,
                    onSwipe = dropoffVm::swipe,
                    onCommit = dropoffVm::commit,
                    onChooseKind = dropoffVm::chooseKind,
                    onRetry = { dropoffVm.retry() },
                    onDismiss = dropoffVm::dismissMessage,
                    modifier = body,
                )
            }

            // The sheet is read from the session, so it needs no order id from the Offer tab:
            // whichever batch this rider is driving is the one the server names. That is also why
            // the tab works when the batch was accepted on another device.
            Tab.SHEET -> RunSheetScreen(
                state = sheetState,
                onComplete = sheetVm::complete,
                onRetry = sheetVm::refresh,
                modifier = body,
            )

            // One tab, two kinds of offer, and never both at once: a batch fills the bag, so a
            // rider who has one has no capacity for a single order. The batch card owns the tab
            // whenever there is a batch story to tell — live, held, accepted, expired, refused —
            // and the single-order card is what a rider sees for the rest of the shift.
            Tab.OFFER -> if (
                batchState is BatchOfferUiState.Live ||
                batchState is BatchOfferUiState.Held ||
                batchState is BatchOfferUiState.Accepted ||
                batchState is BatchOfferUiState.Expired ||
                batchState is BatchOfferUiState.Refused ||
                batchState is BatchOfferUiState.Unreachable
            ) {
                BatchOfferScreen(
                    state = batchState,
                    onAccept = batchVm::accept,
                    onOpenReasons = batchVm::openRejectSheet,
                    onReason = batchVm::reject,
                    onDismissReasons = batchVm::dismissRejectSheet,
                    onRefresh = batchVm::refresh,
                    // The batch id is not needed to open the sheet — `/me/sheet` asks the server
                    // which batch this rider is driving, so the sheet works when the batch was
                    // accepted on another device. It is passed anyway because the screen that
                    // accepted the batch is the one place that knows it just did.
                    onOpenSheet = { _ ->
                        tab = Tab.SHEET
                        sheetVm.refresh()
                    },
                    modifier = body,
                )
            } else {
                OfferScreen(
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
}
