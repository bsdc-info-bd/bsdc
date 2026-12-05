package bd.info.undal.app

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.TokenProvider
import bd.info.undal.app.net.UnauthenticatedTokens
import bd.info.undal.app.vendor.data.VendorApi
import bd.info.undal.app.vendor.data.VendorClockApi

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
    /**
     * The kitchen's clock — R44, `0194`.
     *
     * Its own client over the same origin rather than a method on `vendorApi`: the clock reads
     * a different part of the schema (promises and prep changes) from the console (menu, money,
     * reviews), and the two have no business sharing a class body.
     */
    val clockApi: VendorClockApi,
    val tokens: TokenProvider,
) {
    companion object {
        fun fromBuildConfig(tokens: TokenProvider = UnauthenticatedTokens): AppContainer {
            val core = ApiClient(BuildConfig.API_BASE, tokens)
            return AppContainer(
                vendorApi = VendorApi(core),
                clockApi = VendorClockApi(core),
                tokens = tokens,
            )
        }
    }
}
