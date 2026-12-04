package bd.info.bsdc.undal.core.maps

import android.content.Intent
import android.net.Uri
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Geospatial utilities for Undal Android:
 * 1. Haversine >= 100m GPS displacement filter for Cloudflare D1 zero-bloat telemetry.
 * 2. One-tap Google Maps turn-by-turn navigation deep link builder.
 */
object UndalGeoUtils {
    private const val EARTH_RADIUS_METERS = 6_371_000.0
    const val MIN_D1_DISPLACEMENT_METERS = 100.0

    fun haversineMeters(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
        val dLat = Math.toRadians(lat2 - lat1)
        val dLng = Math.toRadians(lng2 - lng1)
        val rLat1 = Math.toRadians(lat1)
        val rLat2 = Math.toRadians(lat2)
        val h = sin(dLat / 2) * sin(dLat / 2) +
            cos(rLat1) * cos(rLat2) * sin(dLng / 2) * sin(dLng / 2)
        return 2.0 * EARTH_RADIUS_METERS * asin(sqrt(h))
    }

    fun shouldUploadGpsDelta(
        lastLat: Double?,
        lastLng: Double?,
        newLat: Double,
        newLng: Double
    ): Boolean {
        if (lastLat == null || lastLng == null) return true
        return haversineMeters(lastLat, lastLng, newLat, newLng) >= MIN_D1_DISPLACEMENT_METERS
    }

    fun buildGoogleMapsNavigationIntent(
        riderLat: Double,
        riderLng: Double,
        vendorLat: Double,
        vendorLng: Double,
        customerLat: Double,
        customerLng: Double
    ): Intent {
        val uri = Uri.parse(
            "https://www.google.com/maps/dir/?api=1" +
                "&origin=$riderLat,$riderLng" +
                "&waypoints=$vendorLat,$vendorLng" +
                "&destination=$customerLat,$customerLng" +
                "&travelmode=driving"
        )
        return Intent(Intent.ACTION_VIEW, uri).apply {
            setPackage("com.google.android.apps.maps")
        }
    }
}
