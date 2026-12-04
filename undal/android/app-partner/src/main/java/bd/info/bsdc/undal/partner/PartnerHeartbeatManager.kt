package bd.info.bsdc.undal.partner

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Maintains the 1.5-second Vendor online heartbeat to realtime.api.undal.bsdc.info.bd.
 * If connectivity drops > 2s, realtime.api flips the store OFFLINE and triggers re-check-in alert.
 */
class PartnerHeartbeatManager(
    private val scope: CoroutineScope,
    private val sendHeartbeat: suspend () -> Boolean,
    private val onConnectionLost: () -> Unit
) {
    private var job: Job? = null

    fun goOnline() {
        job?.cancel()
        job = scope.launch {
            while (isActive) {
                val ok = runCatching { sendHeartbeat() }.getOrDefault(false)
                if (!ok) onConnectionLost()
                delay(1500L)
            }
        }
    }

    fun goOffline() {
        job?.cancel()
        job = null
    }
}
