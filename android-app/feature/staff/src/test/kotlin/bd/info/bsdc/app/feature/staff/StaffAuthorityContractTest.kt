package bd.info.bsdc.app.feature.staff

import bd.info.bsdc.app.core.model.BsdcBackendConfig
import bd.info.bsdc.app.core.network.BsdcHttpClientFactory
import bd.info.bsdc.app.core.network.BsdcPlatformApi
import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StaffAuthorityContractTest {
    @Test
    fun `permissions use the authenticated my_permissions RPC`() = runTest {
        val server = MockWebServer()
        server.start()
        val http = BsdcHttpClientFactory.createKtorClient()
        try {
            server.enqueue(
                MockResponse().setResponseCode(200).setBody("""["audit.read","people.read"]"""),
            )
            val baseUrl = server.url("/").toString().trimEnd('/')
            val config = BsdcBackendConfig(baseUrl, "anon-key", siteUrl = baseUrl)
            val supabase = SupabaseRestClient(config, http) { "staff-jwt" }
            val platformApi = BsdcPlatformApi(config, http, supabase)
            val repository = StaffRepository(supabase, platformApi)

            assertEquals(setOf("audit.read", "people.read"), repository.fetchMyPermissions().getOrThrow())

            val request = server.takeRequest()
            assertEquals("POST", request.method)
            assertEquals("/rest/v1/rpc/my_permissions", request.path)
            assertEquals("Bearer staff-jwt", request.getHeader("Authorization"))
        } finally {
            http.close()
            server.shutdown()
        }
    }

    @Test
    fun `missing auth fails closed before sending the permissions request`() = runTest {
        val server = MockWebServer()
        server.start()
        val http = BsdcHttpClientFactory.createKtorClient()
        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            val config = BsdcBackendConfig(baseUrl, "anon-key", siteUrl = baseUrl)
            val supabase = SupabaseRestClient(config, http) { null }
            val repository = StaffRepository(supabase, BsdcPlatformApi(config, http, supabase))

            assertTrue(repository.fetchMyPermissions().isFailure)
            assertEquals(0, server.requestCount)
        } finally {
            http.close()
            server.shutdown()
        }
    }
}
