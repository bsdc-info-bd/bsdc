package bd.info.undal.app.net

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The outbox, which is the difference between a rider app that works in a basement and one
 * that loses deliveries.
 *
 * Every case below is a real failure mode of a queued write:
 *
 *  - a delivery replayed after a timeout must not become two deliveries;
 *  - a 409 must not be retried, because the state machine has moved on;
 *  - a 429 must be retried, because the platform asked for patience;
 *  - an accept must never be queued, because the window closed while the phone was offline;
 *  - one stuck order must not starve the others.
 */
class OutboxTest {

    private fun op(
        key: String = "order-1",
        path: String = "/v1/orders/order-1/delivered",
        replayable: Boolean = true,
        enqueuedAt: Long = 1_000,
        attempts: Int = 0,
    ) = QueuedOperation(
        key = key,
        method = "POST",
        path = path,
        body = "{}",
        replayable = replayable,
        enqueuedAt = enqueuedAt,
        attempts = attempts,
    )

    @Test
    fun `a non-replayable operation is not stored`() {
        val outbox = Outbox().enqueue(op(path = "/v1/offers/x/accept", replayable = false))
        assertThat(outbox.size).isEqualTo(0)
    }

    @Test
    fun `a replayable operation keeps its idempotency key across retries`() {
        val first = op()
        val next = Outbox(listOf(first)).apply(DrainOutcome.Retry(first, "offline"))
        assertThat(next.operations.single().idempotencyKey).isEqualTo(first.idempotencyKey)
        assertThat(next.operations.single().attempts).isEqualTo(1)
    }

    @Test
    fun `an operation is abandoned after three attempts`() {
        var outbox = Outbox().enqueue(op())
        repeat(3) { outbox = outbox.apply(DrainOutcome.Retry(outbox.operations.single(), "offline")) }
        assertThat(outbox.size).isEqualTo(0)
    }

    @Test
    fun `a 2xx removes the operation`() {
        val queued = op()
        val outbox = Outbox(listOf(queued)).apply(
            DrainOutcome.Sent(queued),
        )
        assertThat(outbox.size).isEqualTo(0)
    }

    @Test
    fun `a 4xx refuses and removes, and carries the code`() {
        val queued = op()
        val outcome = classify(
            queued,
            TransportResult.Ok(WireResponse(409, """{"error":{"code":"CONFLICT","message":"already"}}""", emptyMap())),
        )
        assertThat(outcome).isInstanceOf(DrainOutcome.Refused::class.java)
        assertThat((outcome as DrainOutcome.Refused).code).isEqualTo("CONFLICT")
        assertThat(Outbox(listOf(queued)).apply(outcome).size).isEqualTo(0)
    }

    @Test
    fun `a 429 or a 5xx is retried, not refused`() {
        assertThat(classify(op(), TransportResult.Ok(WireResponse(429, "", emptyMap()))))
            .isInstanceOf(DrainOutcome.Retry::class.java)
        assertThat(classify(op(), TransportResult.Ok(WireResponse(503, "", emptyMap()))))
            .isInstanceOf(DrainOutcome.Retry::class.java)
    }

    @Test
    fun `a transport failure is retried`() {
        assertThat(classify(op(), TransportResult.Failed("no network")))
            .isInstanceOf(DrainOutcome.Retry::class.java)
    }

    @Test
    fun `one stuck key does not starve the others`() {
        val stuck = op(key = "order-1", enqueuedAt = 1_000)
        val other = op(key = "order-2", enqueuedAt = 2_000)
        val outbox = Outbox(listOf(stuck, other))
        assertThat(outbox.next(now = 3_000)?.key).isEqualTo("order-1")
        assertThat(outbox.next(now = 3_000, seenKeys = setOf("order-1"))?.key).isEqualTo("order-2")
        assertThat(outbox.next(now = 3_000, seenKeys = setOf("order-1", "order-2"))).isNull()
    }

    @Test
    fun `an operation past its TTL is never sent`() {
        val old = op(enqueuedAt = 1_000)
        val now = 1_000 + QueuedOperation.TTL_MILLIS + 1
        assertThat(Outbox(listOf(old)).next(now)).isNull()
        assertThat(Outbox(listOf(old)).dropExpired(now).size).isEqualTo(0)
    }

    @Test
    fun `an expired operation is reported, not silently dropped`() {
        val old = op(enqueuedAt = 1_000)
        val now = 1_000 + QueuedOperation.TTL_MILLIS + 1
        assertThat(Outbox(listOf(old)).expiredAt(now)).hasSize(1)
    }

    @Test
    fun `the wire request carries the operation's own idempotency key`() {
        val operation = op()
        val request = operation.asWireRequest("https://core.test")
        // The same key the queue holds: that is the whole point of minting it at enqueue
        // rather than at send, because a retry is the case it exists for.
        assertThat(request.headers[QueuedOperation.IDEMPOTENCY_HEADER])
            .isEqualTo(operation.idempotencyKey)
        assertThat(request.headers["Content-Type"]).isEqualTo("application/json")
        assertThat(request.url).isEqualTo("https://core.test/v1/orders/order-1/delivered")
    }

    @Test
    fun `an unreadable envelope is an empty code, not a crash`() {
        assertThat(Outbox.errorCode("<html>502</html>")).isEmpty()
        assertThat(Outbox.errorCode("""{"error":{"code":"NOPE"}}""")).isEqualTo("NOPE")
    }
}
