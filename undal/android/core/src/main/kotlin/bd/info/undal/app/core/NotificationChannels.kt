/**
 * GENERATED FILE — do not edit.
 *
 * Written by `undal/scripts/gen-android-channels.mjs` from
 * `packages/shared-edge/src/fcm-channels.ts`. `npm run lint` fails if this file is
 * stale, because a notification posted to a channel the phone never created is
 * dropped by Android with no error on either side of the wire.
 *
 * Every channel here must be created at first launch, before the first sign-in, so
 * that a message arriving during onboarding still lands somewhere visible.
 */
package bd.info.undal.app.core

object NotificationChannels {
    /** The longest a looping channel may sound, with no network involved. */
    const val LOOP_CEILING_MS: Long = 45000L

    const val DISPATCH = "dispatch"
    const val ORDER_UPDATES = "order_updates"
    const val ACCOUNT = "account"
    const val CHECKIN = "checkin"

    val dispatch = Channel(
        id = DISPATCH,
        nameBn = "নতুন অর্ডার",
        nameEn = "New orders",
        descriptionBn = "অর্ডারের প্রস্তাব ও পিকআপের রিমাইন্ডার",
        importance = 5,
        sound = true,
        loop = true,
        loopCeilingMs = 45000L,
        vibrationPatternMs = listOf(0L, 400L, 200L, 400L),
    )

    val order_updates = Channel(
        id = ORDER_UPDATES,
        nameBn = "অর্ডার আপডেট",
        nameEn = "Order updates",
        descriptionBn = "অর্ডার নিশ্চিত",
        importance = 3,
        sound = true,
        loop = false,
        loopCeilingMs = 0L,
        vibrationPatternMs = listOf(0L, 200L),
    )

    val account = Channel(
        id = ACCOUNT,
        nameBn = "অ্যাকাউন্ট ও পেমেন্ট",
        nameEn = "Account & payments",
        descriptionBn = "ইনভয়েস",
        importance = 2,
        sound = false,
        loop = false,
        loopCeilingMs = 0L,
        vibrationPatternMs = emptyList(),
    )

    val checkin = Channel(
        id = CHECKIN,
        nameBn = "দোকান চেক-ইন",
        nameEn = "Store check-in",
        descriptionBn = "দোকান খোলা ও বন্ধের রিমাইন্ডার",
        importance = 4,
        sound = true,
        loop = false,
        loopCeilingMs = 0L,
        vibrationPatternMs = listOf(0L, 300L, 150L, 300L),
    )

    val all: List<Channel> = listOf(dispatch, order_updates, account, checkin)

    /** Type string → channel id. Mirrors `CHANNEL_FOR_TYPE`; the same 13 entries. */
    private val byType: Map<String, String> = mapOf(
        "order_placed" to ORDER_UPDATES,
        "order_confirmed" to ORDER_UPDATES,
        "dispatch_offer" to DISPATCH,
        "rider_assigned" to ORDER_UPDATES,
        "picked_up" to ORDER_UPDATES,
        "on_the_way" to ORDER_UPDATES,
        "delivered" to ORDER_UPDATES,
        "cancelled" to ORDER_UPDATES,
        "cod_lock_required" to DISPATCH,
        "invoice_ready" to ACCOUNT,
        "kyc_decision" to ACCOUNT,
        "dispute_update" to ACCOUNT,
        "checkin_prompt" to CHECKIN,
    )

    /**
     * The channel for a message. An unknown type falls back to `order_updates`
     * rather than throwing: a notification the client does not recognise is still
     * something the user asked to be told about, and dropping it would be worse than
     * putting it in the quiet channel.
     */
    fun forType(type: String): Channel =
        all.firstOrNull { it.id == byType[type] } ?: order_updates
}

/** One Android notification channel, as declared in the platform table. */
data class Channel(
    val id: String,
    val nameBn: String,
    val nameEn: String,
    val descriptionBn: String,
    /** Android importance, 2..5. 5 is a head-up banner. */
    val importance: Int,
    val sound: Boolean,
    val loop: Boolean,
    val loopCeilingMs: Long,
    val vibrationPatternMs: List<Long>,
)
