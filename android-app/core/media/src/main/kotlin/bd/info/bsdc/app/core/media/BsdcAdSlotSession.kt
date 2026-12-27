package bd.info.bsdc.app.core.media

/**
 * Coordinates paid creatives mounted in one Android page/session.
 *
 * Claims are released on hide or disposal, and other slots receive them as
 * RPC exclusions. The three-claim limit is the page-level paid-unit budget.
 */
class BsdcAdSlotPageSession(private val maxClaims: Int = 3) {
    private val claims = mutableMapOf<String, String>()
    private val hidden = mutableSetOf<String>()
    private val listeners = mutableSetOf<() -> Unit>()

    var revision: Int = 0
        private set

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

    fun hide(slotId: String, creativeId: String) {
        hidden += creativeId
        claims.remove(slotId)
        changed()
    }

    fun exclusionsFor(slotId: String): Set<String> = claims
        .filterKeys { it != slotId }
        .values
        .toSet()

    fun canUse(slotId: String, creativeId: String): Boolean {
        if (creativeId in hidden) return false
        val ownClaim = claims[slotId]
        if (ownClaim == creativeId) return true
        val owner = ownerOf(creativeId)
        if (owner != null && owner != slotId) return false
        return ownClaim != null || claims.size < maxClaims
    }

    fun claim(slotId: String, creativeId: String): Boolean {
        if (claims[slotId] == creativeId) return true
        if (!canUse(slotId, creativeId)) {
            changed()
            return false
        }
        claims[slotId] = creativeId
        changed()
        return true
    }

    fun release(slotId: String) {
        if (claims.remove(slotId) != null) changed()
    }

    private fun ownerOf(creativeId: String): String? = claims
        .entries
        .firstOrNull { it.value == creativeId }
        ?.key
}

object BsdcAdSlotSessions {
    private val sessions = mutableMapOf<String, BsdcAdSlotPageSession>()

    fun key(pageKey: String, viewerToken: String): String =
        "${viewerToken.trim()}::${pageKey.trim().ifEmpty { "default" }}"

    @Synchronized
    fun get(key: String): BsdcAdSlotPageSession =
        sessions.getOrPut(key) { BsdcAdSlotPageSession() }

    @Synchronized
    fun resetForTests() {
        sessions.clear()
    }
}

/** Select a creative without taking one already claimed by a sibling slot. */
fun <T> selectBsdcAdSlot(
    items: List<T>,
    slotIndex: Int,
    hidden: Set<String>,
    claimedBySiblings: Set<String>,
    currentCreativeId: String?,
    creativeId: (T) -> String,
    canUse: (String) -> Boolean = { true },
): T? {
    val available = items.filter { item ->
        val id = creativeId(item)
        id !in hidden && id !in claimedBySiblings && canUse(id)
    }
    if (currentCreativeId != null) {
        val current = available.firstOrNull { creativeId(it) == currentCreativeId }
        if (current != null) return current
    }
    val preferred = items.getOrNull(slotIndex.coerceAtLeast(0))
    if (preferred != null && available.any { creativeId(it) == creativeId(preferred) }) {
        return preferred
    }
    return available.firstOrNull()
}
