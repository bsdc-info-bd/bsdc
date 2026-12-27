package bd.info.bsdc.app.ui

import bd.info.bsdc.app.core.auth.AuthGateState
import bd.info.bsdc.app.core.common.AppLinkUriRouter
import bd.info.bsdc.app.core.model.LinkDestination

/**
 * Public, security-first deep-link entry point used by activities, push adapters and tests.
 *
 * Classification stays in [AppLinkUriRouter]; guest/auth readiness stays in
 * [DeepLinkNavigationPolicy]. Callers cannot bypass either policy by constructing a route here.
 */
object DeepLinkRouter {
    @JvmStatic
    fun resolve(raw: String?): LinkDestination = AppLinkUriRouter.resolveLink(raw)

    @JvmStatic
    fun resolvePush(data: Map<String, String>?): LinkDestination = AppLinkUriRouter.pushDestination(data)

    @JvmStatic
    fun allowsGuest(destination: LinkDestination): Boolean =
        DeepLinkNavigationPolicy.allowsGuest(destination)

    @JvmStatic
    fun canConsume(
        authGate: AuthGateState,
        navHostReady: Boolean,
        guestBrowsing: Boolean,
        destination: LinkDestination,
    ): Boolean = DeepLinkNavigationPolicy.canConsume(
        authGate = authGate,
        navHostReady = navHostReady,
        guestBrowsing = guestBrowsing,
        destination = destination,
    )
}
