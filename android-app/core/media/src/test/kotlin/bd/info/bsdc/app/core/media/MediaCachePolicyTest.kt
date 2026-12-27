package bd.info.bsdc.app.core.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaCachePolicyTest {
    @Test
    fun `three gigabyte class devices use bounded memory and disk caches`() {
        val threeGb = MediaCachePolicy.DeviceMemory(
            totalMemBytes = 3L * 1024L * 1024L * 1024L,
            memoryClassMb = 512,
        )

        assertTrue(MediaCachePolicy.isConstrained(threeGb))
        assertEquals(0.10, MediaCachePolicy.memoryCachePercent(threeGb), 0.0001)
        assertEquals(64, MediaCachePolicy.diskCacheMb(150, threeGb))
    }

    @Test
    fun `low ram flag constrains cache even with a large reported memory class`() {
        val lowRam = MediaCachePolicy.DeviceMemory(memoryClassMb = 512, lowRam = true)

        assertTrue(MediaCachePolicy.isConstrained(lowRam))
        assertEquals(32, MediaCachePolicy.diskCacheMb(1, lowRam))
    }

    @Test
    fun `large devices retain the normal bounded cache policy`() {
        val large = MediaCachePolicy.DeviceMemory(
            totalMemBytes = 8L * 1024L * 1024L * 1024L,
            memoryClassMb = 512,
        )

        assertFalse(MediaCachePolicy.isConstrained(large))
        assertEquals(0.25, MediaCachePolicy.memoryCachePercent(large), 0.0001)
        assertEquals(150, MediaCachePolicy.diskCacheMb(150, large))
        assertEquals(1024, MediaCachePolicy.diskCacheMb(4096, large))
    }
}
