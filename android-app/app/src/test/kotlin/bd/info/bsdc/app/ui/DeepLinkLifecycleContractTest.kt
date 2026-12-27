package bd.info.bsdc.app.ui

import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Structural guard against moving link navigation ahead of NavHost/auth readiness. */
class DeepLinkLifecycleContractTest {
    @Test
    fun `shell consumes only a queued link after host and auth gates are ready`() {
        val shell = read(androidRoot().resolve(
            "app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAppShell.kt",
        ))
        assertTrue(shell.contains("LaunchedEffect(pendingDeepLink, authState.gate, navHostReady, guestBrowsing, showAuthModal)"))
        assertTrue(shell.contains("DeepLinkNavigationPolicy.canConsume("))
        assertTrue(shell.contains("destination is LinkDestination.ExternalBrowser || destination is LinkDestination.Ignored"))
        assertTrue(shell.contains("wasDismissedForCurrentLink = dismissedProtectedLinkNonce == pending.nonce"))
        assertTrue(shell.contains("dismissedProtectedLinkNonce = pendingDeepLink?.nonce"))
        assertTrue(shell.contains("SideEffect { navHostReady = true }"))
        assertTrue(shell.contains("onPendingDeepLinkConsumed(pending.nonce)"))
        assertTrue(shell.contains("if (!status.allowed && authState.gate == AuthGateState.READY"))
        assertTrue(shell.contains("onContinueAsGuest = {\n                    signOutAndClearAccountData {"))
        assertTrue(shell.contains("container.database.wipeUserScopedTables()"))
        val verify = read(androidRoot().resolve(
            "feature/verify/src/main/kotlin/bd/info/bsdc/app/feature/verify/VerifyScreen.kt",
        ))
        assertTrue(verify.contains("routePath == \"/notices\""))
        assertFalse(shell.contains("LaunchedEffect(incomingDestination, destinationNonce)"))
        assertFalse(shell.contains("lastHandledNonce"))
    }

    @Test
    fun `activity persists a pending destination and acknowledges only its nonce`() {
        val activity = read(androidRoot().resolve(
            "app/src/main/kotlin/bd/info/bsdc/app/MainActivity.kt",
        ))
        val manifest = read(androidRoot().resolve("app/src/main/AndroidManifest.xml"))
        assertTrue(manifest.contains("android:launchMode=\"singleTop\""))
        assertTrue(activity.contains("override fun onSaveInstanceState(outState: Bundle)"))
        assertTrue(activity.contains("restoreLinkState(savedInstanceState)"))
        assertTrue(activity.contains("override fun onNewIntent(intent: Intent)"))
        assertTrue(activity.contains("dispatchNewIntent(intent)"))
        assertTrue(activity.contains("internal fun dispatchNewIntent(intent: Intent)"))
        assertTrue(activity.contains("setIntent(intent)"))
        assertTrue(activity.contains("resolveIncomingIntent(intent)"))
        assertTrue(activity.contains("outState.putLong(STATE_PENDING_NONCE, pending.nonce)"))
        assertTrue(activity.contains("pendingDeepLink?.nonce == nonce"))
        assertTrue(activity.contains("val extrasResult = runCatching { incoming.extras }"))
        assertTrue(activity.contains("val extras = extrasResult.getOrNull()"))
        assertTrue(activity.contains("if (extras != null)"))
        assertTrue(activity.contains("Conflicting data URI and notification destinations."))
        assertTrue(activity.contains("runCatching { extras.get(key) as? String }.getOrNull()"))
        assertTrue(activity.contains("LinkDestinationCodec.encode(destination)"))
    }

    @Test
    fun `switching identities clears the previous session before profile hydration`() {
        val authRepository = read(androidRoot().resolve(
            "core/auth/src/main/kotlin/bd/info/bsdc/app/core/auth/AuthRepository.kt",
        ))
        val listener = authRepository.substringAfter("private val authListener = FirebaseAuth.AuthStateListener { auth ->")
            .substringBefore("\n    }\n\n    init")
        assertTrue(listener.contains("val activeUid = _state.value.session?.uid"))
        assertTrue(listener.contains("if (activeUid != user.uid)"))
        assertTrue(listener.contains("AuthStateSnapshot(gate = AuthGateState.INITIALIZING, isBusy = true)"))
        assertTrue(listener.indexOf("AuthStateSnapshot(gate = AuthGateState.INITIALIZING") < listener.indexOf("hydrateUserSession(user)"))
    }

    @Test
    fun `gate sign-outs revoke push and wipe account data before changing accounts`() {
        val shell = read(androidRoot().resolve(
            "app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAppShell.kt",
        ))
        val cleanup = shell.substringAfter("fun signOutAndClearAccountData(onComplete: () -> Unit = {}) {")
            .substringBefore("\n    }\n\n    // Enforce live account/network")
        val unregisterPushAt = cleanup.indexOf("unregisterOnSignOut")
        val signOutAt = cleanup.indexOf("atomicSignOut { wipeLocalAccountData() }")
        assertTrue(unregisterPushAt >= 0 && unregisterPushAt < signOutAt)
        assertTrue(shell.contains("onSwitchAccount = { signOutAndClearAccountData() }"))
        assertTrue(shell.contains("onSignOut = { signOutAndClearAccountData() }"))
        val revokeAll = shell.substringAfter("suspend fun revokeAllSessionsAndClearAccountData(): Boolean {")
            .substringBefore("\n    }")
        val revokePushAt = revokeAll.indexOf("unregisterOnSignOut")
        val revokeSessionsAt = revokeAll.indexOf("revokeAllSessions { wipeLocalAccountData() }")
        assertTrue(revokePushAt >= 0 && revokePushAt < revokeSessionsAt)
        assertTrue(shell.contains("scope.launch { revokeAllSessionsAndClearAccountData() }"))
        assertTrue(shell.contains("onRevokeAllSessions = { revokeAllSessionsAndClearAccountData() }"))
        assertTrue(shell.contains("onRevokeAllSessions = { revokeSessionsAndClearAccountData() }"))
        val authScreens = read(androidRoot().resolve(
            "feature/onboarding/src/main/kotlin/bd/info/bsdc/app/feature/onboarding/AuthScreens.kt",
        ))
        assertTrue(authScreens.contains("onClick = onSwitchAccount"))
        assertFalse(authScreens.contains("authRepository.atomicSignOut()"))
        val onboarding = read(androidRoot().resolve(
            "feature/onboarding/src/main/kotlin/bd/info/bsdc/app/feature/onboarding/OnboardingWizardScreen.kt",
        ))
        assertTrue(onboarding.contains("TextButton(onClick = onSignOut)"))
        assertFalse(onboarding.contains("authRepository.atomicSignOut()"))
    }

    @Test
    fun `resuming from background refreshes badges and push registration for ready accounts`() {
        val shell = read(androidRoot().resolve(
            "app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAppShell.kt",
        ))
        val resumeEffect = shell.substringAfter("LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {")
            .substringBefore("\n    }\n\n    // Gate screens rendered before entering the NavHost shell.")
        assertTrue(resumeEffect.contains("if (readyUid != null)"))
        assertTrue(resumeEffect.contains("refreshBadges()"))
        assertTrue(resumeEffect.contains("PushRegistrationSyncWorker.enqueueImmediate(context)"))
    }

    @Test
    fun `staff routes load live authority and gate panels by permission`() {
        val repository = read(androidRoot().resolve(
            "feature/staff/src/main/kotlin/bd/info/bsdc/app/feature/staff/StaffRepository.kt",
        ))
        assertTrue(repository.contains("platformApi.fetchMyRole()"))
        assertTrue(repository.contains("supabase.rpcText(\"my_permissions\", requireAuth = true)"))
        val screen = read(androidRoot().resolve(
            "feature/staff/src/main/kotlin/bd/info/bsdc/app/feature/staff/StaffConsoleScreen.kt",
        ))
        assertTrue(screen.contains("if (!authority.isStaff)"))
        assertTrue(screen.contains("authority.allows(activeTab.requiredPermission)"))
        assertTrue(screen.contains("if (checkingAuth)"))
    }

    private fun read(path: Path): String =
        Files.readAllLines(path, StandardCharsets.UTF_8).joinToString("\n")

    private fun androidRoot(): Path {
        var directory: Path? = Path.of("").toAbsolutePath()
        while (true) {
            val candidate = directory ?: break
            if (Files.isRegularFile(candidate.resolve("settings.gradle.kts")) &&
                Files.isDirectory(candidate.resolve("app/src/main"))
            ) {
                return candidate
            }
            directory = candidate.parent
        }
        error("Could not locate android-app root for deep-link lifecycle contract tests")
    }
}
