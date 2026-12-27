package bd.info.bsdc.app.ui

import bd.info.bsdc.app.core.auth.AuthGateState
import bd.info.bsdc.app.core.model.LinkDestination
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeepLinkRouterTest {
    @Test
    fun `router preserves native classification and rejects hostile links`() {
        val native = DeepLinkRouter.resolve("https://www.bsdc.info.bd/p/kotlin-compose")
        assertEquals(LinkDestination.NativeRoute("/p/kotlin-compose"), native)
        assertTrue(DeepLinkRouter.allowsGuest(native))

        assertTrue(DeepLinkRouter.resolve("javascript:alert(1)") is LinkDestination.Ignored)
        assertTrue(DeepLinkRouter.resolve("https://user:pass@www.bsdc.info.bd/") is LinkDestination.Ignored)
        assertTrue(DeepLinkRouter.resolve("https://news.bsdc.info.bd:8443/private") is LinkDestination.Ignored)
    }

    @Test
    fun `guest and protected destinations still require the existing readiness policy`() {
        val publicPost = LinkDestination.NativeRoute("/p/hello")
        val settings = LinkDestination.NativeRoute("/settings/account")

        assertFalse(DeepLinkRouter.canConsume(AuthGateState.READY, false, false, publicPost))
        assertFalse(
            DeepLinkRouter.canConsume(AuthGateState.SIGNED_OUT, true, false, publicPost),
        )
        assertTrue(
            DeepLinkRouter.canConsume(AuthGateState.SIGNED_OUT, true, true, publicPost),
        )
        assertFalse(
            DeepLinkRouter.canConsume(AuthGateState.SIGNED_OUT, true, true, settings),
        )
        assertTrue(DeepLinkRouter.canConsume(AuthGateState.READY, true, false, settings))
    }
}
