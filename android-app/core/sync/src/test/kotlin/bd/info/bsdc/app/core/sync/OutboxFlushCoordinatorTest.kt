package bd.info.bsdc.app.core.sync

import bd.info.bsdc.app.core.database.PendingOutboxMessageEntity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OutboxFlushCoordinatorTest {

    @Test
    fun `interrupted sending row is recovered and retried with the same client id`() = runTest {
        val store = FakeOutboxStore(message(status = "SENDING", retryCount = 2))
        val sent = mutableListOf<String>()
        val coordinator = OutboxFlushCoordinator(store, { sent += it.clientMessageId })

        val summary = coordinator.flushAll()

        assertEquals(OutboxFlushSummary(attempted = 1, succeeded = 1), summary)
        assertEquals(listOf("client-1"), sent)
        assertTrue(store.rows.isEmpty())
    }

    @Test
    fun `failed attempt remains queued and retry reuses the request key`() = runTest {
        val store = FakeOutboxStore(message(status = "PENDING"))
        val sent = mutableListOf<String>()
        val coordinator = OutboxFlushCoordinator(store, {
            sent += it.clientMessageId
            if (sent.size == 1) error("offline")
        })

        val first = coordinator.flushOne("client-1")
        assertTrue(first.isFailure)
        assertEquals("FAILED", store.rows.single().status)
        assertEquals(1, store.rows.single().retryCount)

        val second = coordinator.flushOne("client-1")
        assertTrue(second.isSuccess)
        assertEquals(listOf("client-1", "client-1"), sent)
        assertTrue(store.rows.isEmpty())
    }

    @Test
    fun `concurrent foreground and background flushes send one row once`() = runTest {
        val store = FakeOutboxStore(message(status = "PENDING"))
        var sendCount = 0
        val mutex = Mutex()
        val coordinator = OutboxFlushCoordinator(store, {
            sendCount++
            delay(100)
        }, mutex = mutex)

        val results = listOf(
            async { coordinator.flushAll() },
            async { coordinator.flushAll() },
        ).awaitAll()

        assertEquals(1, sendCount)
        assertEquals(1, results.sumOf { it.succeeded })
        assertTrue(store.rows.isEmpty())
    }

    @Test
    fun `cancelled attempt stays recoverable and reuses the same key`() = runTest {
        val store = FakeOutboxStore(message(status = "PENDING"))
        val sent = mutableListOf<String>()
        var cancelNext = true
        val coordinator = OutboxFlushCoordinator(store, {
            sent += it.clientMessageId
            if (cancelNext) throw CancellationException("screen closed")
        })

        val first = runCatching { coordinator.flushOne("client-1") }
        assertTrue(first.isFailure)
        assertEquals("SENDING", store.rows.single().status)

        cancelNext = false
        val second = coordinator.flushOne("client-1")
        assertTrue(second.isSuccess)
        assertEquals(listOf("client-1", "client-1"), sent)
        assertTrue(store.rows.isEmpty())
    }

    @Test
    fun `local removal failure does not turn a committed send into a retry`() = runTest {
        val store = FakeOutboxStore(message(status = "PENDING"))
        store.failRemoves = true
        var sendCount = 0
        val coordinator = OutboxFlushCoordinator(store, { sendCount++ })

        val result = coordinator.flushOne("client-1")

        assertTrue(result.isSuccess)
        assertEquals(1, sendCount)
        assertEquals("SENDING", store.rows.single().status)
    }

    @Test
    fun `manual retry can override automatic retry ceiling without changing key`() = runTest {
        val store = FakeOutboxStore(message(status = "FAILED", retryCount = 6))
        val sent = mutableListOf<String>()
        val coordinator = OutboxFlushCoordinator(store, { sent += it.clientMessageId })

        val automatic = coordinator.flushAll()
        assertEquals(0, automatic.attempted)
        assertEquals(1, store.rows.size)
        val automaticOne = coordinator.flushOne("client-1")
        assertTrue(automaticOne.isSuccess)
        assertEquals(false, automaticOne.getOrNull())

        val manual = coordinator.flushOne("client-1", force = true)
        assertTrue(manual.isSuccess)
        assertEquals(listOf("client-1"), sent)
        assertTrue(store.rows.isEmpty())
    }

    private fun message(status: String, retryCount: Int = 0) = PendingOutboxMessageEntity(
        clientMessageId = "client-1",
        conversationId = "conversation-1",
        replyToMessageId = null,
        body = "hello",
        kind = "text",
        mediaUrl = "",
        mediaName = "",
        codeLanguage = "",
        status = status,
        retryCount = retryCount,
        createdAtEpochMs = 1L,
    )

    private class FakeOutboxStore(initial: PendingOutboxMessageEntity) : OutboxFlushStore {
        val rows = mutableListOf(initial)
        var failRemoves = false

        override suspend fun recoverInterrupted() {
            rows.replaceAll { if (it.status == "SENDING") it.copy(status = "FAILED") else it }
        }

        override suspend fun listFlushable(): List<PendingOutboxMessageEntity> = rows.filter {
            it.status in setOf("PENDING", "FAILED") && it.retryCount < OutboxFlushPolicy.MAX_AUTOMATIC_RETRIES
        }

        override suspend fun findByClientId(clientId: String): PendingOutboxMessageEntity? =
            rows.firstOrNull { it.clientMessageId == clientId }

        override suspend fun markSending(clientId: String, retryCount: Int) {
            rows.replaceAll { if (it.clientMessageId == clientId) it.copy(status = "SENDING", retryCount = retryCount) else it }
        }

        override suspend fun markFailed(clientId: String, retryCount: Int) {
            rows.replaceAll { if (it.clientMessageId == clientId) it.copy(status = "FAILED", retryCount = retryCount) else it }
        }

        override suspend fun remove(clientId: String) {
            if (failRemoves) error("Room unavailable")
            rows.removeAll { it.clientMessageId == clientId }
        }
    }
}
