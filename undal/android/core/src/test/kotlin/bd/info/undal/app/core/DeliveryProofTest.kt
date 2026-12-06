package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Proof of delivery, as the rider's phone decides it.
 *
 * Every case here is a door somebody stood at: the ৳4,000 order a rider tried to hand
 * over without the PIN, the leave-at-a-gate drop that needed a photo, the cheap tea that
 * needed nothing, the mistyped digit.
 */
class DeliveryProofTest {

    private fun rules(total: Long, address: String = "House 12, Road 5, Dhanmondi", note: String = "") =
        DeliveryProof.localRules(total, address, note)

    @Test
    fun `a cheap handover offers none as its last resort`() {
        val r = rules(total = 15_000)
        assertThat(r.pinRequired).isFalse()
        assertThat(r.photoRequired).isFalse()
        assertThat(r.allowed).containsExactly(
            DeliveryProof.Kind.PHOTO,
            DeliveryProof.Kind.SIGNATURE,
            DeliveryProof.Kind.NONE,
        )
    }

    @Test
    fun `the threshold is two thousand taka, and it is inclusive`() {
        assertThat(DeliveryProof.PIN_THRESHOLD_POISHA).isEqualTo(200_000L)
        assertThat(rules(total = 199_999).pinRequired).isFalse()
        assertThat(rules(total = 200_000).pinRequired).isTrue()
        assertThat(rules(total = 200_001).needsPin).isTrue()
    }

    @Test
    fun `a pin order never offers none, because the trigger would refuse it`() {
        val r = rules(total = 400_000)
        assertThat(r.allowed).doesNotContain(DeliveryProof.Kind.NONE)
        assertThat(r.preferred).isEqualTo(DeliveryProof.Kind.PIN)
        assertThat(r.actionLabel).isEqualTo("Ask for the PIN")
    }

    @Test
    fun `a leave-at instruction in the address demands a photo`() {
        val r = rules(total = 15_000, address = "House 12, Road 5 — leave it at the door")
        assertThat(r.photoRequired).isTrue()
        assertThat(r.allowed.first()).isEqualTo(DeliveryProof.Kind.PHOTO)
        assertThat(r.actionLabel).isEqualTo("Photograph the drop-off")
    }

    @Test
    fun `a leave-at instruction in the note counts too, because that is where people type it`() {
        val r = rules(total = 15_000, address = "House 12, Road 5", note = "Please leave with the guard")
        assertThat(r.photoRequired).isTrue()
    }

    @Test
    fun `an expensive contactless drop needs the pin first and the photo as well`() {
        val r = rules(total = 500_000, address = "Tower B, reception desk")
        assertThat(r.pinRequired).isTrue()
        assertThat(r.photoRequired).isTrue()
        assertThat(r.allowed).containsExactly(
            DeliveryProof.Kind.PIN,
            DeliveryProof.Kind.SIGNATURE,
            DeliveryProof.Kind.PHOTO,
        )
        // The PIN is the gate: the rider cannot reach the photo until the digits match.
        assertThat(r.needsPin).isTrue()
        assertThat(r.actionLabel).isEqualTo("Ask for the PIN")
    }

    @Test
    fun `an ordinary address with no instruction word is not contactless`() {
        // "Dhanmondi" contains "do"? No — but "Road" is close to nothing; the point is that
        // a substring match on a bare "do" would have made every address contactless.
        assertThat(rules(total = 15_000, address = "Dhanmondi").photoRequired).isFalse()
        assertThat(rules(total = 15_000, address = "Gulshan 2, Road 11").photoRequired).isFalse()
    }

    @Test
    fun `a four digit entry is ready, a short one is still being typed, a pasted one is malformed`() {
        assertThat(DeliveryProof.pinEntry("4821")).isEqualTo(DeliveryProof.PinEntry.Ready("4821"))
        assertThat(DeliveryProof.pinEntry("48")).isEqualTo(DeliveryProof.PinEntry.Incomplete("48"))
        assertThat(DeliveryProof.pinEntry("")).isEqualTo(DeliveryProof.PinEntry.Incomplete(""))
        assertThat(DeliveryProof.pinEntry("48213")).isInstanceOf(DeliveryProof.PinEntry.Malformed::class.java)
        assertThat(DeliveryProof.pinEntry("482a")).isInstanceOf(DeliveryProof.PinEntry.Malformed::class.java)
    }

    @Test
    fun `the wrong pin message counts down and then names support`() {
        assertThat(DeliveryProof.afterWrongPin(1)).isEqualTo("That PIN did not match. 4 tries left.")
        assertThat(DeliveryProof.afterWrongPin(4)).isEqualTo("That PIN did not match. 1 try left.")
        assertThat(DeliveryProof.afterWrongPin(5)).contains("Ask support")
        assertThat(DeliveryProof.afterWrongPin(9)).contains("Ask support")
    }

    @Test
    fun `the screen starts on the tap for a cheap handover and on the digits for a pin order`() {
        // `defaultKind` is what the screen offers before the rider taps anything. A cheap
        // handover must not open on "photograph the bag", and a ৳4,000 doorstep must open on
        // the keypad rather than on a signature sheet nobody at the door can sign.
        assertThat(rules(total = 15_000).defaultKind).isEqualTo(DeliveryProof.Kind.NONE)
        assertThat(rules(total = 400_000).defaultKind).isEqualTo(DeliveryProof.Kind.PIN)
        // A leave-at needs a picture, so that is the first thing offered.
        assertThat(
            rules(total = 15_000, address = "Flat 3 — leave it at the door").defaultKind,
        ).isEqualTo(DeliveryProof.Kind.PHOTO)
        // An expensive leave-at needs the digits *and* a picture; the digits come first
        // because the trigger checks them first.
        assertThat(
            rules(total = 500_000, address = "Tower B, reception desk").defaultKind,
        ).isEqualTo(DeliveryProof.Kind.PIN)
        assertThat(rules(total = 15_000).requiresEvidence).isFalse()
        assertThat(rules(total = 400_000).requiresEvidence).isTrue()
    }

    @Test
    fun `a contactless expensive drop needs both the digits and a picture`() {
        // The defect this pins: the first implementation of the screen's `blocked` flag
        // inspected only the *chosen* kind, so a rider who typed four correct digits on a
        // ৳5,000 reception drop saw an enabled swipe, swiped, and met
        // `guard_delivery_proof`'s "needs a photo or a signature" at the door. Both rules are
        // the platform's, and both hold at once.
        val r = rules(total = 500_000, address = "Tower B, reception desk")
        assertThat(r.satisfied(pinOk = false, photoUrl = "https://x/door.jpg", signatureUrl = "")).isFalse()
        assertThat(r.satisfied(pinOk = true, photoUrl = "", signatureUrl = "")).isFalse()
        assertThat(r.satisfied(pinOk = true, photoUrl = "https://x/door.jpg", signatureUrl = "")).isTrue()
        // A signature is the other acceptable picture for a leave-at (0189 accepts either).
        assertThat(r.satisfied(pinOk = true, photoUrl = "", signatureUrl = "https://x/sig.png")).isTrue()

        // An ordinary handover owes nothing, and a PIN order owes only the digits.
        assertThat(rules(total = 15_000).satisfied(false, "", "")).isTrue()
        assertThat(rules(total = 400_000).satisfied(true, "", "")).isTrue()
        assertThat(rules(total = 400_000).satisfied(false, "https://x/p.jpg", "")).isFalse()
    }

    @Test
    fun `evidence is refused before the network when it cannot satisfy the rule`() {
        val pinOrder = rules(total = 300_000)
        val cheap = rules(total = 15_000)

        assertThat(
            DeliveryProof.acceptable(pinOrder, DeliveryProof.Kind.PHOTO, "https://x/p.jpg", "", false),
        ).isFalse()
        // A PIN proof whose check failed is not evidence, even when a PIN is allowed.
        assertThat(
            DeliveryProof.acceptable(pinOrder, DeliveryProof.Kind.PIN, "", "", false),
        ).isFalse()
        assertThat(
            DeliveryProof.acceptable(pinOrder, DeliveryProof.Kind.PIN, "", "", true),
        ).isTrue()
        // A photo with no URL is a checkbox, not a picture.
        assertThat(
            DeliveryProof.acceptable(cheap, DeliveryProof.Kind.PHOTO, "", "", false),
        ).isFalse()
        assertThat(
            DeliveryProof.acceptable(cheap, DeliveryProof.Kind.PHOTO, "https://x/p.jpg", "", false),
        ).isTrue()
        assertThat(DeliveryProof.acceptable(cheap, DeliveryProof.Kind.NONE, "", "", false)).isTrue()
    }
}
