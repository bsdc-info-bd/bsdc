package bd.info.bsdc.app.core.network

import bd.info.bsdc.app.core.model.BsdcBackendConfig
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class SupabaseCountedResponseContractTest {
    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun exactCountComesFromContentRangeNotTheSingleRowBody() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Range", "0-0/1041")
                .setBody("[{\"uid\":\"member-1\"}]"),
        )
        val baseUrl = server.url("/").toString().trimEnd('/')
        val client = SupabaseRestClient(
            config = BsdcBackendConfig(
                supabaseUrl = baseUrl,
                supabasePublishableKey = "sb_publishable_example_key",
                siteUrl = baseUrl,
            ),
            httpClient = BsdcHttpClientFactory.createKtorClient(),
            tokenProvider = { null },
        )

        val response = client.getJsonTextWithCount(
            table = "profiles",
            queryPairs = listOf("select" to "uid", "limit" to "1"),
        )

        assertEquals(1041, response.count)
        assertEquals("[{\"uid\":\"member-1\"}]", response.body)
        assertEquals("count=exact", server.takeRequest().getHeader("Prefer"))
    }

    @Test
    fun missingExactCountFailsInsteadOfBecomingZero() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("[]"))
        val baseUrl = server.url("/").toString().trimEnd('/')
        val client = SupabaseRestClient(
            config = BsdcBackendConfig(
                supabaseUrl = baseUrl,
                supabasePublishableKey = "sb_publishable_example_key",
                siteUrl = baseUrl,
            ),
            httpClient = BsdcHttpClientFactory.createKtorClient(),
            tokenProvider = { null },
        )

        try {
            client.getJsonTextWithCount(table = "profiles")
            fail("A missing Content-Range total must not be treated as zero members")
        } catch (error: SupabaseApiException) {
            assertEquals(502, error.statusCode)
        }
    }
}
