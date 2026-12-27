package bd.info.bsdc.app

import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.os.LocaleListCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import bd.info.bsdc.app.core.common.AppLinkUriRouter
import bd.info.bsdc.app.core.designsystem.BsdcTheme
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.LinkDestination
import bd.info.bsdc.app.core.model.LinkDestinationCodec
import bd.info.bsdc.app.core.model.MotionPreference
import bd.info.bsdc.app.core.model.PendingDeepLink
import bd.info.bsdc.app.core.model.ThemeMode
import bd.info.bsdc.app.core.network.AppUiPreferences
import bd.info.bsdc.app.ui.BsdcAppShell

class MainActivity : AppCompatActivity() {

    private var activeDestination by mutableStateOf<LinkDestination>(LinkDestination.NativeRoute("/"))
    private var destinationNonce by mutableLongStateOf(0L)
    private var pendingDeepLink by mutableStateOf<PendingDeepLink?>(null)
    private var appLanguage by mutableStateOf(AppLanguage.BN)
    private var themeMode by mutableStateOf(ThemeMode.LIGHT)
    private var motionPreference by mutableStateOf(MotionPreference.FULL_3D)

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        enableHighestRefreshRate()

        appLanguage = AppUiPreferences.getLanguage(this)
        themeMode = AppUiPreferences.getThemeMode(this)
        motionPreference = AppUiPreferences.getMotionPreference(this)
        val desiredTags = appLanguage.tag
        if (AppCompatDelegate.getApplicationLocales().toLanguageTags() != desiredTags) {
            AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(desiredTags))
        }

        if (savedInstanceState == null || !restoreLinkState(savedInstanceState)) {
            resolveIncomingIntent(intent)
        }

        val container = (application as BsdcApplication).container

        setContent {
            BsdcTheme(
                themeMode = themeMode,
                language = appLanguage,
                motionPreference = motionPreference,
            ) {
                BsdcAppShell(
                    container = container,
                    incomingDestination = activeDestination,
                    pendingDeepLink = pendingDeepLink,
                    language = appLanguage,
                    themeMode = themeMode,
                    motionPreference = motionPreference,
                    onChangeLanguage = { next ->
                        AppUiPreferences.setLanguage(this, next)
                        appLanguage = next
                        AppCompatDelegate.setApplicationLocales(
                            LocaleListCompat.forLanguageTags(next.tag),
                        )
                    },
                    onChangeTheme = {
                        // Keep the public callback source-compatible, but never
                        // restore a legacy non-light preference as the fixed light theme.
                        AppUiPreferences.setThemeMode(this, ThemeMode.LIGHT)
                        themeMode = ThemeMode.LIGHT
                    },
                    onChangeMotion = { next ->
                        AppUiPreferences.setMotionPreference(this, next)
                        motionPreference = next
                    },
                    onRouteEvaluated = ::enqueueDestination,
                    onPendingDeepLinkConsumed = ::consumePendingDeepLink,
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        dispatchNewIntent(intent)
    }

    /** Keeps the ActivityScenario test on its tracked instance while exercising warm-link handling. */
    internal fun dispatchNewIntent(intent: Intent) {
        setIntent(intent)
        resolveIncomingIntent(intent)
    }

    /**
     * Prefers the display's highest smooth refresh rate (90/120/144 Hz) at the
     * active physical resolution so scrolling, spring physics, and reactions
     * render natively on high-refresh-rate screens without downscaling.
     */
    @Suppress("DEPRECATION")
    private fun enableHighestRefreshRate() {
        runCatching {
            val activeDisplay = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                display
            } else {
                windowManager.defaultDisplay
            } ?: return
            val currentMode = activeDisplay.mode
            val bestMode = activeDisplay.supportedModes
                .filter {
                    it.physicalWidth == currentMode.physicalWidth &&
                        it.physicalHeight == currentMode.physicalHeight
                }
                .maxByOrNull { it.refreshRate }
                ?: return
            if (bestMode.modeId != currentMode.modeId && bestMode.refreshRate > currentMode.refreshRate) {
                val attrs = window.attributes
                attrs.preferredDisplayModeId = bestMode.modeId
                window.attributes = attrs
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        saveDestination(outState, activeDestination)
        outState.putLong(STATE_DESTINATION_NONCE, destinationNonce)
        pendingDeepLink?.let { pending ->
            outState.putLong(STATE_PENDING_NONCE, pending.nonce)
        }
    }

    private fun resolveIncomingIntent(incoming: Intent?) {
        if (incoming == null) return
        val dataUri = incoming.dataString

        // Exported Activities can be launched with hostile or incorrectly typed Bundle
        // values. Never let a malformed parcelable or a String cast take down link dispatch.
        // A missing Bundle is normal for a URI-only deep link, so it is an empty payload.
        val extrasResult = runCatching { incoming.extras }
        if (extrasResult.isFailure && !dataUri.isNullOrBlank()) {
            enqueueDestination(LinkDestination.Ignored("The notification extras could not be read."))
            return
        }
        val extras = extrasResult.getOrNull()
        val payload = buildMap {
            if (extras != null) {
                for (key in listOf(
                    "deep_link", "url", "path", "link", "type", "kind", "id",
                    "conversation_id", "metadata_json", "channel_id",
                )) {
                    val value = runCatching { extras.get(key) as? String }.getOrNull()
                    if (!value.isNullOrBlank()) put(key, value)
                }
            }
        }
        if (!dataUri.isNullOrBlank()) {
            if (payload.isEmpty()) {
                enqueueDestination(AppLinkUriRouter.resolveLink(dataUri))
                return
            }
            // A data URI and push extras are two untrusted routing inputs. Resolve both;
            // identical destinations are harmless, while any disagreement fails closed.
            val fromData = AppLinkUriRouter.resolveLink(dataUri)
            val fromPayload = AppLinkUriRouter.pushDestination(payload)
            enqueueDestination(
                if (fromData == fromPayload) fromPayload
                else LinkDestination.Ignored("Conflicting data URI and notification destinations.")
            )
            return
        }
        if (payload.isNotEmpty()) {
            enqueueDestination(AppLinkUriRouter.pushDestination(payload))
        }
    }

    private fun enqueueDestination(destination: LinkDestination) {
        activeDestination = destination
        destinationNonce += 1L
        pendingDeepLink = PendingDeepLink(destination = destination, nonce = destinationNonce)
    }

    private fun consumePendingDeepLink(nonce: Long) {
        if (pendingDeepLink?.nonce == nonce) pendingDeepLink = null
    }

    private fun restoreLinkState(state: Bundle): Boolean {
        val restoredDestination = restoreDestination(state) ?: return false
        activeDestination = restoredDestination
        destinationNonce = state.getLong(STATE_DESTINATION_NONCE, 0L).coerceAtLeast(0L)
        pendingDeepLink = if (state.containsKey(STATE_PENDING_NONCE)) {
            val nonce = state.getLong(STATE_PENDING_NONCE, destinationNonce)
            PendingDeepLink(destination = restoredDestination, nonce = nonce)
        } else {
            null
        }
        return true
    }

    private fun saveDestination(state: Bundle, destination: LinkDestination) {
        val encoded = LinkDestinationCodec.encode(destination)
        state.putString(STATE_DESTINATION_KIND, encoded.kind)
        state.putString(STATE_DESTINATION_VALUE, encoded.value)
    }

    private fun restoreDestination(state: Bundle): LinkDestination? = LinkDestinationCodec.decode(
        kind = state.getString(STATE_DESTINATION_KIND),
        value = state.getString(STATE_DESTINATION_VALUE),
    )

    private companion object {
        const val STATE_DESTINATION_KIND = "bsdc.deep-link.destination.kind"
        const val STATE_DESTINATION_VALUE = "bsdc.deep-link.destination.value"
        const val STATE_DESTINATION_NONCE = "bsdc.deep-link.destination.nonce"
        const val STATE_PENDING_NONCE = "bsdc.deep-link.pending.nonce"
    }
}
