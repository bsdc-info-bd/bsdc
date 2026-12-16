package bd.info.bsdc.app

import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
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
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        }
        instrumentation.startActivitySync(launchIntent)
        instrumentation.waitForIdleSync()
        val originalActivity = resumedMainActivity(instrumentation)

        try {
            val target = Uri.parse("https://www.bsdc.info.bd/learn")
            // Launch as a browser/notification would. MainActivity's manifest singleTop mode must
            // deliver this through onNewIntent instead of creating a replacement Activity.
            val incoming = Intent(Intent.ACTION_VIEW, target).apply {
                setClass(context, MainActivity::class.java)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            context.startActivity(incoming)
            instrumentation.waitForIdleSync()

            val resumedActivity = resumedMainActivity(instrumentation)
            assertSame("warm link must keep the original Activity instance", originalActivity, resumedActivity)
            assertFalse("MainActivity should remain alive after a warm link", originalActivity.isFinishing)
            assertEquals(target.toString(), originalActivity.intent.dataString)
        } finally {
            val activeActivity = resumedMainActivityOrNull(instrumentation) ?: originalActivity
            instrumentation.runOnMainSync { activeActivity.finishAndRemoveTask() }
            instrumentation.waitForIdleSync()
        }
    }

    private fun resumedMainActivity(instrumentation: Instrumentation): MainActivity =
        resumedMainActivityOrNull(instrumentation)
            ?: error("No resumed MainActivity was found after launching a deep link")

    private fun resumedMainActivityOrNull(instrumentation: Instrumentation): MainActivity? {
        var resumed: MainActivity? = null
        instrumentation.runOnMainSync {
            resumed = ActivityLifecycleMonitorRegistry.getInstance()
                .getActivitiesInStage(Stage.RESUMED)
                .filterIsInstance<MainActivity>()
                .firstOrNull()
        }
        return resumed
    }
}
