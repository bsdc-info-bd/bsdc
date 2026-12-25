package bd.info.bsdc.app.core.push

import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PushEventBusTest {

    @After
    fun clearActiveConversation() {
        PushEventBus.clearActiveConversation("conversation-1")
        PushEventBus.clearActiveConversation("conversation-2")
    }

    @Test
    fun `passive messages are suppressed only in the exact open conversation`() {
        PushEventBus.setActiveConversation("conversation-1")

        assertTrue(PushEventBus.shouldSuppressNotification("message", "conversation-1"))
        assertTrue(PushEventBus.shouldSuppressNotification("group_message", "conversation-1"))
        assertTrue(PushEventBus.shouldSuppressNotification("reaction_message", "conversation-1"))
        assertTrue(PushEventBus.shouldSuppressNotification("read_receipt", "conversation-1"))
        assertFalse(PushEventBus.shouldSuppressNotification("message", "conversation-2"))
        assertFalse(PushEventBus.shouldSuppressNotification("message", null))
    }

    @Test
    fun `calls typing and unrelated kinds are not silenced`() {
        PushEventBus.setActiveConversation("conversation-1")

        assertFalse(PushEventBus.shouldSuppressNotification("call", "conversation-1"))
        assertFalse(PushEventBus.shouldSuppressNotification("call_missed", "conversation-1"))
        assertFalse(PushEventBus.shouldSuppressNotification("typing", "conversation-1"))
        assertFalse(PushEventBus.shouldSuppressNotification("comment", "conversation-1"))
        assertFalse(PushEventBus.shouldSuppressNotification("notice_reminder", "conversation-1"))
    }

    @Test
    fun `clearing an old screen cannot clear a newer conversation`() {
        PushEventBus.setActiveConversation("conversation-1")
        PushEventBus.setActiveConversation("conversation-2")

        PushEventBus.clearActiveConversation("conversation-1")
        assertTrue(PushEventBus.isActiveConversation("conversation-2"))

        PushEventBus.clearActiveConversation("conversation-2")
        assertFalse(PushEventBus.isActiveConversation("conversation-2"))
        assertFalse(PushEventBus.shouldSuppressNotification("message", "conversation-2"))
    }
}
