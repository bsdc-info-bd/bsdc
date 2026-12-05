package bd.info.undal.app

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.TokenProvider
import bd.info.undal.app.net.UnauthenticatedTokens
import bd.info.undal.app.rider.data.RiderApi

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
 */
class AppContainer(
    val riderApi: RiderApi,
    val tokens: TokenProvider,
) {
    companion object {
        fun fromBuildConfig(tokens: TokenProvider = UnauthenticatedTokens): AppContainer {
            val core = BuildConfig.API_BASE
            val dispatch = core.replace("core.api.", "dispatch.api.")
            val tracking = core.replace("core.api.", "tracking.api.")

            return AppContainer(
                riderApi = RiderApi(
                    // R33 added the `core` client: `/me/cod`, `/me/earnings` and the
                    // remittance run on the core Worker, not on dispatch or tracking.
                    // Building it here keeps the three origins in one place — the day a
                    // Worker moves, this is the file that changes.
                    core = ApiClient(core, tokens),
                    dispatch = ApiClient(dispatch, tokens),
                    tracking = ApiClient(tracking, tokens),
                ),
                tokens = tokens,
            )
        }
    }
}
