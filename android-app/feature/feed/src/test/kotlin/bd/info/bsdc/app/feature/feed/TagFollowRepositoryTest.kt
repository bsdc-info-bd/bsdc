package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.model.BsdcBackendConfig
import bd.info.bsdc.app.core.network.BsdcHttpClientFactory
import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class TagFollowRepositoryTest {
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
    fun toggleUsesTheAuthenticatedSharedRpcAndNormalizesTheSlug() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("true"))

        assertTrue(repository().toggle("  #Kotlin  "))

        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/rest/v1/rpc/toggle_tag_follow", request.path)
        assertEquals("Bearer member-jwt", request.getHeader("Authorization"))
        assertEquals("""{"p_tag_slug":"kotlin"}""", request.body.readUtf8())
    }

    @Test
    fun stateReadsOnlyTheMembersOwnFollowRow() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("""[{"tag_slug":"kotlin"}]"""))

        assertTrue(repository().fetchState("member-1", "#Kotlin"))

        val path = server.takeRequest().path.orEmpty()
        assertTrue(path.startsWith("/rest/v1/tag_follows?"))
        assertTrue(path.contains("uid=eq.member-1"))
        assertTrue(path.contains("tag_slug=eq.kotlin"))
        assertTrue(path.contains("limit=1"))
    }

    @Test
    fun missingFollowRowMeansUnfollowedAndBlankToggleDoesNotWrite() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("[]"))
        assertFalse(repository().fetchState("member-1", "kotlin"))
        server.takeRequest()

        try {
            repository().toggle(" # ")
            fail("A blank tag must not reach the RPC")
        } catch (expected: IllegalArgumentException) {
            assertEquals("Tag slug is required", expected.message)
        }
        assertEquals(1, server.requestCount)
    }

    private fun repository(): TagFollowRepository {
        val baseUrl = server.url("/").toString().trimEnd('/')
        val config = BsdcBackendConfig(
            supabaseUrl = baseUrl,
            supabasePublishableKey = "sb_publishable_test_key",
            siteUrl = "",
        )
        val client = SupabaseRestClient(
            config,
            BsdcHttpClientFactory.createKtorClient(),
        ) { "member-jwt" }
        return TagFollowRepository(client)
    }
}
