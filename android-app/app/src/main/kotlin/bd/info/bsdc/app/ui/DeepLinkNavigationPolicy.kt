package bd.info.bsdc.app.ui

import bd.info.bsdc.app.core.auth.AuthGateState
import bd.info.bsdc.app.core.model.LinkDestination

/**
 * Pure lifecycle policy for consuming classified links.
 *
 * Navigation is permitted only after the NavHost has composed and the auth gate
 * has reached a state that can render the destination. A signed-out visitor may
 * open only routes explicitly marked guest-safe by [resolveNativePath] (or the
 * isolated news reader). Email verification, onboarding, and profile recovery
 * are never bypassed by a link.
 */
internal object DeepLinkNavigationPolicy {
    fun allowsGuest(destination: LinkDestination): Boolean = when (destination) {
        is LinkDestination.NativeRoute -> resolveNativePath(destination.path).allowGuest
        is LinkDestination.NewsReader -> true
        is LinkDestination.AdminWebOnly,
        is LinkDestination.ExternalBrowser,
        is LinkDestination.Ignored -> false
    }

    fun shouldStartGuestBrowsing(
        authGate: AuthGateState,
        destination: LinkDestination,
        guestBrowsing: Boolean,
    ): Boolean =
        authGate == AuthGateState.SIGNED_OUT &&
            !guestBrowsing &&
            allowsGuest(destination)

    fun shouldPromptForSignIn(
        authGate: AuthGateState,
        destination: LinkDestination,
        guestBrowsing: Boolean,
        wasDismissedForCurrentLink: Boolean = false,
    ): Boolean =
        authGate == AuthGateState.SIGNED_OUT &&
            guestBrowsing &&
            !wasDismissedForCurrentLink &&
            !allowsGuest(destination)

    fun canConsume(
        authGate: AuthGateState,
        navHostReady: Boolean,
        guestBrowsing: Boolean,
        destination: LinkDestination,
    ): Boolean {
        if (!navHostReady) return false
        if (destination is LinkDestination.ExternalBrowser || destination is LinkDestination.Ignored) {
            return false
        }
        return when (authGate) {
            AuthGateState.READY -> true
            AuthGateState.SIGNED_OUT -> guestBrowsing && allowsGuest(destination)
            AuthGateState.INITIALIZING,
            AuthGateState.NEEDS_EMAIL_VERIFICATION,
            AuthGateState.NEEDS_ONBOARDING,
            AuthGateState.PROFILE_LOAD_FAILED -> false
        }
    }
}
