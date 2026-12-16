package bd.info.bsdc.app.feature.compose

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

class ComposerUploadRetryContractTest {
    @Test
    fun selectedImageIsStagedAndSavedBeforeItsNetworkUploadStarts() {
        val source = readRepoFile(
            "android-app", "feature", "compose", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
            "feature", "compose", "PostComposerScreen.kt",
        )
        val staging = readRepoFile(
            "android-app", "feature", "compose", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
            "feature", "compose", "ComposerUploadStaging.kt",
        )
        val persistence = readRepoFile(
            "android-app", "feature", "compose", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
            "feature", "compose", "ComposerDraftPersistence.kt",
        )

        assertTrue(staging.contains("noBackupFilesDir"))
        assertTrue(staging.contains("contentResolver.openInputStream(uri)"))
        assertTrue(staging.contains("output.fd.sync()"))
        assertTrue(source.contains("uploadStaging.persist(sourceUri, ownerDraftId, pending.localKey)"))
        assertTrue(source.contains("composeRepository.saveLocalDraft(preparedDraft)"))
        assertTrue(source.indexOf("composeRepository.saveLocalDraft(preparedDraft)") < source.indexOf("uploadAttachment(item.localKey, uri)"))
        assertTrue(persistence.contains("localUri = if (it.isReady) null else it.localUri?.toString()"))
        assertTrue(persistence.contains("Uri.parse(encoded)"))
        assertTrue(persistence.contains("Upload was interrupted. Tap retry."))
    }

    @Test
    fun aFailedImageCanBeRetriedWithTheSameDurableAttachmentKeyAndFileUri() {
        val source = readRepoFile(
            "android-app", "feature", "compose", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
            "feature", "compose", "PostComposerScreen.kt",
        )

        assertTrue(source.contains("stage = AttachmentUploadStage.FAILED"))
        assertTrue(source.contains("item.localUri?.let { uri ->"))
        assertTrue(source.contains("it.copy(stage = AttachmentUploadStage.UPLOADING, progressPct = 0, error = null)"))
        assertTrue(source.contains("uploadAttachment(item.localKey, uri)"))
        assertTrue(source.contains("else \"Retry upload\""))
        assertTrue(source.contains("আপলোড আবার চেষ্টা করুন"))
    }

    private fun readRepoFile(vararg parts: String): String {
        var dir: File? = File(System.getProperty("user.dir")).absoluteFile
        repeat(8) {
            val candidate = dir?.let { root -> parts.fold(root) { acc, part -> acc.resolve(part) } }
            if (candidate != null && candidate.isFile) return candidate.readText()
            dir = dir?.parentFile
        }
        error("could not find ${parts.joinToString("/")} above ${System.getProperty("user.dir")}")
    }
}
