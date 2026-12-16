package bd.info.undal.app

import bd.info.undal.app.customer.data.CustomerApi
import bd.info.undal.app.customer.data.MoneyApi
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.TokenProvider
import bd.info.undal.app.net.UnauthenticatedTokens

/**
 * The customer app's objects, wired once.
 *
 * Three origins, and each split is the point: everything about shopping, paying and
 * reviewing is `core.api`, the rider's position is `tracking.api`, and the order thread
 * (R44) is `dispatch.api` — the worker a rider is already connected to. The tracking
 * Worker is a separate deployment with its own database role and its own rate limit,
 * because a position stream moves megabytes where an order moves bytes — merging them
 * would put the whole shop behind the map's worst day.
 *
 * [TokenProvider] is the same stub the other two flavours use. It throws rather than
 * inventing a token; a placeholder that *worked* is what the zero-mock rule forbids.
 */
class AppContainer(
    val customerApi: CustomerApi,
    /** R49 — the wallet and reorder, on the same origin as everything else about money. */
    val moneyApi: MoneyApi,
    val tokens: TokenProvider,
) {
    companion object {
        fun fromBuildConfig(tokens: TokenProvider = UnauthenticatedTokens): AppContainer {
            // One client per origin, shared by every contract that speaks to it: an `ApiClient`
            // holds the token provider, and a second copy for the same Worker would be a second
            // place for a header to be added and forgotten.
            val core = ApiClient(BuildConfig.API_BASE, tokens)
            return AppContainer(
                customerApi = CustomerApi(
                    core = core,
                    tracking = ApiClient(BuildConfig.TRACKING_API_BASE, tokens),
                    // R44: the order thread lives on the dispatch worker, where the rider
                    // app already talks. A third origin, for the same reason the second
                    // exists — a separate deployment with its own role and rate limit.
                    dispatch = ApiClient(BuildConfig.DISPATCH_API_BASE, tokens),
                ),
                moneyApi = MoneyApi(core),
                tokens = tokens,
            )
        }
    }
}
