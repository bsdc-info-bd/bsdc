package bd.info.bsdc.undal.rider

import bd.info.bsdc.undal.core.maps.UndalGeoUtils
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Coordinates Rider 1.5s presence heartbeats, >= 100m D1 GPS uploads,
 * and immediate D1 hard-deletion on End Shift / Go Offline.
 */
class RiderPresenceManager(
    private val scope: CoroutineScope,
    private val sendHeartbeat: suspend () -> Unit,
    private val uploadGpsPing: suspend (Double, Double, Float, Float) -> Unit,
    private val deleteD1Channel: suspend () -> Unit
) {
    private var heartbeatJob: Job? = null
    private var lastLat: Double? = null
    private var lastLng: Double? = null

    fun startShift() {
        heartbeatJob?.cancel()
        heartbeatJob = scope.launch {
            while (isActive) {
                runCatching { sendHeartbeat() }
                delay(1500L)
            }
        }
    }

    suspend fun onLocationUpdate(lat: Double, lng: Double, heading: Float, speedKmh: Float) {
        if (UndalGeoUtils.shouldUploadGpsDelta(lastLat, lastLng, lat, lng)) {
            uploadGpsPing(lat, lng, heading, speedKmh)
            lastLat = lat
            lastLng = lng
        }
    }

    suspend fun endShift() {
        heartbeatJob?.cancel()
        heartbeatJob = null
        lastLat = null
        lastLng = null
        runCatching { deleteD1Channel() }
    }
}
