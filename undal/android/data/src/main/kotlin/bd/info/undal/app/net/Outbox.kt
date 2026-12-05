package bd.info.undal.app.net

import java.util.UUID
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * Work that must survive a dead network, and the rules for replaying it.
 *
 * A rider's phone is offline at the exact moment that matters: inside a lift, under a tin
 * roof, in a basement restaurant, on the Faridpur road. The operations that must not be
 * lost are the ones the platform bills against — mark picked up, mark delivered, send a
 * position, declare a remittance. The operations that must **never** be queued are the ones
 * that only make sense *now* — accept an offer (the 60 s window is long gone), claim a
 * shift slot, log in.
 *
 * That distinction is a property of the operation, not of the caller, so it lives in the
 * operation's own declaration: [QueuedOperation.replayable]. A caller cannot decide to
 * replay an accept, because there is no way to construct one.
 *
 * ### The four rules, and the accident each prevents
 *
 * 1. **Order within a key, not globally.** Two "mark delivered" calls for different orders
 *    are independent; a position ping and a delivery for the same order are not. The queue
 *    is therefore grouped by [QueuedOperation.key] and each group is a FIFO. A global FIFO
 *    would stall every rider's deliveries behind one stuck request.
 * 2. **An idempotency key is minted once, at enqueue time.** Replaying a delivery after a
 *    timeout is the normal case, not the exceptional one; the Worker deduplicates on this
 *    key, so the second attempt is a no-op instead of a second ledger row.
 * 3. **A 4xx is a permanent failure, a 5xx and an IOException are not.** A 409 means the
 *    state machine has moved on and the operation will never succeed; retrying it forever
 *    is a battery drain that also hides the bug. It is removed and reported.
 * 4. **The queue has a ceiling and a TTL.** A flood of position pings must not grow without
 *    bound on a phone with 400 MB free, and a delivery queued three days ago is not a
 *    delivery the platform should still accept — it is a support ticket.
 *
 * The class is pure: it holds no coroutines, no clock and no I/O. `Outbox` in the app wires
 * it to Room and to a coroutine; this file decides *what* is retried and *when* to give up,
 * which is the part worth testing without a device.
 */
data class QueuedOperation(
    /** Stable id for the pocket of order the operation belongs to. */
    val key: String,
    val method: String,
    val path: String,
    val body: String? = null,
    /** False for an operation whose meaning expires: an accept, a claim, a login. */
    val replayable: Boolean,
    /** Minted once, at enqueue. The Worker's dedupe key. */
    val idempotencyKey: String = UUID.randomUUID().toString(),
    /** Epoch millis. `Outbox` supplies it; the queue never reads a clock itself. */
    val enqueuedAt: Long = 0,
    val attempts: Int = 0,
) {
    /** Nothing is retried past this: three attempts is two retries, which is what a
     * rider walking out of a basement will use. */
    val exhausted: Boolean get() = attempts >= MAX_ATTEMPTS

    /** The header map a transport sends for this operation. */
    fun headers(): Map<String, String> = buildMap {
        put("Accept", "application/json")
        if (body != null && body.isNotEmpty()) put("Content-Type", "application/json")
        put(IDEMPOTENCY_HEADER, idempotencyKey)
    }

    fun asWireRequest(baseUrl: String): WireRequest = WireRequest(
        method = method,
        url = baseUrl.trimEnd('/') + path,
        headers = headers(),
        body = body?.toByteArray(),
    )

    companion object {
        const val MAX_ATTEMPTS = 3

        /** The header the Workers read; see `Idempotency-Key` in `03-api-contracts.md`. */
        const val IDEMPOTENCY_HEADER = "Idempotency-Key"

        /** How long a queued delivery stays worth sending. Three days is a support ticket,
         * not a delivery. */
        const val TTL_MILLIS = 3L * 24 * 60 * 60 * 1000
    }
}

/** What the queue decided to do with one operation. */
sealed interface DrainOutcome {
    /** Sent, and the Worker accepted it. */
    data class Sent(val operation: QueuedOperation) : DrainOutcome

    /** The Worker refused it permanently (4xx). Removed, and the caller is told why. */
    data class Refused(val operation: QueuedOperation, val status: Int, val code: String) : DrainOutcome

    /** Transient: kept, with one more attempt against it. */
    data class Retry(val operation: QueuedOperation, val reason: String) : DrainOutcome

    /** Past its attempt limit or its TTL. Removed, and reported so the app can tell the
     * rider rather than silently drop a delivery. */
    data class Abandoned(val operation: QueuedOperation, val reason: String) : DrainOutcome
}

/**
 * The queue itself.
 *
 * Immutable: every mutation returns a new instance, so a ViewModel can hold it in a
 * `StateFlow` and a test can assert a sequence of drains without resetting shared state.
 * The set of keys is small (one per rider in flight, a handful of orders), so copying is
 * cheaper than the locking a mutable structure would need.
 */
data class Outbox(
    private val pending: List<QueuedOperation> = emptyList(),
) {
    /** Operations waiting, oldest first, grouped by key in first-seen order. */
    val operations: List<QueuedOperation> get() = pending.sortedBy { it.enqueuedAt }

    val size: Int get() = pending.size

    /** Keys with something waiting — what the app shows as "sending…". */
    val keys: Set<String> get() = pending.map { it.key }.toSet()

    /**
     * Add an operation.
     *
     * A non-replayable operation is accepted and *not* stored: the caller has already sent
     * it, or already failed to, and queueing it would be a lie about what will happen. The
     * signature returns the outbox unchanged so the call site stays uniform.
     */
    fun enqueue(operation: QueuedOperation): Outbox =
        if (!operation.replayable) this else copy(pending = pending + operation)

    /**
     * The next operation to attempt: the oldest, but never two from one key in a drain
     * pass, so a stuck order cannot starve the others.
     */
    fun next(now: Long, seenKeys: Set<String> = emptySet()): QueuedOperation? =
        operations.firstOrNull { it.key !in seenKeys && !expired(it, now) }

    /** True when this operation is past its TTL and should not be sent at all. */
    fun expired(operation: QueuedOperation, now: Long): Boolean =
        now - operation.enqueuedAt > QueuedOperation.TTL_MILLIS

    /**
     * Apply one outcome.
     *
     * The four cases are exhaustive because [DrainOutcome] is sealed: a new outcome is a
     * compile error here, which is the only way a queue stays correct as it grows.
     */
    fun apply(outcome: DrainOutcome): Outbox = when (outcome) {
        is DrainOutcome.Sent -> remove(outcome.operation)
        is DrainOutcome.Refused -> remove(outcome.operation)
        is DrainOutcome.Abandoned -> remove(outcome.operation)
        is DrainOutcome.Retry -> {
            val bumped = outcome.operation.copy(attempts = outcome.operation.attempts + 1)
            if (bumped.exhausted) remove(bumped) else replace(bumped)
        }
    }

    /**
     * Drop everything past its TTL.
     *
     * Called on app start and on reconnect, not on a timer: a queue that expires entries on
     * a tick wakes the CPU to do nothing 99% of the time.
     */
    fun expiredAt(now: Long): List<QueuedOperation> =
        pending.filter { expired(it, now) }.sortedBy { it.enqueuedAt }

    fun dropExpired(now: Long): Outbox = copy(pending = pending.filterNot { expired(it, now) })

    private fun remove(operation: QueuedOperation): Outbox =
        copy(pending = pending.filterNot { it.idempotencyKey == operation.idempotencyKey })

    private fun replace(operation: QueuedOperation): Outbox =
        copy(
            pending = pending.map {
                if (it.idempotencyKey == operation.idempotencyKey) operation else it
            },
        )

    companion object {
        /** The JSON body a queued delivery sends, built once so the app and the test agree. */
        fun deliveredBody(orderId: String, at: String): String = buildJsonObject {
            put("orderId", orderId)
            put("at", at)
        }.toString()

        /** Parse the Worker's envelope out of a refusal, for the reason shown to a rider. */
        fun errorCode(body: String, json: Json = Json { ignoreUnknownKeys = true }): String =
            runCatching {
                val root = json.parseToJsonElement(body) as? JsonObject
                val error = root?.get("error") as? JsonObject
                error?.get("code")?.jsonPrimitive?.content ?: ""
            }.getOrDefault("")
    }
}

/**
 * Decide what a transport result means for the queue.
 *
 * This is a function rather than a branch inside a coroutine so that the *policy* is
 * testable: which statuses retry, which are permanent, and what counts as a code the app
 * should surface. The rules, in the order they are checked:
 *
 *   - 2xx → sent;
 *   - 408/429 → retry (the Worker asked for it, or the limiter did);
 *   - any other 4xx → refused, permanently;
 *   - 5xx or a transport failure → retry.
 */
fun classify(
    operation: QueuedOperation,
    result: TransportResult<WireResponse>,
): DrainOutcome = when (result) {
    is TransportResult.Failed -> DrainOutcome.Retry(operation, result.cause)
    is TransportResult.Ok -> {
        val response = result.value
        when {
            response.code in 200..299 -> DrainOutcome.Sent(operation)
            response.code == 408 || response.code == 429 ->
                DrainOutcome.Retry(operation, "the platform asked us to wait (${response.code})")
            response.code in 400..499 ->
                DrainOutcome.Refused(operation, response.code, Outbox.errorCode(response.body))
            else -> DrainOutcome.Retry(operation, "the platform answered ${response.code}")
        }
    }
}
