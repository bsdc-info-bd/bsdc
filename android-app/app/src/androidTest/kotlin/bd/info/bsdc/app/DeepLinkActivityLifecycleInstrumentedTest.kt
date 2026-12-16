package bd.info.bsdc.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises cold-link lifecycle and warm intent-dispatch handling; route policy is covered by local JVM tests. */
@RunWith(AndroidJUnit4::class)
class DeepLinkActivityLifecycleInstrumentedTest {
    private val context: Context
        get() = ApplicationProvider.getApplicationContext<Context>()

    @Test
    fun trustedColdLinkSurvivesActivityRecreation() {
        val target = Uri.parse("https://www.bsdc.info.bd/p/tlr-emulator-smoke")
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            data = target
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }

        ActivityScenario.launch<MainActivity>(launchIntent).use { scenario ->
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            scenario.onActivity { activity ->
                assertFalse("MainActivity should remain alive for a trusted cold link", activity.isFinishing)
                assertEquals(target, activity.intent.data)
            }

            // ActivityScenario recreation covers the saved-instance-state path; it is not a
            // substitute for force-stop/process-death verification on release devices.
            scenario.recreate()
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            scenario.onActivity { activity ->
                assertFalse("MainActivity should restore without crashing", activity.isFinishing)
                assertEquals(target, activity.intent.data)
            }
        }
    }

    @Test
    fun warmSingleTopCallbackUpdatesTheExistingActivityIntent() {
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }

        ActivityScenario.launch<MainActivity>(launchIntent).use { scenario ->
            var originalActivityIdentity = 0
            scenario.onActivity { activity ->
                originalActivityIdentity = System.identityHashCode(activity)
            }

            val target = Uri.parse("https://www.bsdc.info.bd/p/tlr-warm-smoke")
            val incoming = Intent(Intent.ACTION_VIEW, target).setClass(context, MainActivity::class.java)
            // The manifest contract test covers singleTop launch mode. Invoke the production
            // dispatch path on the scenario-owned instance so this test can verify intent handling
            // without creating another task that prevents lifecycle teardown on API 35.
            scenario.onActivity { activity ->
                activity.dispatchNewIntent(incoming)
            }
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()

            scenario.onActivity { activity ->
                assertEquals(
                    "warm callback must keep the current Activity instance",
                    originalActivityIdentity,
                    System.identityHashCode(activity),
                )
                assertFalse("MainActivity should remain alive after a warm link", activity.isFinishing)
                assertEquals(target.toString(), activity.intent.dataString)
                activity.finish()
            }
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        }
    }
}
