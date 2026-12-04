package bd.info.bsdc.undal.core.maps

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UndalGeoUtilsTest {
    @Test
    fun shouldUploadGpsDelta_enforces100MeterThreshold() {
        val originLat = 24.8949
        val originLng = 91.8687
        assertTrue(UndalGeoUtils.shouldUploadGpsDelta(null, null, originLat, originLng))
        assertFalse(UndalGeoUtils.shouldUploadGpsDelta(originLat, originLng, 24.8952, originLng))
        assertTrue(UndalGeoUtils.shouldUploadGpsDelta(originLat, originLng, 24.8962, originLng))
    }
}
