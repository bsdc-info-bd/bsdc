package bd.info.bsdc.app.feature.news

import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcError
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Test

class BsdcErrorCopyTest {
    @Test
    fun `typed failures have localized safe copy in Bengali and English`() {
        listOf(
            BsdcError.Offline,
            BsdcError.Unauthorized,
            BsdcError.Forbidden,
            BsdcError.NotFound,
            BsdcError.Validation,
            BsdcError.Conflict,
            BsdcError.RateLimited,
            BsdcError.Configuration,
            BsdcError.AccountDeletionPending,
            BsdcError.AccountDeletionBlocked,
            BsdcError.Server(503),
            BsdcError.Unknown,
        ).forEach { error ->
            val bangla = error.toLocalizedCopy(AppLanguage.BN)
            val english = error.toLocalizedCopy(AppLanguage.EN)
            assertNotEquals("${error.code} should be translated", bangla, english)
            assertFalse(bangla.contains("503"))
            assertFalse(english.contains("503"))
        }
    }
}
