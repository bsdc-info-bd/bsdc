package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The generated channel table, tested on the phone's side of the wire.
 *
 * The Worker sends a channel id in `data.channelId`; this object is what turns it back into
 * a channel the OS knows. If the two disagree, Android drops the notification silently — no
 * exception on the phone, a 200 from FCM in the Worker, and a rider who never heard the
 * offer. So the properties asserted here are the ones that would have to hold for that bug
 * to be impossible, not a restatement of the generated text.
 */
class NotificationChannelsTest {

    @Test
    fun `every channel has a unique id and a Bangla name`() {
        val ids = NotificationChannels.all.map { it.id }
        assertThat(ids.toSet()).hasSize(ids.size)
        NotificationChannels.all.forEach { channel ->
            assertThat(channel.id).isNotEmpty()
            assertThat(channel.nameBn).isNotEmpty()
            assertThat(channel.nameEn).isNotEmpty()
            assertThat(channel.descriptionBn).isNotEmpty()
        }
    }

    @Test
    fun `the loop flag and the ceiling are one decision`() {
        // A looping channel with no ceiling is the bug this whole file exists to prevent:
        // a phone in a dead zone with no message to stop it.
        NotificationChannels.all.forEach { channel ->
            assertThat(channel.loop).isEqualTo(channel.loopCeilingMs > 0L)
        }
    }

    @Test
    fun `the ceiling is shorter than the offer window it belongs to`() {
        // `ttlSecondsFor('dispatch_offer')` is 60 s; the tone must stop before the button
        // goes dead, or riders learn to press blindly.
        assertThat(NotificationChannels.LOOP_CEILING_MS).isLessThan(60_000L)
        assertThat(NotificationChannels.dispatch.loopCeilingMs)
            .isEqualTo(NotificationChannels.LOOP_CEILING_MS)
    }

    @Test
    fun `an offer lands on the loudest channel`() {
        assertThat(NotificationChannels.forType("dispatch_offer").id)
            .isEqualTo(NotificationChannels.DISPATCH)
        assertThat(NotificationChannels.forType("dispatch_offer").importance).isEqualTo(5)
        assertThat(NotificationChannels.forType("dispatch_offer").loop).isTrue()
    }

    @Test
    fun `an unknown type falls back to the quiet order channel, not the loud one`() {
        val unknown = NotificationChannels.forType("promo_push")
        assertThat(unknown.id).isEqualTo(NotificationChannels.ORDER_UPDATES)
        assertThat(unknown.loop).isFalse()
    }

    @Test
    fun `every notification type the platform sends resolves to the channel it declares`() {
        // The thirteen type strings are duplicated on purpose — Kotlin cannot import the
        // TypeScript — so the duplication is pinned here, type by type. A wrong entry is
        // caught by the generated-file check; a *missing* entry would silently fall back to
        // order_updates, which is why this asserts the exact channel and not just "a channel".
        val expected = mapOf(
            "order_placed" to NotificationChannels.ORDER_UPDATES,
            "order_confirmed" to NotificationChannels.ORDER_UPDATES,
            "dispatch_offer" to NotificationChannels.DISPATCH,
            "rider_assigned" to NotificationChannels.ORDER_UPDATES,
            "picked_up" to NotificationChannels.ORDER_UPDATES,
            "on_the_way" to NotificationChannels.ORDER_UPDATES,
            "delivered" to NotificationChannels.ORDER_UPDATES,
            "cancelled" to NotificationChannels.ORDER_UPDATES,
            "cod_lock_required" to NotificationChannels.DISPATCH,
            "invoice_ready" to NotificationChannels.ACCOUNT,
            "kyc_decision" to NotificationChannels.ACCOUNT,
            "dispute_update" to NotificationChannels.ACCOUNT,
            "checkin_prompt" to NotificationChannels.CHECKIN,
        )
        assertThat(expected).hasSize(13)
        expected.forEach { (type, channelId) ->
            assertThat(NotificationChannels.forType(type).id).isEqualTo(channelId)
        }
    }

    @Test
    fun `account notifications never make sound`() {
        // An invoice must not do what an offer does. If this ever fails, someone has
        // promoted a payment notification into the dispatch channel.
        assertThat(NotificationChannels.forType("invoice_ready").sound).isFalse()
        assertThat(NotificationChannels.forType("kyc_decision").sound).isFalse()
        assertThat(NotificationChannels.forType("dispute_update").sound).isFalse()
    }
}
