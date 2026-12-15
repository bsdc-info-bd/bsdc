package bd.info.bsdc.app.core.common

import bd.info.bsdc.app.core.model.BsdcError
import bd.info.bsdc.app.core.model.BsdcHttpStatusFailure
import java.io.IOException
import java.util.concurrent.CancellationException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class BsdcErrorMapperTest {
    @Test
    fun `maps transport statuses into stable domain categories`() {
        assertEquals(BsdcError.Validation, BsdcErrorMapper.from(HttpFailure(422, "private body")))
        assertEquals(BsdcError.Unauthorized, BsdcErrorMapper.from(HttpFailure(401, "secret jwt")))
        assertEquals(BsdcError.Forbidden, BsdcErrorMapper.from(HttpFailure(403, "raw server detail")))
        assertEquals(BsdcError.NotFound, BsdcErrorMapper.from(HttpFailure(404, "internal table")))
        assertEquals(BsdcError.Conflict, BsdcErrorMapper.from(HttpFailure(409, "conflict detail")))
        assertEquals(BsdcError.RateLimited, BsdcErrorMapper.from(HttpFailure(429, "request body")))
        assertEquals(BsdcError.Server(503), BsdcErrorMapper.from(HttpFailure(503, "stack trace")))
    }

    @Test
    fun `maps offline validation and unknown failures without retaining raw messages`() {
        assertEquals(BsdcError.Offline, BsdcErrorMapper.from(IOException("token=do-not-copy")))
        assertEquals(BsdcError.Validation, BsdcErrorMapper.from(IllegalArgumentException("email=member@example.com")))
        assertEquals(BsdcError.Unknown, BsdcErrorMapper.from(IllegalStateException("secret exception text")))
    }

    @Test
    fun `unwraps bounded causes and never consumes cancellation`() {
        assertEquals(
            BsdcError.Offline,
            BsdcErrorMapper.from(IllegalStateException("wrapper", IOException("offline"))),
        )
        assertThrows(CancellationException::class.java) {
            BsdcErrorMapper.from(CancellationException("cancelled"))
        }
    }

    private data class HttpFailure(
        override val statusCode: Int,
        val privateMessage: String,
    ) : RuntimeException(privateMessage), BsdcHttpStatusFailure
}
