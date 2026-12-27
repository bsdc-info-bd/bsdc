package bd.info.bsdc.app.core.media

/** Coordinates native billboard claims for one Android page/session. */
class BsdcBillboardSlotPageSession(private val maxClaims: Int = 3) {
    private val claims = mutableMapOf<String, String>()
    private val hidden = mutableSetOf<String>()
    private val listeners = mutableSetOf<() -> Unit>()

    var revision: Int = 0
        private set
    var lifecycleRevision: Int = 0
        private set

    init {
        require(maxClaims > 0) { "maxClaims must be positive" }
    }

    fun subscribe(listener: () -> Unit): () -> Unit {
        listeners += listener
        return { listeners -= listener }
    }

    private fun changed() {
        revision += 1
        listeners.toList().forEach { it() }
    }

    fun touch() = changed()

    fun claimFor(slotId: String): String? = claims[slotId]

    fun hiddenIds(): Set<String> = hidden.toSet()

    fun hide(slotId: String, billboardId: String) {
        hidden += billboardId
        claims.remove(slotId)
        lifecycleRevision += 1
        changed()
    }

    fun exclusionsFor(slotId: String): Set<String> = claims
        .filterKeys { it != slotId }
        .values
        .toSet()

    fun canUse(slotId: String, billboardId: String): Boolean {
        if (billboardId in hidden) return false
        val ownClaim = claims[slotId]
        if (ownClaim == billboardId) return true
        val owner = ownerOf(billboardId)
        if (owner != null && owner != slotId) return false
        return ownClaim != null || claims.size < maxClaims
    }

    fun claim(slotId: String, billboardId: String): Boolean {
        if (claims[slotId] == billboardId) return true
        if (!canUse(slotId, billboardId)) {
            changed()
            return false
        }
        val previous = claims.put(slotId, billboardId)
        if (previous != null && previous != billboardId) lifecycleRevision += 1
        changed()
        return true
    }

    fun release(slotId: String) {
        if (claims.remove(slotId) != null) {
            lifecycleRevision += 1
            changed()
        }
    }

    private fun ownerOf(billboardId: String): String? = claims
        .entries
        .firstOrNull { it.value == billboardId }
        ?.key
}

object BsdcBillboardSlotSessions {
    private val sessions = mutableMapOf<String, BsdcBillboardSlotPageSession>()

    fun key(pageKey: String, viewerToken: String): String =
        "${viewerToken.trim()}::${pageKey.trim().ifEmpty { "default" }}"

    @Synchronized
    fun get(key: String): BsdcBillboardSlotPageSession =
        sessions.getOrPut(key) { BsdcBillboardSlotPageSession() }

    @Synchronized
    fun resetForTests() {
        sessions.clear()
    }
}

/** Select a native unit without taking one already claimed by a sibling slot. */
fun <T> selectBsdcBillboardSlot(
    items: List<T>,
    slotIndex: Int,
    hidden: Set<String>,
    claimedBySiblings: Set<String>,
    currentBillboardId: String?,
    billboardId: (T) -> String,
    canUse: (String) -> Boolean = { true },
): T? {
    val available = items.filter { item ->
        val id = billboardId(item)
        id !in hidden && id !in claimedBySiblings && canUse(id)
    }
    if (currentBillboardId != null) {
        val current = available.firstOrNull { billboardId(it) == currentBillboardId }
        if (current != null) return current
    }
    val preferred = items.getOrNull(slotIndex.coerceAtLeast(0))
    if (preferred != null && available.any { billboardId(it) == billboardId(preferred) }) {
        return preferred
    }
    return available.firstOrNull()
}
