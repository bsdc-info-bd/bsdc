package bd.info.bsdc.app.core.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LinkDestinationCodecTest {
    @Test
    fun `every destination kind survives saved state encoding`() {
        listOf(
            LinkDestination.NativeRoute("/p/a-post"),
            LinkDestination.NewsReader("https://news.bsdc.info.bd/article"),
            LinkDestination.AdminWebOnly("/admin/people"),
            LinkDestination.ExternalBrowser("https://example.org/docs"),
            LinkDestination.Ignored("unsafe scheme"),
        ).forEach { destination ->
            val encoded = LinkDestinationCodec.encode(destination)
            assertEquals(destination, LinkDestinationCodec.decode(encoded.kind, encoded.value))
        }
    }

    @Test
    fun `unknown or incomplete saved state is discarded`() {
        assertNull(LinkDestinationCodec.decode("unknown", "/p/a-post"))
        assertNull(LinkDestinationCodec.decode("native", null))
    }
}
