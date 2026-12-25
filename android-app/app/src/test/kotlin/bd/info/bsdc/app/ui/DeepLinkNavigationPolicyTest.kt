package bd.info.bsdc.app.ui

import bd.info.bsdc.app.core.auth.AuthGateState
import bd.info.bsdc.app.core.model.BsdcHosts
import bd.info.bsdc.app.core.model.LinkDestination
import bd.info.bsdc.app.feature.discover.DiscoverSection
import bd.info.bsdc.app.feature.market.MarketSection
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeepLinkNavigationPolicyTest {
    @Test
    fun `NavHost readiness is required even when auth is ready`() {
        assertFalse(
            DeepLinkNavigationPolicy.canConsume(
                authGate = AuthGateState.READY,
                navHostReady = false,
                guestBrowsing = false,
                destination = LinkDestination.NativeRoute("/settings"),
            ),
        )
        assertTrue(
            DeepLinkNavigationPolicy.canConsume(
                authGate = AuthGateState.READY,
                navHostReady = true,
                guestBrowsing = false,
                destination = LinkDestination.NativeRoute("/settings"),
            ),
        )
    }

    @Test
    fun `signed out guests can consume only explicitly public routes`() {
        val publicPost = LinkDestination.NativeRoute("/p/public-post")
        val publicHome = LinkDestination.NativeRoute("/")
        val privateInbox = LinkDestination.NativeRoute("/messages/thread-1")

        assertTrue(DeepLinkNavigationPolicy.allowsGuest(publicPost))
        assertEquals(BsdcRoute.PostDetail("public-post"), resolveNativePath("/p/public-post").stack.single())
        assertTrue(DeepLinkNavigationPolicy.allowsGuest(publicHome))
        assertEquals(MainTab.HOME, resolveNativePath("/").tab)
        assertFalse(DeepLinkNavigationPolicy.allowsGuest(privateInbox))
        assertTrue(DeepLinkNavigationPolicy.canConsume(
            AuthGateState.SIGNED_OUT,
            navHostReady = true,
            guestBrowsing = true,
            destination = publicPost,
        ))
        assertFalse(DeepLinkNavigationPolicy.canConsume(
            AuthGateState.SIGNED_OUT,
            navHostReady = true,
            guestBrowsing = true,
            destination = privateInbox,
        ))
        assertFalse(DeepLinkNavigationPolicy.canConsume(
            AuthGateState.SIGNED_OUT,
            navHostReady = true,
            guestBrowsing = false,
            destination = publicPost,
        ))
    }

    @Test
    fun `comment permalinks retain both the post and the requested comment`() {
        val resolved = resolveNativePath("/p/hello-world/comments/419f6e?source=share")

        assertTrue(resolved.allowGuest)
        assertEquals(
            BsdcRoute.PostDetail("hello-world", "419f6e"),
            resolved.stack.single(),
        )
        assertEquals(
            BsdcRoute.PostDetail("hello-world"),
            resolveNativePath("/p/hello-world").stack.single(),
        )
        assertTrue(resolveNativePath("/p/hello-world/comments").stack.isEmpty())
    }

    @Test
    fun `external and ignored intent destinations never enter guest navigation`() {
        assertFalse(DeepLinkNavigationPolicy.allowsGuest(
            LinkDestination.ExternalBrowser("https://attacker.example/login"),
        ))
        assertFalse(DeepLinkNavigationPolicy.allowsGuest(LinkDestination.Ignored("unsafe URI")))
        assertFalse(DeepLinkNavigationPolicy.canConsume(
            authGate = AuthGateState.READY,
            navHostReady = true,
            guestBrowsing = true,
            destination = LinkDestination.ExternalBrowser("https://attacker.example/login"),
        ))
        assertFalse(DeepLinkNavigationPolicy.canConsume(
            authGate = AuthGateState.READY,
            navHostReady = true,
            guestBrowsing = true,
            destination = LinkDestination.Ignored("unsafe URI"),
        ))
    }

    @Test
    fun `auth verification onboarding and recovery gates are never bypassed`() {
        val publicDestination = LinkDestination.NativeRoute("/p/public-post")
        listOf(
            AuthGateState.INITIALIZING,
            AuthGateState.NEEDS_EMAIL_VERIFICATION,
            AuthGateState.NEEDS_ONBOARDING,
            AuthGateState.PROFILE_LOAD_FAILED,
        ).forEach { gate ->
            assertFalse(
                "$gate must hold the pending destination",
                DeepLinkNavigationPolicy.canConsume(
                    authGate = gate,
                    navHostReady = true,
                    guestBrowsing = true,
                    destination = publicDestination,
                ),
            )
        }
    }

    @Test
    fun `guest mode begins only for a signed out visitor opening a public destination`() {
        val publicNews = LinkDestination.NewsReader("https://news.bsdc.info.bd/article")
        val privateStaff = LinkDestination.AdminWebOnly("/admin/people")
        assertTrue(DeepLinkNavigationPolicy.shouldStartGuestBrowsing(
            AuthGateState.SIGNED_OUT,
            publicNews,
            guestBrowsing = false,
        ))
        assertFalse(DeepLinkNavigationPolicy.shouldStartGuestBrowsing(
            AuthGateState.SIGNED_OUT,
            privateStaff,
            guestBrowsing = false,
        ))
        assertFalse(DeepLinkNavigationPolicy.shouldStartGuestBrowsing(
            AuthGateState.NEEDS_ONBOARDING,
            publicNews,
            guestBrowsing = false,
        ))
        assertFalse(DeepLinkNavigationPolicy.shouldStartGuestBrowsing(
            AuthGateState.SIGNED_OUT,
            publicNews,
            guestBrowsing = true,
        ))
        assertTrue(DeepLinkNavigationPolicy.shouldPromptForSignIn(
            AuthGateState.SIGNED_OUT,
            privateStaff,
            guestBrowsing = true,
        ))
        assertFalse(DeepLinkNavigationPolicy.shouldPromptForSignIn(
            AuthGateState.SIGNED_OUT,
            publicNews,
            guestBrowsing = true,
        ))
    }

    @Test
    fun `dismissing a protected-link prompt does not consume or repeatedly reopen it`() {
        val privateInbox = LinkDestination.NativeRoute("/messages/thread-1")
        assertTrue(DeepLinkNavigationPolicy.shouldPromptForSignIn(
            authGate = AuthGateState.SIGNED_OUT,
            destination = privateInbox,
            guestBrowsing = true,
        ))
        assertFalse(DeepLinkNavigationPolicy.shouldPromptForSignIn(
            authGate = AuthGateState.SIGNED_OUT,
            destination = privateInbox,
            guestBrowsing = true,
            wasDismissedForCurrentLink = true,
        ))
        assertFalse(DeepLinkNavigationPolicy.canConsume(
            authGate = AuthGateState.SIGNED_OUT,
            navHostReady = true,
            guestBrowsing = true,
            destination = privateInbox,
        ))
    }

    @Test
    fun `market browsing is public but account commerce areas require auth`() {
        assertTrue(resolveNativePath("/marketplace").allowGuest)
        assertFalse(resolveNativePath("/cart").allowGuest)
        assertFalse(resolveNativePath("/marketplace/cart").allowGuest)
        assertFalse(resolveNativePath("/orders").allowGuest)
        assertFalse(resolveNativePath("/marketplace/orders").allowGuest)
        assertFalse(resolveNativePath("/vendor").allowGuest)
        assertFalse(resolveNativePath("/vendor/products").allowGuest)
        assertFalse(resolveNativePath("/marketplace/apply").allowGuest)
        assertFalse(resolveNativePath("/checkout").allowGuest)
        assertFalse(resolveNativePath("/marketplace/checkout").allowGuest)
        assertTrue(resolveNativePath("/marketplace/shop/public-store").allowGuest)
        assertEquals(
            BsdcRoute.MarketShop("public-store"),
            resolveNativePath("/marketplace/shop/public-store").stack.single(),
        )
        assertTrue(resolveNativePath("/marketplace/vendor/public-vendor").allowGuest)
        assertTrue(resolveNativePath("/marketplace/product/public-product").allowGuest)
        val legacyShopAlias = resolveNativePath("/shop/public-store")
        assertTrue(legacyShopAlias.allowGuest)
        assertEquals(BsdcRoute.Marketplace(MarketSection.SHOP.name), legacyShopAlias.stack.single())
    }

    @Test
    fun `public opportunity detail is guest safe but write and review actions are protected`() {
        assertTrue(resolveNativePath("/jobs/senior-engineer").allowGuest)
        val applications = resolveNativePath("/jobs/senior-engineer/applications")
        assertFalse(applications.allowGuest)
        assertEquals(
            listOf(BsdcRoute.JobDetail("senior-engineer"), BsdcRoute.JobApplications("senior-engineer")),
            applications.stack,
        )
        assertTrue(resolveNativePath("/freelance/logo-design").allowGuest)
        val proposals = resolveNativePath("/freelance/logo-design/proposals")
        assertFalse(proposals.allowGuest)
        assertEquals(
            listOf(BsdcRoute.GigDetail("logo-design"), BsdcRoute.GigProposals("logo-design")),
            proposals.stack,
        )
        assertTrue(resolveNativePath("/projects/community-app").allowGuest)
        val editProject = resolveNativePath("/projects/community-app/edit")
        assertFalse(editProject.allowGuest)
        assertEquals(BsdcRoute.ProjectEdit("community-app"), editProject.stack.single())
        val createProject = resolveNativePath("/projects/new")
        assertFalse(createProject.allowGuest)
        assertEquals(MainTab.CREATE, createProject.tab)
    }

    @Test
    fun `exact verified offer and create query routes retain their intended screens`() {
        val offer = resolveNativePath("/verified")
        assertTrue(offer.allowGuest)
        assertEquals(BsdcRoute.BadgeOffer, offer.stack.single())
        assertEquals(BsdcRoute.BadgeOffer, resolveNativePath("/verified/help").stack.single())
        assertEquals(BsdcRoute.BadgeOffer, resolveNativePath("/verified/analytics").stack.single())

        val create = resolveNativePath("/create?kind=job")
        assertFalse(create.allowGuest)
        assertEquals(MainTab.CREATE, create.tab)
        assertEquals(
            bd.info.bsdc.app.feature.compose.CreateHubMode.JOB,
            bd.info.bsdc.app.feature.compose.CreateHubMode.fromRoute("/create?kind=job"),
        )
    }

    @Test
    fun `system check deep link opens the dedicated guest-safe diagnostics screen`() {
        val resolved = resolveNativePath("/system-check")

        assertTrue(resolved.allowGuest)
        assertEquals(listOf(BsdcRoute.SystemDiagnostics), resolved.stack)
    }

    @Test
    fun `verification report links reach the guest-safe verification hub`() {
        val resolved = resolveNativePath(
            "/verify?report=550e8400-e29b-41d4-a716-446655440000",
        )
        assertTrue(resolved.allowGuest)
        assertEquals(MainTab.VERIFY, resolved.tab)
        assertTrue(DeepLinkNavigationPolicy.allowsGuest(
            LinkDestination.NativeRoute("/verify?report=550e8400-e29b-41d4-a716-446655440000"),
        ))
    }

    @Test
    fun `unknown nested paths fall back to public home instead of Explore search`() {
        val unknown = resolveNativePath("/not-a-native-route/extra?source=share")
        assertTrue(unknown.allowGuest)
        assertEquals(MainTab.HOME, unknown.tab)
        assertNull(unknown.discoverSection)
        assertTrue(unknown.stack.isEmpty())
    }

    @Test
    fun `unknown nested opportunity and channel paths fall back instead of opening partial details`() {
        listOf(
            "/events/summer-meetup/unknown",
            "/jobs/senior-engineer/unknown",
            "/freelance/logo-design/unknown",
            "/projects/community-app/unknown",
            "/g/bsdcland/c/ship-it/unknown",
            "/g/bsdcland%2fadmin/c/ship-it",
            "/events/bad%2fslug",
        ).forEach { path ->
            val fallback = resolveNativePath(path)
            assertEquals("$path should fall back to Home", MainTab.HOME, fallback.tab)
            assertTrue("$path should not open a partial detail", fallback.stack.isEmpty())
        }

        val course = resolveNativePath("/learn/kotlin")
        assertTrue(course.allowGuest)
        assertEquals(MainTab.EXPLORE, course.tab)
        assertEquals(DiscoverSection.COURSES, course.discoverSection)
    }

    @Test
    fun `unknown paths that resemble known route prefixes do not shadow real routes`() {
        listOf(
            "/notifications/unknown",
            "/settings/account/security",
            "/settings/bad%2fadmin",
            "/system-check/unknown",
            "/access-restricted/unknown",
            "/bookmarks/unknown",
            "/trash/unknown",
            "/gallery/unknown",
            "/playground/unknown",
            "/saved/unknown",
            "/ads/unknown",
            "/messages/thread-42/other",
            "/verified/unknown",
            "/marketplace/unknown",
            "/marketplace/orders-archive",
            "/marketplace/shop/store/unknown",
            "/marketplace/vendor/vendor/unknown",
            "/marketplace/product/product/unknown",
            "/marketplace/checkout/order/unknown",
            "/marketplace/cart/unknown",
            "/marketplace/orders/unknown",
            "/cart/unknown",
            "/orders/unknown",
            "/vendor/products/unknown",
            "/shop/public-store/unknown",
            "/jobs/my-applications/unknown",
            "/search/unknown",
            "/news/unknown",
            "/notices/unknown",
            "/compose/post-1/other",
            "/create/unknown",
            "/moderation/unknown",
            "/u/moderation/2026-12-15",
            "/u/moderation/2026-12-15/report-42/extra",
        ).forEach { path ->
            val fallback = resolveNativePath(path)
            assertTrue("$path should have guest-safe fallback", fallback.allowGuest)
            assertEquals("$path should fall back to Home", MainTab.HOME, fallback.tab)
            assertTrue("$path should not open another screen", fallback.stack.isEmpty())
        }
    }

    @Test
    fun `unclaimed single segment paths retain the web bare handle fallback`() {
        listOf("a-member", "notifications-old", "admin-old").forEach { handle ->
            val resolved = resolveNativePath("/$handle?source=share")
            assertTrue(resolved.allowGuest)
            assertEquals(BsdcRoute.MemberProfile("@$handle"), resolved.stack.single())
        }
    }

    @Test
    fun `member permalinks preserve at handles bare handles and reject nested segments`() {
        val profile = resolveNativePath("/@sylhetDev")
        assertTrue(profile.allowGuest)
        assertEquals(BsdcRoute.MemberProfile("@sylhetDev"), profile.stack.single())
        assertEquals(BsdcRoute.PostDetail("c++"), resolveNativePath("/p/c++").stack.single())
        assertEquals(MainTab.HOME, resolveNativePath("/@sylhetDev/settings").tab)

        val bareProfile = resolveNativePath("/sylhetDev")
        assertTrue(bareProfile.allowGuest)
        assertEquals(BsdcRoute.MemberProfile("@sylhetDev"), bareProfile.stack.single())
        val encodedBanglaHandle = resolveNativePath(
            "/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE-%E0%A6%AA%E0%A7%8B%E0%A6%B8%E0%A7%8D%E0%A6%9F",
        )
        assertEquals(BsdcRoute.MemberProfile("@বাংলা-পোস্ট"), encodedBanglaHandle.stack.single())
        assertEquals(
            BsdcRoute.MemberProfile("@sylhetDev"),
            resolveNativePath("/%40sylhetDev").stack.single(),
        )

        val uidProfile = resolveNativePath("/u/10000000-0000-4000-8000-000000000001")
        assertTrue(uidProfile.allowGuest)
        val atUidProfile = resolveNativePath("/@10000000-0000-4000-8000-000000000001")
        assertEquals(
            BsdcRoute.MemberProfile("@10000000-0000-4000-8000-000000000001"),
            atUidProfile.stack.single(),
        )
        assertEquals(
            BsdcRoute.MemberProfile("10000000-0000-4000-8000-000000000001"),
            uidProfile.stack.single(),
        )
        assertTrue(resolveNativePath("/u/user-123/nested").stack.isEmpty())
        assertTrue(resolveNativePath("/@handle%2fadmin").stack.isEmpty())
        assertEquals(MainTab.HOME, resolveNativePath("/handle%2fadmin").tab)
    }

    @Test
    fun `automatic achievement paths are public and never become profile handles`() {
        assertEquals(BsdcRoute.Badges, resolveNativePath("/badges").stack.single())
        assertEquals(BsdcRoute.Leaderboard, resolveNativePath("/leaderboard?from=share").stack.single())
        assertEquals(BsdcRoute.Digest, resolveNativePath("/digest/").stack.single())
        assertEquals(
            BsdcRoute.BadgeDetail("first-post"),
            resolveNativePath("/badge/first-post").stack.single(),
        )
        listOf("/badges", "/leaderboard", "/digest", "/badge/first-post").forEach { path ->
            assertTrue("$path should be guest safe", resolveNativePath(path).allowGuest)
        }
        listOf(
            "/badges/unknown",
            "/leaderboard/unknown",
            "/digest/unknown",
            "/badge/bad%2fslug",
            "/badge/first-post/extra",
        ).forEach { path ->
            val fallback = resolveNativePath(path)
            assertEquals("$path should fall back to Home", MainTab.HOME, fallback.tab)
            assertTrue("$path should not open a partial screen", fallback.stack.isEmpty())
        }
    }

    @Test
    fun `known public directory search and content links retain their intended destinations`() {
        val groups = resolveNativePath("/groups")
        assertTrue(groups.allowGuest)
        assertEquals(MainTab.EXPLORE, groups.tab)
        assertEquals(DiscoverSection.GROUPS, groups.discoverSection)
        assertEquals(
            listOf(BsdcRoute.GroupDetail("bsdcland"), BsdcRoute.ChannelFeed("bsdcland", "ship-it")),
            resolveNativePath("/g/bsdcland/c/ship-it").stack,
        )

        val search = resolveNativePath("/search")
        assertTrue(search.allowGuest)
        assertEquals(MainTab.EXPLORE, search.tab)
        assertEquals(DiscoverSection.SEARCH, search.discoverSection)

        val notices = resolveNativePath("/notices")
        assertTrue(notices.allowGuest)
        assertEquals(MainTab.VERIFY, notices.tab)

        val news = resolveNativePath("/news")
        assertTrue(news.allowGuest)
        assertEquals(BsdcRoute.NewsReader(BsdcHosts.NEWS_ORIGIN), news.stack.single())

        val privacy = resolveNativePath("/privacy?source=footer")
        assertTrue(privacy.allowGuest)
        assertEquals(BsdcRoute.LegalPage("privacy"), privacy.stack.single())
    }

    @Test
    fun `conversation paths retain one safe conversation id`() {
        assertEquals("thread-42", resolveNativePath("/messages/thread-42").messengerConversationId)
        assertEquals("thread-42", resolveNativePath("/messages/thread-42?source=push").messengerConversationId)
        assertNull(resolveNativePath("/messages").messengerConversationId)
        assertNull(resolveNativePath("/messages/thread-42/other").messengerConversationId)
        assertNull(resolveNativePath("/messages/../admin").messengerConversationId)
        assertNull(resolveNativePath("/messages/.").messengerConversationId)
        assertNull(resolveNativePath("/messages/.. ").messengerConversationId)
        assertNull(resolveNativePath("/messages/bad%20id").messengerConversationId)
        assertNull(resolveNativePath("/messages/thread%2Fadmin").messengerConversationId)
        assertNull(resolveNativePath("/messages/thread%252Fadmin").messengerConversationId)
        assertNull(resolveNativePath("/messages/thread%").messengerConversationId)
        assertNull(resolveNativePath("/messages/%C2%A0thread").messengerConversationId)
        assertNull(resolveNativePath("/messages/${0x00a0.toChar()}thread").messengerConversationId)
    }

    @Test
    fun `Mini AI and streak reminder destinations open native routes`() {
        assertEquals(BsdcRoute.MiniAi, resolveNativePath("/mini-ai").stack.single())
        assertEquals(BsdcRoute.Streak, resolveNativePath("/streak?source=reminder").stack.single())
        assertFalse(DeepLinkNavigationPolicy.allowsGuest(LinkDestination.NativeRoute("/streak")))
    }

    @Test
    fun `admin aliases use the staff route while user moderation remains separate`() {
        assertEquals(BsdcRoute.StaffConsole("overview"), resolveAdminRoute("/admin"))
        assertEquals(BsdcRoute.StaffConsole("people"), resolveAdminRoute("/admin/people?tab=all"))
        assertEquals(BsdcRoute.StaffConsole("overview"), resolveNativePath("/admin/%2fsettings").stack.single())
        assertEquals(BsdcRoute.StaffConsole("moderation"), resolveNativePath("/admin/moderation").stack.single())

        val canonicalStaffModeration = resolveNativePath("/moderation")
        assertFalse(canonicalStaffModeration.allowGuest)
        assertFalse(DeepLinkNavigationPolicy.allowsGuest(LinkDestination.NativeRoute("/moderation")))
        assertEquals(BsdcRoute.StaffConsole("moderation"), canonicalStaffModeration.stack.single())
        assertEquals(BsdcRoute.UserModeration(), resolveNativePath("/u/moderation").stack.single())
        assertEquals(
            BsdcRoute.UserModeration("2026-12-15", "report-42"),
            resolveNativePath("/u/moderation/2026-12-15/report-42").stack.single(),
        )
    }
}
