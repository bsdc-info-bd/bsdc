package bd.info.bsdc.app.feature.feed

import androidx.compose.runtime.snapshots.Snapshot
import java.io.File
import java.util.Collections
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The feed's transient status holder.
 *
 * These tests exist because every property they pin is invisible in the running app and
 * silently expensive to lose: [FeedStatusState] is the reason a bookmark tap recomposes one
 * small strip instead of the whole feed body and every visible post card. Nothing crashes if
 * the annotation is dropped or a field is turned back into a plain `var` - the app just stops
 * skipping recompositions and starts dropping frames again.
 */
class FeedStatusStateTest {

    @Test
    fun messageStartsHiddenAndRoundTrips() {
        val state = FeedStatusState()
        assertNull("the feedback toast must start hidden", state.message)

        state.message = "Saved to bookmarks."
        assertEquals("Saved to bookmarks.", state.message)

        state.message = null
        assertNull(state.message)
    }

    @Test
    fun newPostCountStartsAtZeroSoThePillStaysHidden() {
        val state = FeedStatusState()
        assertEquals(0, state.newPostCount)

        state.newPostCount = 7
        assertEquals(7, state.newPostCount)

        state.newPostCount = 0
        assertEquals(0, state.newPostCount)
    }

    @Test
    fun cacheNoticeIsIndependentOfTheToastAndThePill() {
        val state = FeedStatusState()
        state.fromCache = true
        assertTrue(state.fromCache)
        assertNull(state.message)
        assertEquals(0, state.newPostCount)

        state.message = "Post link copied to clipboard."
        assertTrue("serving from cache must survive a toast", state.fromCache)

        state.fromCache = false
        assertEquals("Post link copied to clipboard.", state.message)
    }

    /**
     * The holder is passed into [FeedStatusStrip] as a parameter. If the Compose compiler does
     * not consider it stable, that call site is non-skippable and `FeedScreen` recomposes the
     * strip - and with it re-reads the state - on every body pass, which is exactly the cost
     * this class was introduced to remove.
     *
     * `@Stable` is declared with BINARY retention, so it is written into the class file for the
     * Compose compiler but is not visible to runtime reflection: reading it back from
     * `FeedStatusState::class.java` always returns null, which is how the first version of this
     * test failed. The annotation is therefore asserted on the source instead.
     */
    @Test
    fun holderIsAnnotatedStable() {
        val source = readStripSource()
        val annotated = Regex("""@Stable\s*(?:@\w+\s*)*class\s+FeedStatusState\b""")
        assertTrue(
            "FeedStatusState lost @Stable: FeedScreen would recompose FeedStatusStrip on every " +
                "body pass, undoing the recomposition isolation",
            annotated.containsMatchIn(source),
        )
        assertTrue(
            "@Stable must stay imported in FeedStatusStrip.kt or the annotation resolves to " +
                "nothing and the compiler silently treats the holder as unstable",
            source.contains("import androidx.compose.runtime.Stable"),
        )
    }

    /** Gradle runs unit tests with the module directory as the working directory. */
    private fun readStripSource(): String {
        val relative = "src/main/kotlin/bd/info/bsdc/app/feature/feed/FeedStatusStrip.kt"
        val file = listOf(File(relative), File("feature/feed/$relative")).firstOrNull { it.isFile }
            ?: throw IllegalStateException(
                "cannot find FeedStatusStrip.kt from ${File("").absolutePath}",
            )
        return file.readText()
    }

    /**
     * A plain `var` would compile, pass every other test here, and never recompose anything:
     * the strip would show a stale banner forever. Observing a global snapshot write proves the
     * fields are backed by `mutableStateOf`.
     */
    @Test
    fun fieldsAreSnapshotBackedSoWritesInvalidateReaders() {
        val state = FeedStatusState()
        val writes: MutableList<Any> = Collections.synchronizedList(mutableListOf<Any>())
        val handle = Snapshot.registerGlobalWriteObserver { writes.add(it) }
        try {
            state.message = "Sign in to bookmark posts offline."
            state.newPostCount = 3
            state.fromCache = true
        } finally {
            handle.dispose()
        }
        assertEquals(
            "each field write must be a snapshot write, otherwise readers never recompose",
            3,
            writes.size,
        )
    }
}
