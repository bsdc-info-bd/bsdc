package bd.info.bsdc.app.core.designsystem

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.util.concurrent.atomic.AtomicLong

/** Exact Kotlin mirror of Web `SmartAlertSeverity`. */
enum class BsdcAlertSeverity(val priority: Int) {
    ORDER_ALARM(100),
    CRITICAL(90),
    SECURITY(80),
    WARNING(60),
    REALTIME(50),
    SUCCESS(30),
    INFO(20),
}

/** Exact Kotlin mirror of Web `SmartAlertDomain`. */
enum class BsdcAlertDomain {
    SECURITY,
    COMMUNITY,
    OPPORTUNITIES,
    COMMERCE,
    ADS,
    SYSTEM,
}

data class BsdcAlertAction(
    val labelEn: String,
    val labelBn: String = labelEn,
    val route: String? = null,
    val onInvoke: (() -> Unit)? = null,
)

data class BsdcSmartAlertItem(
    val id: String,
    val dedupeKey: String,
    val domain: BsdcAlertDomain,
    val severity: BsdcAlertSeverity,
    val titleEn: String,
    val titleBn: String = titleEn,
    val bodyEn: String,
    val bodyBn: String = bodyEn,
    val durationMs: Long = 5_500L,
    val createdAtMs: Long = System.currentTimeMillis(),
    val persistent: Boolean = false,
    val primaryAction: BsdcAlertAction? = null,
    val secondaryAction: BsdcAlertAction? = null,
)

/** Real database/session signals evaluated deterministically (zero fabricated data). */
data class BsdcSmartAlertSignals(
    val pendingVendorOrders: Int = 0,
    val lowStockProducts: Int = 0,
    val expiringAdCampaigns: Int = 0,
    val unseenSecurityEvents: Int = 0,
    val emailVerified: Boolean = true,
    val offline: Boolean = false,
)

/**
 * Cooldown-deduplicated Smart Alerts queue & deterministic evaluator
 * (100% parity with Web `main-site/src/lib/alerts/smart-alerts.ts`).
 */
object BsdcSmartAlertsEngine {
    private const val MAX_QUEUE_SIZE = 5
    private const val DEFAULT_SNOOZE_MS = 15 * 60 * 1_000L
    private const val DEFAULT_COOLDOWN_MS = 10 * 60 * 1_000L

    private val seq = AtomicLong(0L)
    private val cooldowns = mutableMapOf<String, Long>()
    private val snoozedUntil = mutableMapOf<String, Long>()

    private val _queue = MutableStateFlow<List<BsdcSmartAlertItem>>(emptyList())
    val queue: StateFlow<List<BsdcSmartAlertItem>> = _queue.asStateFlow()

    @Synchronized
    fun enqueue(
        dedupeKey: String,
        domain: BsdcAlertDomain,
        severity: BsdcAlertSeverity,
        titleEn: String,
        bodyEn: String,
        titleBn: String = titleEn,
        bodyBn: String = bodyEn,
        durationMs: Long? = null,
        cooldownMs: Long = 0L,
        persistent: Boolean = false,
        primaryAction: BsdcAlertAction? = null,
        secondaryAction: BsdcAlertAction? = null,
        nowMs: Long = System.currentTimeMillis(),
    ): Boolean {
        val snoozed = snoozedUntil[dedupeKey] ?: 0L
        if (snoozed > nowMs && severity != BsdcAlertSeverity.ORDER_ALARM) return false

        val lastShown = cooldowns[dedupeKey] ?: 0L
        if (cooldownMs > 0L && nowMs - lastShown < cooldownMs) return false

        if (_queue.value.any { it.dedupeKey == dedupeKey }) return false

        val resolvedDuration = durationMs ?: when {
            persistent || severity == BsdcAlertSeverity.ORDER_ALARM -> 0L
            severity == BsdcAlertSeverity.CRITICAL || severity == BsdcAlertSeverity.SECURITY -> 8_500L
            else -> 5_500L
        }

        val item = BsdcSmartAlertItem(
            id = "alert-${seq.incrementAndGet()}-$nowMs",
            dedupeKey = dedupeKey,
            domain = domain,
            severity = severity,
            titleEn = titleEn,
            titleBn = titleBn,
            bodyEn = bodyEn,
            bodyBn = bodyBn,
            durationMs = resolvedDuration,
            createdAtMs = nowMs,
            persistent = persistent,
            primaryAction = primaryAction,
            secondaryAction = secondaryAction,
        )

        cooldowns[dedupeKey] = nowMs
        _queue.update { current ->
            (current + item)
                .sortedWith(
                    compareByDescending<BsdcSmartAlertItem> { it.severity.priority }
                        .thenByDescending { it.createdAtMs },
                )
                .take(MAX_QUEUE_SIZE)
        }
        return true
    }

    fun dismiss(id: String) {
        _queue.update { list -> list.filterNot { it.id == id } }
    }

    @Synchronized
    fun snooze(id: String, durationMs: Long = DEFAULT_SNOOZE_MS, nowMs: Long = System.currentTimeMillis()) {
        val target = _queue.value.firstOrNull { it.id == id } ?: return
        snoozedUntil[target.dedupeKey] = nowMs + durationMs
        _queue.update { list -> list.filterNot { it.id == id } }
    }

    fun evaluateAndEnqueue(signals: BsdcSmartAlertSignals, nowMs: Long = System.currentTimeMillis()) {
        if (signals.offline) {
            enqueue(
                dedupeKey = "sys:offline",
                domain = BsdcAlertDomain.SYSTEM,
                severity = BsdcAlertSeverity.WARNING,
                titleEn = "Connection paused",
                titleBn = "ইন্টারনেট সংযোগ বিচ্ছিন্ন",
                bodyEn = "Realtime updates will resume automatically when your connection returns.",
                bodyBn = "সংযোগ ফিরে এলে রিয়েল-টাইম আপডেট স্বয়ংক্রিয়ভাবে চালু হবে।",
                cooldownMs = 60_000L,
                nowMs = nowMs,
            )
        }
        if (signals.pendingVendorOrders > 0) {
            val n = signals.pendingVendorOrders
            enqueue(
                dedupeKey = "mk:pending-orders:$n",
                domain = BsdcAlertDomain.COMMERCE,
                severity = BsdcAlertSeverity.ORDER_ALARM,
                titleEn = if (n == 1) "New order awaiting confirmation" else "$n orders awaiting confirmation",
                titleBn = if (n == 1) "নতুন অর্ডার নিশ্চিতকরণের অপেক্ষায়" else "${n}টি অর্ডার নিশ্চিতকরণের অপেক্ষায়",
                bodyEn = "Open Vendor Console to review, accept, or dispatch immediately.",
                bodyBn = "দ্রুত পর্যালোচনা ও নিশ্চিত করতে ভেন্ডর কনসোল খুলুন।",
                persistent = true,
                cooldownMs = 5 * 60 * 1_000L,
                primaryAction = BsdcAlertAction("Open Console", "কনসোল খুলুন", route = "/vendor/console"),
                nowMs = nowMs,
            )
        }
        if (signals.unseenSecurityEvents > 0) {
            val n = signals.unseenSecurityEvents
            enqueue(
                dedupeKey = "sec:events:$n",
                domain = BsdcAlertDomain.SECURITY,
                severity = BsdcAlertSeverity.SECURITY,
                titleEn = "Account security notice",
                titleBn = "অ্যাকাউন্ট নিরাপত্তা বার্তা",
                bodyEn = "$n recent security or moderation update(s) require your review.",
                bodyBn = "${n}টি সাম্প্রতিক নিরাপত্তা বা মডারেশন আপডেট দেখুন।",
                cooldownMs = DEFAULT_COOLDOWN_MS,
                primaryAction = BsdcAlertAction("Review", "পর্যালোচনা", route = "/settings"),
                nowMs = nowMs,
            )
        }
        if (!signals.emailVerified) {
            enqueue(
                dedupeKey = "sec:verify-email",
                domain = BsdcAlertDomain.SECURITY,
                severity = BsdcAlertSeverity.WARNING,
                titleEn = "Verify your email address",
                titleBn = "আপনার ইমেইল যাচাই করুন",
                bodyEn = "Confirm your email to protect recovery and unlock full member privileges.",
                bodyBn = "অ্যাকাউন্ট সুরক্ষা ও পূর্ণ সুবিধার জন্য ইমেইল যাচাই করুন।",
                cooldownMs = 60 * 60 * 1_000L,
                primaryAction = BsdcAlertAction("Verify", "যাচাই করুন", route = "/settings"),
                nowMs = nowMs,
            )
        }
        if (signals.lowStockProducts > 0) {
            val n = signals.lowStockProducts
            enqueue(
                dedupeKey = "mk:low-stock:$n",
                domain = BsdcAlertDomain.COMMERCE,
                severity = BsdcAlertSeverity.WARNING,
                titleEn = "$n item(s) running low on stock",
                titleBn = "${n}টি পণ্যের স্টক কম",
                bodyEn = "Restock soon so buyers do not hit unavailable inventory.",
                bodyBn = "ক্রেতাদের সুবিধার্থে দ্রুত স্টক হালনাগাদ করুন।",
                cooldownMs = 30 * 60 * 1_000L,
                primaryAction = BsdcAlertAction("Inventory", "স্টক দেখুন", route = "/vendor/console"),
                nowMs = nowMs,
            )
        }
        if (signals.expiringAdCampaigns > 0) {
            val n = signals.expiringAdCampaigns
            enqueue(
                dedupeKey = "ads:expiring:$n",
                domain = BsdcAlertDomain.ADS,
                severity = BsdcAlertSeverity.INFO,
                titleEn = "$n ad campaign(s) ending soon",
                titleBn = "${n}টি বিজ্ঞাপন শীঘ্রই শেষ হচ্ছে",
                bodyEn = "Extend dates or renew to keep your reach steady.",
                bodyBn = "প্রচার চালু রাখতে সময় বাড়ান বা নবায়ন করুন।",
                cooldownMs = 60 * 60 * 1_000L,
                primaryAction = BsdcAlertAction("Open Ads", "বিজ্ঞাপন দেখুন", route = "/ads"),
                nowMs = nowMs,
            )
        }
    }

    fun isOrderAlarmUrl(url: String?, kind: String? = null): Boolean {
        if (!url.isNullOrBlank() && Regex("[?&]alarm=new(&|#|$)").containsMatchIn(url)) return true
        return kind?.lowercase() in setOf("order_alarm", "mk_vendor_order", "vendor_order_new")
    }
}
