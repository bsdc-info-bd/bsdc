package bd.info.bsdc.app.core.media

/**
 * Memory/disk budget policy kept pure so low-RAM behavior can be tested on a JVM.
 * A 3 GB device is treated as constrained even when Android does not report the
 * Android-Go `isLowRamDevice` flag.
 */
object MediaCachePolicy {
    const val CONSTRAINED_TOTAL_MEM_BYTES: Long = 4L * 1024L * 1024L * 1024L
    const val DEFAULT_MEMORY_CACHE_PERCENT: Double = 0.25
    const val CONSTRAINED_MEMORY_CACHE_PERCENT: Double = 0.10
    const val CONSTRAINED_DISK_CACHE_MB: Int = 64

    data class DeviceMemory(
        val totalMemBytes: Long? = null,
        val memoryClassMb: Int = 256,
        val lowRam: Boolean = false,
    )

    fun isConstrained(memory: DeviceMemory): Boolean =
        memory.lowRam ||
            memory.memoryClassMb <= 192 ||
            memory.totalMemBytes != null && memory.totalMemBytes < CONSTRAINED_TOTAL_MEM_BYTES

    fun memoryCachePercent(memory: DeviceMemory): Double = when {
        isConstrained(memory) -> CONSTRAINED_MEMORY_CACHE_PERCENT
        memory.memoryClassMb <= 256 -> 0.15
        else -> DEFAULT_MEMORY_CACHE_PERCENT
    }

    fun diskCacheMb(requestedMb: Int, memory: DeviceMemory): Int {
        val bounded = requestedMb.coerceIn(32, 1024)
        return if (isConstrained(memory)) bounded.coerceAtMost(CONSTRAINED_DISK_CACHE_MB) else bounded
    }
}
