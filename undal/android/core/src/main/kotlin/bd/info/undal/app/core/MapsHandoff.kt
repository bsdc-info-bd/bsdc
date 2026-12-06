package bd.info.undal.app.core

/**
 * Handing navigation to a maps app — and why it is a pure function in `:core`.
 *
 * The rider taps "Navigate", and the phone opens whichever maps app they already use. The
 * platform does not ship its own turn-by-turn: Bangladesh's riders navigate with Google
 * Maps or with a local app, they already trust it, and an in-app navigator would be worse
 * at every part of the job except tracking.
 *
 * The interesting part is not the tap, it is *which* app and *what happens when there is
 * none*. Three outcomes, all of which have to be honest:
 *
 *   - the rider has a maps app → an `geo:` URI, which Android resolves to it;
 *   - the rider has only a browser → a web URL, which is a worse drive but not nothing;
 *   - the rider has neither → copy the coordinates and the shop's name to the clipboard,
 *     because a rider can always type a number into somebody else's phone.
 *
 * Everything here is string building, so it is testable without an emulator, and the
 * Android side is one `startActivity` that cannot be wrong in an interesting way.
 */
object MapsHandoff {

    /** A destination, as the platform stores it. */
    data class Destination(
        val lat: Double,
        val lng: Double,
        /** Shown in the maps app's search box when the URI cannot carry a point directly. */
        val label: String,
    ) {
        /**
         * Coordinates outside Bangladesh's envelope are a data defect, not a destination.
         *
         * The envelope is deliberately loose — 20.5–26.7 N, 88.0–92.7 E covers the country
         * with margin, so a legitimate Sundarbans or Sylhet pin passes while a zero, a
         * swapped lat/lng pair and a null-island default all fail. A rider sent to
         * `0.000000,0.000000` is a rider sent to the Gulf of Guinea.
         */
        val isPlausible: Boolean
            get() = lat in 20.5..26.7 && lng in 88.0..92.7 && !(lat == 0.0 && lng == 0.0)

        /** `23.810300,90.412500` — six places is ~11 cm, and the platform never stores more. */
        fun coordinates(): String = "%.6f,%.6f".format(lat, lng)
    }

    /** What the UI should do. Not a string to parse: a decision. */
    sealed interface Plan {
        /** Launch this `geo:` intent. */
        data class Native(val uri: String) : Plan

        /** Open this in a browser. */
        data class Web(val url: String) : Plan

        /** Neither app answered. Put [text] on the clipboard and say so. */
        data class Clipboard(val text: String) : Plan

        /** The destination is not a place in Bangladesh. Show [reason], navigate nowhere. */
        data class Refused(val reason: String) : Plan
    }

    /**
     * The `geo:` URI.
     *
     * `q` rather than `d` for the label: `d` is "directions to", and the rider's maps app
     * needs a *destination*, not a route from wherever the phone last thought it was — the
     * phone's location is often stale, and a route from the wrong origin is worse than a pin.
     */
    fun geoUri(destination: Destination): String {
        require(destination.isPlausible) { "implausible destination ${destination.coordinates()}" }
        val label = encode(destination.label)
        return "geo:${destination.coordinates()}?q=${destination.coordinates()}($label)"
    }

    /** The web fallback. Google Maps, because it is what a Bangladeshi browser opens. */
    fun webUrl(destination: Destination): String =
        "https://www.google.com/maps/dir/?api=1&destination=${destination.coordinates()}"

    /**
     * The clipboard text, which is the only fallback that needs no app at all.
     *
     * It carries the label first: a rider reading it aloud to a shopkeeper needs the name
     * before the numbers, and a rider pasting it into a chat needs both in one line.
     */
    fun clipboardText(destination: Destination): String =
        "${destination.label} — ${destination.coordinates()}"

    /**
     * Decide what to do, given what the device answered.
     *
     * The caller passes the two impersonated probes — "can you open a `geo:` URI" and "can
     * you open a browser" — because `:core` cannot ask Android and because a test must be
     * able to walk all four branches without a device.
     */
    fun plan(
        destination: Destination,
        canOpenGeo: Boolean,
        canOpenWeb: Boolean,
    ): Plan = when {
        !destination.isPlausible -> Plan.Refused(
            "This order has no usable location (${destination.coordinates()}). Call the customer.",
        )
        canOpenGeo -> Plan.Native(geoUri(destination))
        canOpenWeb -> Plan.Web(webUrl(destination))
        else -> Plan.Clipboard(clipboardText(destination))
    }

    /**
     * Percent-encode for a URI query.
     *
     * Not `URLEncoder`: that is form encoding, where a space becomes `+`, and a maps app
     * reads `+` as a literal plus in a label. Only the characters that would break the URI
     * are escaped, and Bangla is left as UTF-8 — every maps app in this market handles it,
     * and percent-encoding a shop's name into hex makes it unreadable in the search box.
     */
    internal fun encode(value: String): String = buildString {
        value.forEach { char ->
            when {
                char.isLetterOrDigit() || char in "-_.~, " || char.code > 0x7F -> append(char)
                else -> append('%').append(char.code.toString(16).uppercase().padStart(2, '0'))
            }
        }
    }
}
