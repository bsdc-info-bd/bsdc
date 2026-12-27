package bd.info.bsdc.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MessengerDeepLinkContractTest {
    @Test
    fun `message permalink preserves the exact conversation and auth requirement`() {
        val conversationId = "11111111-2222-3333-4444-555555555555"
        val resolved = resolveNativePath("/messages/$conversationId?from=push")

        assertEquals(MainTab.MESSAGES, resolved.tab)
        assertEquals(conversationId, resolved.messengerConversationId)
        assertTrue(resolved.stack.isEmpty())
        assertFalse(resolved.allowGuest)
    }

    @Test
    fun `inbox and malformed thread paths never open a partial conversation`() {
        assertEquals(MainTab.MESSAGES, resolveNativePath("/messages").tab)
        assertNull(resolveNativePath("/messages").messengerConversationId)

        listOf(
            "/messages/thread-42/other",
            "/messages/bad%2fthread",
            "/messages/thread%20name",
            "/messages/../other",
        ).forEach { path ->
            val resolved = resolveNativePath(path)
            assertEquals("$path must fall back to Home", MainTab.HOME, resolved.tab)
            assertNull("$path must not open a thread", resolved.messengerConversationId)
            assertTrue(resolved.stack.isEmpty())
        }
    }
}
