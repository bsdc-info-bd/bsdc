package bd.info.bsdc.app.feature.compose

import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.PostKind
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComposerDraftPersistenceTest {
    private val json = Json {
        ignoreUnknownKeys = true
    }

    @Test
    fun roundTripsAllPostOptionsAndReadyMediaAcrossRoomDraftRecovery() {
        val draft = PostComposerDraft(
            localDraftId = "local-draft-42",
            remotePostId = "remote-post-9",
            kind = PostKind.POLL,
            visibility = "followers",
            channelId = "channel-uuid",
            channelTouched = true,
            language = AppLanguage.EN,
            title = "Community poll",
            body = "Which option should we choose?",
            coverUrl = "https://images.example/cover.webp",
            code = "select 1",
            codeLanguage = "sql",
            tags = listOf("community", "planning"),
            pollOptions = listOf("Option A", "Option B"),
            media = listOf(
                ComposerMediaAttachment(
                    localKey = "ready-media-key",
                    mediaId = "asset-55",
                    url = "https://images.example/post.webp",
                    thumbUrl = "https://images.example/post-thumb.webp",
                    altText = "Planning diagram",
                    progressPct = 100,
                    stage = AttachmentUploadStage.READY,
                ),
                ComposerMediaAttachment(
                    localKey = "failed-upload-key",
                    stage = AttachmentUploadStage.FAILED,
                    error = "Temporary upload failure",
                ),
            ),
            isSensitive = true,
            allowComments = false,
        )

        val entity = draft.toPendingDraftEntity(json, updatedAtEpochMs = 1234L)
        val restored = entity.toPostComposerDraft(json)

        assertEquals(1234L, entity.updatedAtEpochMs)
        assertEquals(draft.localDraftId, restored.localDraftId)
        assertEquals(draft.remotePostId, restored.remotePostId)
        assertEquals(draft.kind, restored.kind)
        assertEquals(draft.visibility, restored.visibility)
        assertEquals(draft.channelId, restored.channelId)
        assertTrue(restored.channelTouched)
        assertEquals(draft.language, restored.language)
        assertEquals(draft.title, restored.title)
        assertEquals(draft.body, restored.body)
        assertEquals(draft.coverUrl, restored.coverUrl)
        assertEquals(draft.code, restored.code)
        assertEquals(draft.codeLanguage, restored.codeLanguage)
        assertEquals(draft.tags, restored.tags)
        assertEquals(draft.pollOptions, restored.pollOptions)
        assertTrue(restored.isSensitive)
        assertFalse(restored.allowComments)
        assertEquals(2, restored.media.size)
        assertEquals("ready-media-key", restored.media[0].localKey)
        assertEquals("asset-55", restored.media[0].mediaId)
        assertTrue(restored.media[0].isReady)
        assertEquals("failed-upload-key", restored.media[1].localKey)
        assertEquals(AttachmentUploadStage.FAILED, restored.media[1].stage)
        assertNull("only app-owned staged files, never picker grants, are persisted", restored.media[1].localUri)
    }

    @Test
    fun legacyDraftRowsWithoutOptionsPayloadRestoreWithSafeDefaults() {
        val entity = PostComposerDraft(
            localDraftId = "legacy-draft",
            title = "A saved draft",
            body = "Saved before options metadata existed.",
        ).toPendingDraftEntity(json, updatedAtEpochMs = 99L)
            .copy(draftOptionsJson = null)

        val restored = entity.toPostComposerDraft(json)

        assertEquals("public", restored.visibility)
        assertNull(restored.channelId)
        assertFalse(restored.channelTouched)
        assertEquals("", restored.coverUrl)
        assertFalse(restored.isSensitive)
        assertTrue(restored.allowComments)
        assertEquals("A saved draft", restored.title)
        assertEquals("Saved before options metadata existed.", restored.body)
    }

    @Test
    fun autosaveTracksTheCompleteDraftRatherThanOnlyTextFields() {
        val source = readRepoFile(
            "android-app", "feature", "compose", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
            "feature", "compose", "PostComposerScreen.kt",
        )

        assertTrue(source.contains("LaunchedEffect(draft) {"))
        assertTrue(source.contains("composeRepository.saveLocalDraft(draft)"))
        assertTrue(source.contains("bodyField = TextFieldValue(restoredDraft.body)"))
        assertTrue(source.contains("Could not save the offline draft. Try again."))
    }

    @Test
    fun databaseUpgradeAddsDraftOptionsWithoutDroppingExistingDraftRows() {
        val databaseSource = readRepoFile(
            "android-app", "core", "database", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
            "core", "database", "BsdcDatabase.kt",
        )

        assertTrue(databaseSource.contains("version = 6"))
        assertTrue(databaseSource.contains("Migration(4, 5)"))
        assertTrue(databaseSource.contains("Migration(5, 6)"))
        assertTrue(databaseSource.contains("ALTER TABLE `pending_drafts` ADD COLUMN `draftOptionsJson` TEXT"))
        assertTrue(databaseSource.contains("ALTER TABLE `pending_outbox_messages` ADD COLUMN `mediaAssetId` TEXT"))
        assertTrue(databaseSource.contains(".addMigrations(MIGRATION_4_5, MIGRATION_5_6)"))
    }

    @Test
    fun corruptOptionsPayloadDoesNotDiscardTheDraftBody() {
        val entity = PostComposerDraft(
            localDraftId = "broken-options-draft",
            title = "Keep my content",
            body = "The options blob may be damaged independently.",
        ).toPendingDraftEntity(json, updatedAtEpochMs = 101L)
            .copy(draftOptionsJson = "not-json")

        val restored = entity.toPostComposerDraft(json)

        assertEquals("Keep my content", restored.title)
        assertEquals("The options blob may be damaged independently.", restored.body)
        assertEquals("public", restored.visibility)
        assertTrue(restored.allowComments)
    }

    private fun readRepoFile(vararg parts: String): String {
        var dir: java.io.File? = java.io.File(System.getProperty("user.dir")).absoluteFile
        repeat(8) {
            val candidate = dir?.let { root -> parts.fold(root) { acc, part -> acc.resolve(part) } }
            if (candidate != null && candidate.isFile) return candidate.readText()
            dir = dir?.parentFile
        }
        error("could not find ${parts.joinToString("/")} above ${System.getProperty("user.dir")}")
    }
}
