package bd.info.bsdc.app.core.sync

import android.net.Uri
import bd.info.bsdc.app.core.database.BsdcDatabase
import bd.info.bsdc.app.core.database.PendingOutboxMessageEntity
import bd.info.bsdc.app.core.media.BsdcImageUrlResolver
import bd.info.bsdc.app.core.media.BsdcMediaRepository
import bd.info.bsdc.app.core.model.MediaPurpose
import bd.info.bsdc.app.core.model.MediaUploadResult
import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File

/** A suspendable image upload used only while an outbox row still has a local URI. */
typealias OutboxImageUploader = suspend (
    uri: String,
    fileName: String,
    onProgress: (Int) -> Unit,
) -> MediaUploadResult

/** Room-backed storage adapter used by [MessengerOutboxFlusher]. */
private class RoomOutboxFlushStore(
    private val database: BsdcDatabase,
) : OutboxFlushStore {
    private val dao get() = database.outboxMessageDao()

    override suspend fun recoverInterrupted() {
        dao.recoverInterrupted()
    }

    override suspend fun listFlushable(): List<PendingOutboxMessageEntity> = dao.listFlushable()

    override suspend fun findByClientId(clientId: String): PendingOutboxMessageEntity? =
        dao.findByClientId(clientId)

    override suspend fun markSending(clientId: String, retryCount: Int) {
        dao.updateStatus(clientId, "SENDING", retryCount)
    }

    override suspend fun markFailed(clientId: String, retryCount: Int) {
        dao.updateStatus(clientId, "FAILED", retryCount)
    }

    override suspend fun remove(clientId: String) {
        dao.remove(clientId)
    }
}

/**
 * Android adapter for the shared outbox state machine.
 *
 * Both [FeedPrefetchService] and the messenger repository construct this adapter with the same
 * database. The database owns the mutex, so foreground retry and WorkManager cannot send the same
 * row concurrently in one app process. The stable client id also makes a retry after a lost HTTP
 * response safe across processes.
 *
 * A newly selected image is queued with its app-private URI before any network work. The optional
 * uploader is supplied by the app's media repository; background workers can therefore resume the
 * same row after process death instead of losing the selected photo.
 */
class MessengerOutboxFlusher(
    private val supabase: SupabaseRestClient,
    private val database: BsdcDatabase,
    private val imageUploader: OutboxImageUploader? = null,
    private val outboxDirectory: File? = null,
) {
    private val coordinator = OutboxFlushCoordinator(
        store = RoomOutboxFlushStore(database),
        mutex = database.outboxMutex,
        send = { message -> sendOnce(message) },
    )

    suspend fun flushPendingOutbox(): OutboxFlushSummary {
        val summary = coordinator.flushAll()
        if (summary.succeeded > 0) {
            // Push wake-up is ancillary. Never turn an already committed send into a retry merely
            // because this best-effort notification failed.
            runCatching { supabase.wakePushDelivery("outbox-flush") }
        }
        return summary
    }

    suspend fun flushClient(clientId: String, force: Boolean = false): Result<Boolean> {
        val result = coordinator.flushOne(clientId, force = force)
        if (result.getOrNull() == true) {
            runCatching { supabase.wakePushDelivery("message") }
        }
        return result
    }

    private suspend fun sendOnce(message: PendingOutboxMessageEntity) {
        val prepared = prepareMedia(message)
        if (prepared != message) {
            // This write must succeed before the RPC. Otherwise a lost response could leave a
            // local URI and force a second upload on the next process.
            database.outboxMessageDao().updateMedia(
                clientId = prepared.clientMessageId,
                mediaUrl = prepared.mediaUrl,
                mediaAssetId = prepared.mediaAssetId,
                mediaName = prepared.mediaName,
            )
            // The row now has an owned asset and remote URL, so a later retry never needs the
            // picker copy. Keep it if the Room update failed; that is the retry safety boundary.
            deleteLocalMedia(message.mediaUrl)
        }

        val hasOwnedAsset = !prepared.mediaAssetId.isNullOrBlank()
        val params = buildJsonObject {
            put("p_conversation_id", prepared.conversationId)
            put("p_client_id", prepared.clientMessageId)
            put("p_body", prepared.body)
            put("p_kind", prepared.kind)
            // When an asset id is present migration 0132 resolves the owned row itself. Do not
            // send an app-private URI as a fallback or trust a caller-supplied replacement URL.
            put("p_media_url", if (hasOwnedAsset) "" else prepared.mediaUrl)
            put("p_media_name", prepared.mediaName)
            put("p_code_language", prepared.codeLanguage)
            put("p_reply_to", prepared.replyToMessageId?.let { JsonPrimitive(it) } ?: JsonNull)
            if (hasOwnedAsset) put("p_media_asset", JsonPrimitive(prepared.mediaAssetId.orEmpty()))
        }
        supabase.rpcText("send_message_once", params, requireAuth = true)
        deleteLocalMedia(message.mediaUrl)
    }

    private fun deleteLocalMedia(uri: String) {
        // Cleanup is best-effort: a filesystem error after a committed RPC must not make the
        // coordinator retry the same logical message.
        runCatching {
            if (!uri.startsWith("file://")) return@runCatching
            val directory = outboxDirectory?.canonicalFile ?: return@runCatching
            val path = Uri.parse(uri).path ?: return@runCatching
            val file = File(path).canonicalFile
            // A file URI is caller-controlled data. Delete only the exact generated picker copy
            // directly inside the repository's canonical app-private outbox directory.
            if (file.parentFile != directory || !OUTBOX_IMAGE_NAME.matches(file.name)) return@runCatching
            file.delete()
        }
    }

    private suspend fun prepareMedia(message: PendingOutboxMessageEntity): PendingOutboxMessageEntity {
        if (!message.mediaAssetId.isNullOrBlank() || !message.mediaUrl.isLocalMediaUri()) return message

        val uploader = imageUploader
            ?: throw IllegalStateException("No image uploader is available for the queued picture")
        val uploaded = uploader(
            message.mediaUrl,
            message.mediaName.ifBlank { "image.webp" },
            onProgress = {},
        )
        val assetId = uploaded.assetId?.trim().orEmpty().takeIf { it.isNotEmpty() }
            ?: throw IllegalStateException("The uploaded picture has no owned media asset id")
        if (!BsdcImageUrlResolver.isAllowedChatImageUrl(uploaded.url)) {
            throw IllegalStateException("Only ImgBB image URLs are allowed for messenger pictures")
        }
        return message.copy(
            mediaUrl = uploaded.url,
            mediaAssetId = assetId,
            mediaName = message.mediaName.ifBlank { "image.webp" },
        )
    }

    companion object {
        private val OUTBOX_IMAGE_NAME = Regex(
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\.img",
        )

        /** Adapt the app's existing ImgBB repository without moving upload policy into Room. */
        fun uploaderFor(repository: BsdcMediaRepository): OutboxImageUploader =
            { uri, _, onProgress ->
                repository.uploadImageUri(
                    uri = Uri.parse(uri),
                    purpose = MediaPurpose.CHAT_IMAGE,
                    onProgress = onProgress,
                )
            }
    }
}

private fun String.isLocalMediaUri(): Boolean =
    startsWith("content://") || startsWith("file://") || startsWith("android.resource://")
