package bd.info.undal.app.net

import com.google.common.truth.Truth.assertThat
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import org.junit.Test

/**
 * The engine seam: the client's behaviour must not depend on which transport is under it.
 *
 * R31 moved `ApiClient` off `OkHttpClient` and onto [Transport] so the app can move to
 * Okronet/Cronet without touching a call site. A refactor like that is only safe if the
 * behaviour it preserved is *asserted*, so these tests drive the real client over a replay
 * transport and check the three things that were previously implicit in OkHttp:
 *
 *   - the bearer header is added after the token provider is awaited;
 *   - one 401 triggers exactly one forced refresh and one retry;
 *   - a second 401 is the end of the session, not a loop.
 */
class TransportTest {

    @Serializable
    data class Thing(val id: String)

    private class CountingTokens(private val values: List<String>) : TokenProvider {
        val calls = AtomicInteger()
        val refreshes = AtomicInteger()
        override suspend fun idToken(forceRefresh: Boolean): String {
            calls.incrementAndGet()
            if (forceRefresh) refreshes.incrementAndGet()
            return values[minOf(calls.get() - 1, values.size - 1)]!!
        }
    }

    private fun client(transport: Transport, tokens: TokenProvider) =
        ApiClient("https://core.test/", tokens, transport)

    @Test
    fun `a successful call decodes and sends the bearer token`() = runBlocking {
        val transport = ReplayTransport {
            TransportResult.Ok(WireResponse(200, """{"id":"o-1"}""", emptyMap()))
        }
        val tokens = CountingTokens(listOf("token-a"))
        val result = client(transport, tokens).get<Thing>("/v1/orders/o-1")

        assertThat((result as ApiResult.Ok).value.id).isEqualTo("o-1")
        val sent = transport.requests.single()
        assertThat(sent.headers["Authorization"]).isEqualTo("Bearer token-a")
        assertThat(sent.url).isEqualTo("https://core.test/v1/orders/o-1")
        assertThat(sent.method).isEqualTo("GET")
    }

    @Test
    fun `one 401 refreshes once and retries once`() = runBlocking {
        val transport = ReplayTransport { request ->
            if (request.headers["Authorization"] == "Bearer fresh") {
                TransportResult.Ok(WireResponse(200, """{"id":"o-1"}""", emptyMap()))
            } else {
                TransportResult.Ok(WireResponse(401, """{"error":{"code":"UNAUTHENTICATED"}}""", emptyMap()))
            }
        }
        val tokens = CountingTokens(listOf("stale", "fresh"))
        val result = client(transport, tokens).get<Thing>("/v1/orders/o-1")

        assertThat(result).isInstanceOf(ApiResult.Ok::class.java)
        assertThat(tokens.refreshes.get()).isEqualTo(1)
        assertThat(transport.requests).hasSize(2)
        assertThat(transport.requests[1]!!.headers["Authorization"]).isEqualTo("Bearer fresh")
    }

    @Test
    fun `a second 401 ends the session instead of looping`() = runBlocking {
        val transport = ReplayTransport {
            TransportResult.Ok(WireResponse(401, """{"error":{"code":"UNAUTHENTICATED"}}""", emptyMap()))
        }
        val tokens = CountingTokens(listOf("stale"))
        val result = client(transport, tokens).get<Thing>("/v1/orders/o-1")

        assertThat(result).isInstanceOf(ApiResult.Err::class.java)
        val error = (result as ApiResult.Err).error
        assertThat(error).isInstanceOf(ApiError.Unauthorized::class.java)
        // Two requests: the original and the one retry. A third would be a loop.
        assertThat(transport.requests).hasSize(2)
    }

    @Test
    fun `a 422 is a refusal with the Worker's code`() = runBlocking {
        val transport = ReplayTransport {
            TransportResult.Ok(
                WireResponse(
                    422,
                    """{"error":{"code":"BUSINESS_RULE","message":"store closed"}}""",
                    emptyMap(),
                ),
            )
        }
        val result = client(transport, CountingTokens(listOf("t"))).post<Thing, Thing>("/v1/x", Thing("a"))
        val error = (result as ApiResult.Err).error
        assertThat(error).isInstanceOf(ApiError.Refused::class.java)
        assertThat((error as ApiError.Refused).code).isEqualTo("BUSINESS_RULE")
        assertThat(error.message).isEqualTo("store closed")
    }

    @Test
    fun `an IOException becomes Offline, distinct from a 5xx`() = runBlocking {
        val offline = client(offlineTransport("no route to host"), CountingTokens(listOf("t")))
            .get<Thing>("/v1/x")
        assertThat((offline as ApiResult.Err).error).isInstanceOf(ApiError.Offline::class.java)

        val server = client(
            ReplayTransport { TransportResult.Ok(WireResponse(503, "busy", emptyMap())) },
            CountingTokens(listOf("t")),
        ).get<Thing>("/v1/x")
        assertThat((server as ApiResult.Err).error).isInstanceOf(ApiError.Transient::class.java)
    }

    @Test
    fun `an unreadable body is Transient, not Offline`() = runBlocking {
        val transport = ReplayTransport {
            TransportResult.Ok(WireResponse(200, "<html>not json</html>", emptyMap()))
        }
        val result = client(transport, CountingTokens(listOf("t"))).get<Thing>("/v1/x")
        assertThat((result as ApiResult.Err).error).isInstanceOf(ApiError.Transient::class.java)
    }

    @Test
    fun `a token provider that fails offline never sends a request`() = runBlocking {
        val tokens = object : TokenProvider {
            override suspend fun idToken(forceRefresh: Boolean): String =
                throw java.io.IOException("token cache unavailable")
        }
        val transport = ReplayTransport { TransportResult.Ok(WireResponse(200, "{}", emptyMap())) }
        val result = client(transport, tokens).get<Thing>("/v1/x")
        assertThat((result as ApiResult.Err).error).isInstanceOf(ApiError.Offline::class.java)
        assertThat(transport.requests).isEmpty()
    }

    @Test
    fun `a POST with no body sends no Content-Type`() = runBlocking {
        val transport = ReplayTransport { TransportResult.Ok(WireResponse(200, "{}", emptyMap())) }
        client(transport, CountingTokens(listOf("t"))).postEmpty<Thing>("/v1/tick")
        val sent = transport.requests.single()
        assertThat(sent.headers.containsKey("Content-Type")).isFalse()
        assertThat(sent.body).isNull()
    }

    @Test
    fun `the replay transport records every attempt, for asserting the retry`() {
        val transport = ReplayTransport { TransportResult.Failed("nope") }
        val handle = transport.call(
            WireRequest("GET", "https://x.test/a", mapOf("Accept" to "application/json"), null),
        )
        runCatching { handle.execute() }
        assertThat(transport.requests).hasSize(1)
    }
}
