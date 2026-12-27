package bd.info.bsdc.app.core.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OptimisticUpdateStateTest {
    @Test
    fun `displayed value is optimistic until the matching result arrives`() {
        val initial = OptimisticUpdateState(confirmed = 1)
        val pending = initial.begin(2)
        assertEquals(2, pending.displayed)
        assertTrue(pending.isPending)

        val completed = pending.complete(pending.mutation!!.token, serverValue = 2)
        assertEquals(2, completed.displayed)
        assertFalse(completed.isPending)
    }

    @Test
    fun `matching failure restores the confirmed value`() {
        val pending = OptimisticUpdateState(confirmed = 1).begin(2)
        val rolledBack = pending.rollback(pending.mutation!!.token)
        assertEquals(1, rolledBack.displayed)
        assertFalse(rolledBack.isPending)
    }

    @Test
    fun `late failure cannot undo a newer mutation`() {
        val first = OptimisticUpdateState(confirmed = 1).begin(2)
        val firstToken = first.mutation!!.token
        val second = first.begin(3)
        val secondToken = second.mutation!!.token

        val afterStaleFailure = second.rollback(firstToken)
        assertEquals(3, afterStaleFailure.displayed)
        assertTrue(afterStaleFailure.isPending)

        val completed = afterStaleFailure.complete(secondToken, serverValue = 3)
        assertEquals(3, completed.confirmed)
        assertFalse(completed.isPending)
    }

    @Test
    fun `late success cannot overwrite a newer confirmed value`() {
        val first = OptimisticUpdateState(confirmed = 1).begin(2)
        val firstToken = first.mutation!!.token
        val second = first.begin(3)
        val completed = second.complete(second.mutation!!.token, serverValue = 3)
        val stale = completed.complete(firstToken, serverValue = 2)
        assertEquals(3, stale.displayed)
    }

    @Test
    fun `reset drops pending work after an account or feed refresh`() {
        val pending = OptimisticUpdateState(confirmed = "old").begin("new")
        val reset = pending.reset("refreshed")
        assertEquals("refreshed", reset.displayed)
        assertFalse(reset.isPending)
    }

    @Test
    fun `late success advances baseline without replacing a newer pending value`() {
        val first = OptimisticUpdateState(confirmed = 1).begin(2)
        val firstToken = first.mutation!!.token
        val second = first.begin(3)
        val secondToken = second.mutation!!.token

        val afterStaleSuccess = second.complete(firstToken, serverValue = 2)
        assertEquals(3, afterStaleSuccess.displayed)
        assertEquals(2, afterStaleSuccess.confirmed)
        assertTrue(afterStaleSuccess.isPending)

        val rolledBack = afterStaleSuccess.rollback(secondToken)
        assertEquals(2, rolledBack.displayed)
        assertFalse(rolledBack.isPending)
    }

    @Test
    fun `append snapshot does not displace a pending mutation`() {
        val pending = OptimisticUpdateState(confirmed = 1).begin(2)
        val token = pending.mutation!!.token
        val synced = pending.confirm(serverValue = 99)

        assertEquals(2, synced.displayed)
        assertEquals(1, synced.confirmed)
        assertEquals(2, synced.complete(token, serverValue = 2).displayed)
    }

    @Test
    fun `tokens remain unique after reset so late completions stay stale`() {
        val initial = OptimisticUpdateState(confirmed = "old")
        val first = initial.begin("first")
        val firstToken = first.mutation!!.token
        val reset = first.reset("refreshed")
        val second = reset.begin("second")

        assertTrue(second.mutation!!.token != firstToken)
        val afterStaleCompletion = second.complete(firstToken, serverValue = "stale")
        assertEquals("second", afterStaleCompletion.displayed)
        assertTrue(afterStaleCompletion.isPending)
    }
}
