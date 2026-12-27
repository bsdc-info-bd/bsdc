package bd.info.bsdc.app

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import bd.info.bsdc.app.core.database.BsdcDatabase
import bd.info.bsdc.app.core.database.PendingDraftEntity
import bd.info.bsdc.app.feature.compose.ComposerUploadStaging
import java.io.File
import java.util.UUID
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Verifies Room drafts and upload retry files survive a database close/reopen. */
@RunWith(AndroidJUnit4::class)
class ComposerDraftRecoveryInstrumentedTest {
    private val context: Context
        get() = ApplicationProvider.getApplicationContext()

    @Test
    fun roomDraftAndComposerOptionsSurviveDatabaseReopen() {
        val databaseName = "draft-recovery-${UUID.randomUUID()}.db"
        context.deleteDatabase(databaseName)
        val saved = PendingDraftEntity(
            localId = "process-recovery-draft",
            remotePostId = null,
            kind = "POLL",
            title = "Community choice",
            bodyMarkdown = "Which option do you prefer?",
            code = "",
            codeLanguage = "kotlin",
            language = "en",
            tagsJson = "[\"community\"]",
            uploadedMediaJson = "[]",
            pollOptionsJson = "[\"A\",\"B\"]",
            updatedAtEpochMs = 1234L,
            draftOptionsJson = """{"visibility":"followers","channelId":"room-1","channelTouched":true,"coverUrl":"https://images.example/cover.webp","isSensitive":true,"allowComments":false}""",
        )

        val firstOpen = openDatabase(databaseName)
        try {
            runBlocking { firstOpen.pendingDraftDao().upsert(saved) }
        } finally {
            firstOpen.close()
        }

        val reopened = openDatabase(databaseName)
        try {
            val recovered = runBlocking { reopened.pendingDraftDao().observeAll().first().single() }
            assertEquals(saved.localId, recovered.localId)
            assertEquals(saved.title, recovered.title)
            assertEquals(saved.bodyMarkdown, recovered.bodyMarkdown)
            assertEquals(saved.pollOptionsJson, recovered.pollOptionsJson)
            assertNotNull(recovered.draftOptionsJson)
            assertEquals(saved.draftOptionsJson, recovered.draftOptionsJson)
        } finally {
            reopened.close()
            context.deleteDatabase(databaseName)
        }
    }

    @Test
    fun migrationFromVersionFourPreservesAnExistingDraftRow() {
        val databaseName = "draft-v4-migration-${UUID.randomUUID()}.db"
        context.deleteDatabase(databaseName)
        val saved = PendingDraftEntity(
            localId = "legacy-v4-draft",
            remotePostId = null,
            kind = "POST",
            title = "Keep this v4 draft",
            bodyMarkdown = "This row predates draft options.",
            code = "",
            codeLanguage = "kotlin",
            language = "en",
            tagsJson = "[]",
            uploadedMediaJson = "[]",
            pollOptionsJson = "[\"\",\"\"]",
            updatedAtEpochMs = 2468L,
            draftOptionsJson = null,
        )

        val currentSchema = openDatabase(databaseName)
        try {
            runBlocking { currentSchema.pendingDraftDao().upsert(saved) }
        } finally {
            currentSchema.close()
        }

        // Recreate the exact v4 shape in SQLite, set user_version=4, then let Room run both
        // real migrations (draft options and the queued-image asset key).
        val legacyDatabase = SQLiteDatabase.openDatabase(
            context.getDatabasePath(databaseName).absolutePath,
            null,
            SQLiteDatabase.OPEN_READWRITE,
        )
        try {
            legacyDatabase.execSQL("ALTER TABLE `pending_drafts` DROP COLUMN `draftOptionsJson`")
            legacyDatabase.execSQL("ALTER TABLE `pending_outbox_messages` DROP COLUMN `mediaAssetId`")
            legacyDatabase.version = 4
        } finally {
            legacyDatabase.close()
        }

        val migrated = openDatabase(databaseName)
        try {
            val recovered = runBlocking { migrated.pendingDraftDao().observeAll().first().single() }
            assertEquals(saved.localId, recovered.localId)
            assertEquals(saved.title, recovered.title)
            assertEquals(saved.bodyMarkdown, recovered.bodyMarkdown)
            assertNull(recovered.draftOptionsJson)
        } finally {
            migrated.close()
            context.deleteDatabase(databaseName)
        }
    }

    @Test
    fun stagedImageFileAndRetryUriSurviveDraftDatabaseReopen() = runBlocking {
        val staging = ComposerUploadStaging(context)
        val databaseName = "upload-retry-${UUID.randomUUID()}.db"
        val draftId = "process-recovery-upload"
        val attachmentKey = "interrupted-attachment"
        val sourceBytes = byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8)
        val source = File(context.cacheDir, "$attachmentKey.img")
        source.writeBytes(sourceBytes)
        context.deleteDatabase(databaseName)

        val durableUri = staging.persist(Uri.fromFile(source), draftId, attachmentKey)
        val saved = PendingDraftEntity(
            localId = draftId,
            remotePostId = null,
            kind = "POST",
            title = "Retry this image",
            bodyMarkdown = "",
            code = "",
            codeLanguage = "kotlin",
            language = "en",
            tagsJson = "[]",
            uploadedMediaJson = """[{"mediaId":"","url":"","thumbUrl":"","altText":"","localKey":"$attachmentKey","localUri":"$durableUri","stage":"UPLOADING"}]""",
            pollOptionsJson = "[\"\",\"\"]",
            updatedAtEpochMs = 5678L,
            draftOptionsJson = null,
        )

        val firstOpen = openDatabase(databaseName)
        try {
            firstOpen.pendingDraftDao().upsert(saved)
        } finally {
            firstOpen.close()
        }

        val reopened = openDatabase(databaseName)
        try {
            val recovered = reopened.pendingDraftDao().observeAll().first().single()
            assertTrue(recovered.uploadedMediaJson.contains(durableUri.toString()))
            val recoveredBytes = requireNotNull(
                context.contentResolver.openInputStream(durableUri)?.use { it.readBytes() },
            )
            assertArrayEquals(sourceBytes, recoveredBytes)
        } finally {
            reopened.close()
            context.deleteDatabase(databaseName)
            source.delete()
            staging.deleteDraft(draftId)
        }
    }

    private fun openDatabase(name: String): BsdcDatabase =
        Room.databaseBuilder(context, BsdcDatabase::class.java, name)
            .addMigrations(BsdcDatabase.MIGRATION_4_5, BsdcDatabase.MIGRATION_5_6)
            .build()
}
