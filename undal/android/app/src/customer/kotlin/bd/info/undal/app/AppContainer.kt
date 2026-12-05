package bd.info.undal.app

import bd.info.undal.app.customer.data.CustomerApi
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.TokenProvider
import bd.info.undal.app.net.UnauthenticatedTokens

/**
 * The customer app's objects, wired once.
 *
 * Two origins, and the split is the point: everything about shopping, paying and
 * reviewing is `core.api`, while the rider's position is `tracking.api`. The tracking
 * Worker is a separate deployment with its own database role and its own rate limit,
 * because a position stream moves megabytes where an order moves bytes — merging them
 * would put the whole shop behind the map's worst day.
 *
 * [TokenProvider] is the same stub the other two flavours use. It throws rather than
 * inventing a token; a placeholder that *worked* is what the zero-mock rule forbids.
 */
class AppContainer(
    val customerApi: CustomerApi,
    val tokens: TokenProvider,
) {
    companion object {
        fun fromBuildConfig(tokens: TokenProvider = UnauthenticatedTokens): AppContainer =
            AppContainer(
                customerApi = CustomerApi(
                    core = ApiClient(BuildConfig.API_BASE, tokens),
                    tracking = ApiClient(BuildConfig.TRACKING_API_BASE, tokens),
                ),
                tokens = tokens,
            )
    }
}
