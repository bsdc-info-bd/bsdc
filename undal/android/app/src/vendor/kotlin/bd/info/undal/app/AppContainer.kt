package bd.info.undal.app

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.TokenProvider
import bd.info.undal.app.net.UnauthenticatedTokens
import bd.info.undal.app.vendor.data.VendorApi

/**
 * The vendor app's objects, wired once.
 *
 * The vendor app speaks to **one** origin — `core.api` — which is the opposite of the
 * rider app and not an oversight: dispatch and tracking are the rider's and the
 * customer's business, and a kitchen needs neither. Everything here, from the board to
 * the prep stepper, is a `core` route.
 *
 * [TokenProvider] is the same stub the rider build uses: Firebase Auth lands with
 * onboarding, and until then the provider throws an `IOException` that the client
 * classifies as offline-aware "sign in" copy. It is not a fake token; a placeholder
 * that worked is exactly what the zero-mock rule forbids.
 */
class AppContainer(
    val vendorApi: VendorApi,
    val tokens: TokenProvider,
) {
    companion object {
        fun fromBuildConfig(tokens: TokenProvider = UnauthenticatedTokens): AppContainer =
            AppContainer(
                vendorApi = VendorApi(ApiClient(BuildConfig.API_BASE, tokens)),
                tokens = tokens,
            )
    }
}
