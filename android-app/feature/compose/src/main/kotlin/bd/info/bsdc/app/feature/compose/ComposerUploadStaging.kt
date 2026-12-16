package bd.info.bsdc.app.feature.compose

import android.content.Context
import android.net.Uri
import bd.info.bsdc.app.core.media.ImageSignatureInspector
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Copies picker content into app-private, non-backed-up storage before an upload starts.
 *
 * Picker URI grants are short-lived. Keeping their URI in a Room row is not enough to retry after
 * process death, so the local draft stores a `file://` URI for this durable copy instead.
 */
class ComposerUploadStaging(context: Context) {
    private val appContext = context.applicationContext
    private val root = File(appContext.noBackupFilesDir, STAGING_DIRECTORY)

    suspend fun persist(uri: Uri, draftId: String, attachmentKey: String): Uri = withContext(Dispatchers.IO) {
        require(uri.scheme == "content" || uri.scheme == "file") { "Unsupported image source" }
        val safeDraftId = safeComponent(draftId)
        val safeAttachmentKey = safeComponent(attachmentKey)
        val directory = File(root, safeDraftId)
        if (!directory.exists() && !directory.mkdirs()) throw IOException("Could not stage selected image")

        val extension = extensionForMime(appContext.contentResolver.getType(uri))
        val destination = File(directory, "$safeAttachmentKey.$extension")
        val temporary = File(directory, "$safeAttachmentKey.part")
        try {
            val input = appContext.contentResolver.openInputStream(uri)
                ?: throw IOException("Could not open selected image")
            input.use { source ->
                FileOutputStream(temporary).use { output ->
                    val buffer = ByteArray(COPY_BUFFER_BYTES)
                    var copied = 0L
                    while (true) {
                        val count = source.read(buffer)
                        if (count < 0) break
                        copied += count
                        if (copied > ImageSignatureInspector.MAX_IMAGE_BYTES) {
                            throw IOException("Selected image exceeds the 10 MB limit")
                        }
                        output.write(buffer, 0, count)
                    }
                    output.fd.sync()
                }
            }
            if (destination.exists() && !destination.delete()) {
                throw IOException("Could not replace staged image")
            }
            if (!temporary.renameTo(destination)) throw IOException("Could not finish staging selected image")
            Uri.fromFile(destination)
        } catch (error: Throwable) {
            temporary.delete()
            throw error
        }
    }

    suspend fun deleteAttachment(uri: Uri?): Unit = withContext(Dispatchers.IO) {
        val file = uri?.let(::ownedFile) ?: return@withContext
        file.delete()
        file.parentFile?.takeIf { it.list().isNullOrEmpty() }?.delete()
        Unit
    }

    suspend fun deleteDraft(draftId: String): Unit = withContext(Dispatchers.IO) {
        val directory = runCatching { File(root, safeComponent(draftId)).canonicalFile }.getOrNull()
            ?: return@withContext
        val stagingRoot = runCatching { root.canonicalFile }.getOrNull() ?: return@withContext
        if (directory.parentFile == stagingRoot) directory.deleteRecursively()
        Unit
    }

    suspend fun deleteAll(): Unit = withContext(Dispatchers.IO) {
        root.deleteRecursively()
        Unit
    }

    private fun ownedFile(uri: Uri): File? {
        if (uri.scheme != "file") return null
        val path = uri.path ?: return null
        val file = runCatching { File(path).canonicalFile }.getOrNull() ?: return null
        val stagingRoot = runCatching { root.canonicalFile }.getOrNull() ?: return null
        if (!file.path.startsWith(stagingRoot.path + File.separator) || !file.isFile) return null
        return file
    }

    private fun safeComponent(value: String): String {
        require(value.matches(SAFE_COMPONENT)) { "Invalid local draft attachment key" }
        return value
    }

    private fun extensionForMime(mimeType: String?): String = when (mimeType?.lowercase()) {
        "image/jpeg", "image/jpg" -> "jpg"
        "image/png" -> "png"
        "image/webp" -> "webp"
        "image/gif" -> "gif"
        "image/avif" -> "avif"
        "image/bmp" -> "bmp"
        "image/svg+xml" -> "svg"
        else -> "img"
    }

    private companion object {
        const val STAGING_DIRECTORY = "composer-upload-staging"
        const val COPY_BUFFER_BYTES = 16 * 1024
        val SAFE_COMPONENT = Regex("[A-Za-z0-9_-]{1,96}")
    }
}
