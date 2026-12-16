package bd.info.undal.app

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.TokenProvider
import bd.info.undal.app.net.UnauthenticatedTokens
import bd.info.undal.app.rider.data.BatchApi
import bd.info.undal.app.rider.data.BatchApiContract
import bd.info.undal.app.rider.data.RiderApi
import bd.info.undal.app.rider.data.RunSheetApi
import bd.info.undal.app.rider.data.RunSheetApiContract

/**
 * The app's four objects, wired once.
 *
 * `BuildConfig.API_BASE` is the *core* origin; `dispatch` and `tracking` live on their
 * own hostnames, and the mapping from one to the other is here rather than in a string
 * concatenation at each call site — the day the Worker domains change, this is the one
 * file that changes.
 *
 * The [TokenProvider] is a stub in this response: Firebase Auth lands with onboarding
 * (Response 4's Android side), and until then the provider throws, which surfaces as a
 * sign-in prompt rather than a mysterious 401. It is *not* a fake token — a placeholder
 * that "works" is the one thing the zero-mock rule genuinely forbids.
 *
 * [runSheetApi] and [batchApi] share the dispatch client with [riderApi] rather than building a second one:
 * an `ApiClient` is an OkHttp client, and a low-end handset feels every one of them. It is typed
 * as the contract so a test can hand the sheet screen a fake without constructing a client at all.
 *
 * [batchApi] is the third feature on that one client (R48). A batch offer, its accept and its
 * decline all run on the dispatch Worker beside the run sheet they hand over to, so the phone
 * still holds two OkHttp clients and not four — which on a low-end handset is the difference
 * between an app that opens and one that is still opening.
 */
class AppContainer(
    val riderApi: RiderApi,
    val runSheetApi: RunSheetApiContract,
    val batchApi: BatchApiContract,
    val tokens: TokenProvider,
) {
    companion object {
        fun fromBuildConfig(tokens: TokenProvider = UnauthenticatedTokens): AppContainer {
            val core = BuildConfig.API_BASE
            val dispatchUrl = core.replace("core.api.", "dispatch.api.")
            val tracking = core.replace("core.api.", "tracking.api.")
            // R47: one dispatch client, two features. R48 makes it three: the batch offer runs on
            // the same Worker as the offer card and the run sheet, so it borrows the client
            // instead of adding a third connection pool.
            val dispatch = ApiClient(dispatchUrl, tokens)

            return AppContainer(
                riderApi = RiderApi(
                    // R33 added the `core` client: `/me/cod`, `/me/earnings` and the
                    // remittance run on the core Worker, not on dispatch or tracking.
                    // Building it here keeps the three origins in one place — the day a
                    // Worker moves, this is the file that changes.
                    core = ApiClient(core, tokens),
                    dispatch = dispatch,
                    tracking = ApiClient(tracking, tokens),
                ),
                runSheetApi = RunSheetApi(dispatch),
                batchApi = BatchApi(dispatch),
                tokens = tokens,
            )
        }
    }
}
