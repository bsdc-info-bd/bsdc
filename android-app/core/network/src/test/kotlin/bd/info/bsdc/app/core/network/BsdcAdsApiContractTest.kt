package bd.info.bsdc.app.core.network

import bd.info.bsdc.app.core.model.AdEventKind
import bd.info.bsdc.app.core.model.AdLayout
import bd.info.bsdc.app.core.model.AdPlacement
import bd.info.bsdc.app.core.model.AdSafetyValidator
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcBackendConfig
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class BsdcAdsApiContractTest {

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
    fun fetchServedAdsSendsAndroidPlatformTargetingAndDecodesCustomFields() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    [
                      {
                        "creative_id": "cr-101",
                        "campaign_id": "cmp-101",
                        "headline": "Kotlin Hiring Drive",
                        "body": "Join Dhaka engineering teams",
                        "image_url": "https://i.ibb.co/demo/full.webp",
                        "thumb_url": "https://i.ibb.co/demo/med.webp",
                        "image_alt": "Kotlin developer card",
                        "cta_label": "Apply now",
                        "target_url": "https://www.bsdc.info.bd/jobs",
                        "placement": "feed",
                        "layout": "banner",
                        "accent_color": "#15803d",
                        "badge_label": "Hiring"
                      }
                    ]
                    """.trimIndent(),
                ),
        )

        val baseUrl = server.url("/").toString().trimEnd('/')
        val client = SupabaseRestClient(
            config = BsdcBackendConfig(baseUrl, "sb_publishable_demo", siteUrl = baseUrl),
            httpClient = BsdcHttpClientFactory.createKtorClient(),
            tokenProvider = { null },
        )

        val result = client.fetchServedAds(
            placement = AdPlacement.FEED,
            limit = 1,
            language = AppLanguage.BN,
            topic = "kotlin",
            city = "Dhaka",
            viewerToken = "android_viewer_token_123456",
        )

        assertTrue(result.isSuccess)
        val ads = result.getOrThrow()
        assertEquals(1, ads.size)
        val ad = ads.first()
        assertEquals("cr-101", ad.creativeId)
        assertEquals("https://i.ibb.co/demo/med.webp", ad.thumbUrl)
        assertEquals("Kotlin developer card", ad.imageAlt)
        assertEquals(AdLayout.BANNER, AdLayout.fromWire(ad.layout))
        assertEquals("#15803d", ad.accentColor)
        assertEquals("Hiring", ad.badgeLabel)

        val request = server.takeRequest()
        assertTrue(request.path.orEmpty().endsWith("/rest/v1/rpc/serve_ads"))
        val body = request.body.readUtf8()
        assertTrue(body.contains("\"p_placement\":\"feed\""))
        assertTrue(body.contains("\"p_platform\":\"android\""))
        assertTrue(body.contains("\"p_language\":\"bn\""))
        assertTrue(body.contains("\"p_topic\":\"kotlin\""))
        assertTrue(body.contains("\"p_city\":\"Dhaka\""))
        assertTrue(body.contains("\"p_viewer_token\":\"android_viewer_token_123456\""))
    }

    @Test
    fun recordAdEventSendsViewerTokenAndParsesBooleanResult() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("true"))

        val baseUrl = server.url("/").toString().trimEnd('/')
        val client = SupabaseRestClient(
            config = BsdcBackendConfig(baseUrl, "sb_publishable_demo", siteUrl = baseUrl),
            httpClient = BsdcHttpClientFactory.createKtorClient(),
            tokenProvider = { null },
        )

        val recorded = client.recordAdEvent(
            creativeId = "cr-101",
            kind = AdEventKind.IMPRESSION,
            viewerToken = "android_viewer_token_123456",
        )

        assertTrue(recorded.isSuccess)
        assertTrue(recorded.getOrThrow())

        val request = server.takeRequest()
        assertTrue(request.path.orEmpty().endsWith("/rest/v1/rpc/record_ad_event"))
        val body = request.body.readUtf8()
        assertTrue(body.contains("\"p_creative_id\":\"cr-101\""))
        assertTrue(body.contains("\"p_kind\":\"impression\""))
        assertTrue(body.contains("\"p_viewer_token\":\"android_viewer_token_123456\""))
    }

    @Test
    fun adSafetyValidatorGuardsUrlsAndHexColors() {
        assertTrue(AdSafetyValidator.isSafeTargetUrl("https://www.bsdc.info.bd/jobs"))
        assertFalse(AdSafetyValidator.isSafeTargetUrl("http://example.com"))
        assertFalse(AdSafetyValidator.isSafeTargetUrl("javascript:alert(1)"))
        assertEquals("#15803d", AdSafetyValidator.sanitizeHexColor("#15803d"))
        assertNull(AdSafetyValidator.sanitizeHexColor("#fff"))
        assertNull(AdSafetyValidator.sanitizeHexColor("green"))
        assertEquals(AdLayout.SPOTLIGHT, AdLayout.fromWire("spotlight"))
        assertEquals(AdLayout.INLINE_ARTICLE, AdLayout.fromWire("inline_article"))
    }

    @Test
    fun fetchServedAdsSendsEnterpriseContextualFallbackAndDecodes0207Metadata() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    [
                      {
                        "creative_id": "11111111-1111-1111-1111-111111111111",
                        "campaign_id": "22222222-2222-2222-2222-222222222222",
                        "headline": "React & Kotlin Summit",
                        "body": "Join Dhaka engineers.",
                        "image_url": "https://i.ibb.co/demo/summit.webp",
                        "cta_label": "Register",
                        "target_url": "https://www.bsdc.info.bd/events",
                        "placement": "feed",
                        "layout": "inline_article",
                        "match_reason": "cross_placement_fill",
                        "why_shown": "Active BSDC sponsor adapted for this page",
                        "quality_score": 88,
                        "effective_ecpm": 3200,
                        "is_fallback": true,
                        "objective": "conversions",
                        "secondary_cta_label": "Schedule",
                        "secondary_cta_url": "https://www.bsdc.info.bd/news",
                        "advertiser_name": "BSDC Events",
                        "verified_advertiser": true,
                        "sponsored_sublabel": "Dhaka · Tech"
                      }
                    ]
                    """.trimIndent(),
                ),
        )

        val baseUrl = server.url("/").toString().trimEnd('/')
        val client = SupabaseRestClient(
            config = BsdcBackendConfig(baseUrl, "sb_publishable_demo", siteUrl = baseUrl),
            httpClient = BsdcHttpClientFactory.createKtorClient(),
            tokenProvider = { null },
        )

        val result = client.fetchServedAds(
            placement = AdPlacement.ARTICLE,
            limit = 4,
            language = AppLanguage.BN,
            topics = listOf("react", "kotlin"),
            excludeCreatives = listOf("33333333-3333-3333-3333-333333333333"),
            allowFallback = true,
            contentLanguage = AppLanguage.EN,
            slotContext = "android_article_inline",
        )

        assertTrue(result.isSuccess)
        val ad = result.getOrThrow().single()
        assertEquals("cross_placement_fill", ad.matchReason)
        assertEquals(88, ad.qualityScore)
        assertEquals(3200, ad.effectiveEcpm)
        assertTrue(ad.isFallback)
        assertTrue(ad.verifiedAdvertiser)
        assertEquals("Schedule", ad.secondaryCtaLabel)

        val body = server.takeRequest().body.readUtf8()
        assertTrue(body.contains("\"p_placement\":\"article\""))
        assertTrue(body.contains("\"p_allow_fallback\":true"))
        assertTrue(body.contains("\"p_content_language\":\"en\""))
        assertTrue(body.contains("\"p_topics\":[\"react\",\"kotlin\"]"))
        assertTrue(body.contains("\"p_slot_context\":\"android_article_inline\""))
    }
}
