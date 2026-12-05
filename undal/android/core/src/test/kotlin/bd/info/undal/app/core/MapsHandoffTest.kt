package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The navigate button, in all four of its outcomes.
 *
 * A rider taps "Navigate" fifty times a shift, in traffic, one-handed. The failure that
 * matters is not a crash — it is opening the Gulf of Guinea, or opening nothing at all and
 * saying nothing. Both are covered below.
 */
class MapsHandoffTest {

    private val shop = MapsHandoff.Destination(
        lat = 23.8103,
        lng = 90.4125,
        label = "Bismillah Biryani, Mirpur 10",
    )

    @Test
    fun `a plausible destination is one inside Bangladesh`() {
        assertThat(shop.isPlausible).isTrue()
        // Chittagong, Sylhet, Sundarbans: the envelope has to cover the whole country.
        assertThat(MapsHandoff.Destination(22.3569, 91.7832, "Chattogram").isPlausible).isTrue()
        assertThat(MapsHandoff.Destination(24.8949, 91.8687, "Sylhet").isPlausible).isTrue()
        assertThat(MapsHandoff.Destination(21.9497, 89.1833, "Sundarbans").isPlausible).isTrue()
    }

    @Test
    fun `null island, a swapped pair and a zero are all refused`() {
        assertThat(MapsHandoff.Destination(0.0, 0.0, "nowhere").isPlausible).isFalse()
        // A lat/lng swap: Dhaka's longitude as a latitude puts you in Bihar.
        assertThat(MapsHandoff.Destination(90.4125, 23.8103, "swapped").isPlausible).isFalse()
        assertThat(MapsHandoff.Destination(23.8103, 0.0, "no longitude").isPlausible).isFalse()
    }

    @Test
    fun `an implausible destination is refused, with a sentence that offers the next step`() {
        val plan = MapsHandoff.plan(
            MapsHandoff.Destination(0.0, 0.0, "nowhere"),
            canOpenGeo = true,
            canOpenWeb = true,
        )
        assertThat(plan).isInstanceOf(MapsHandoff.Plan.Refused::class.java)
        assertThat((plan as MapsHandoff.Plan.Refused).reason).contains("Call the customer")
    }

    @Test
    fun `a maps app gets a geo uri with a label, not a directions query`() {
        val plan = MapsHandoff.plan(shop, canOpenGeo = true, canOpenWeb = true)
        val uri = (plan as MapsHandoff.Plan.Native).uri
        assertThat(uri).startsWith("geo:23.810300,90.412500?q=23.810300,90.412500(")
        assertThat(uri).contains("Bismillah Biryani, Mirpur 10")
        // `d` would mean "route from the phone's last known position", which is often stale.
        assertThat(uri).doesNotContain("?d=")
    }

    @Test
    fun `a browser-only phone gets a web url, not a dead tap`() {
        val plan = MapsHandoff.plan(shop, canOpenGeo = false, canOpenWeb = true)
        val url = (plan as MapsHandoff.Plan.Web).url
        assertThat(url).isEqualTo("https://www.google.com/maps/dir/?api=1&destination=23.810300,90.412500")
    }

    @Test
    fun `a phone with neither app gets the text, because a rider can read it aloud`() {
        val plan = MapsHandoff.plan(shop, canOpenGeo = false, canOpenWeb = false)
        val text = (plan as MapsHandoff.Plan.Clipboard).text
        // Name first: a rider showing this to a shopkeeper needs the shop, not the decimals.
        assertThat(text).startsWith("Bismillah Biryani")
        assertThat(text).contains("23.810300,90.412500")
    }

    @Test
    fun `coordinates are six places, because that is what the platform stores`() {
        assertThat(shop.coordinates()).isEqualTo("23.810300,90.412500")
    }

    @Test
    fun `a label with an ampersand is escaped, and Bangla is left readable`() {
        // Percent-encoding a Bangla shop name into hex makes it unreadable in the search box
        // of the app that receives it, and every maps app in this market handles UTF-8.
        assertThat(MapsHandoff.encode("Rahman & Sons")).isEqualTo("Rahman %26 Sons")
        assertThat(MapsHandoff.encode("বিসমিল্লাহ")).isEqualTo("বিসমিল্লাহ")
        assertThat(MapsHandoff.encode("A(B)")).isEqualTo("A%28B%29")
    }

    @Test
    fun `the geo uri cannot be built from an implausible destination`() {
        val bad = MapsHandoff.Destination(0.0, 0.0, "nowhere")
        assertThat(runCatching { MapsHandoff.geoUri(bad) }.isFailure).isTrue()
    }
}
