package bd.info.bsdc.app.ui

import androidx.navigation.NavController

/**
 * Shared navigation policy for feature code.
 *
 * `BsdcAppShell` remains the sole owner of the NavHost and its 45 destinations. These helpers
 * centralize transition and back-stack decisions without creating a second route graph.
 */
object AppNavigation {
    fun enterTransition(reducedMotion: Boolean) = BsdcNavTransitions.enter(reducedMotion)
    fun exitTransition(reducedMotion: Boolean) = BsdcNavTransitions.exit(reducedMotion)
    fun popEnterTransition(reducedMotion: Boolean) = BsdcNavTransitions.popEnter(reducedMotion)
    fun popExitTransition(reducedMotion: Boolean) = BsdcNavTransitions.popExit(reducedMotion)

    fun navigate(
        controller: NavController,
        route: BsdcRoute,
        launchSingleTop: Boolean = false,
    ) {
        controller.navigate(route) {
            this.launchSingleTop = launchSingleTop
        }
    }

    fun canGoBack(controller: NavController): Boolean = controller.previousBackStackEntry != null

    @Suppress("ReturnCount")
    fun popBack(controller: NavController): Boolean {
        if (!canGoBack(controller)) return false
        return controller.popBackStack()
    }
}
