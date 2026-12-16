package bd.info.bsdc.app.core.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BsdcUiStateTest {
    @Test
    fun `offline unauthorized and forbidden map to explicit screen states`() {
        assertTrue((BsdcError.Offline.toUiState()) is BsdcUiState.Offline<*>)
        assertEquals(BsdcUiState.Unauthorized, BsdcError.Unauthorized.toUiState())
        assertEquals(BsdcUiState.Restricted, BsdcError.Forbidden.toUiState())
    }

    @Test
    fun `server and unknown errors remain typed without throwable messages`() {
        assertEquals(BsdcUiState.Error(BsdcError.Server(503)), BsdcError.Server(503).toUiState())
        assertEquals(BsdcUiState.Error(BsdcError.Unknown), BsdcError.Unknown.toUiState())
        assertEquals("unknown", BsdcError.Unknown.code)
    }
}
