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

/** Exercises Activity intent delivery on Android; route policy remains covered by local JVM tests. */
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
    fun warmSingleTopLinkReachesTheExistingActivityAndUpdatesItsIntent() {
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }

        ActivityScenario.launch<MainActivity>(launchIntent).use { scenario ->
            var originalActivityIdentity = 0
            scenario.onActivity { activity ->
                originalActivityIdentity = System.identityHashCode(activity)
            }

            val target = Uri.parse("https://www.bsdc.info.bd/p/tlr-warm-smoke")
            // Start from the application context, as a browser or notification does. Starting
            // MainActivity from itself can leave ActivityScenario's tracked activity PAUSED on
            // API 35 while its teardown waits for DESTROYED.
            val incoming = Intent(Intent.ACTION_VIEW, target).apply {
                setClass(context, MainActivity::class.java)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            context.startActivity(incoming)
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()

            scenario.onActivity { activity ->
                assertEquals("singleTop delivery must keep the current Activity instance", originalActivityIdentity, System.identityHashCode(activity))
                assertFalse("MainActivity should remain alive after a warm link", activity.isFinishing)
                assertEquals(target.toString(), activity.intent.dataString)
            }
        }
    }
}
