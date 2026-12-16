package bd.info.bsdc.app.feature.compose

import android.net.Uri
import bd.info.bsdc.app.core.database.PendingDraftEntity
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.PostKind
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.decodeFromString
import java.util.UUID

/**
 * Fields added after Room's original draft row. Kept as a nullable payload so older local drafts
 * remain readable while Room can add the new column without dropping the draft table.
 */
@Serializable
private data class PersistedComposerOptions(
    val visibility: String = "public",
    val channelId: String? = null,
    val channelTouched: Boolean = false,
    val coverUrl: String = "",
    val isSensitive: Boolean = false,
    val allowComments: Boolean = true,
)

@Serializable
private data class PersistedMediaSnippet(
    val mediaId: String = "",
    val url: String = "",
    val thumbUrl: String = "",
    val altText: String = "",
    val localKey: String = UUID.randomUUID().toString(),
    val localUri: String? = null,
    val stage: String = "READY",
)

/** Persist every editor field which can change the saved or published post. */
internal fun PostComposerDraft.toPendingDraftEntity(
    json: Json,
    updatedAtEpochMs: Long,
): PendingDraftEntity {
    val persistedMedia = media.map {
        PersistedMediaSnippet(
            mediaId = it.mediaId,
            url = it.url,
            thumbUrl = it.thumbUrl,
            altText = it.altText,
            localKey = it.localKey,
            localUri = if (it.isReady) null else it.localUri?.toString(),
            stage = if (it.isReady) "READY" else it.stage.name,
        )
    }
    val options = PersistedComposerOptions(
        visibility = visibility,
        channelId = channelId,
        channelTouched = channelTouched,
        coverUrl = coverUrl,
        isSensitive = isSensitive,
        allowComments = allowComments,
    )
    return PendingDraftEntity(
        localId = localDraftId,
        remotePostId = remotePostId,
        kind = kind.name,
        title = title,
        bodyMarkdown = body,
        code = code,
        codeLanguage = codeLanguage,
        language = language.tag,
        tagsJson = json.encodeToString(tags),
        uploadedMediaJson = json.encodeToString(persistedMedia),
        pollOptionsJson = json.encodeToString(pollOptions),
        updatedAtEpochMs = updatedAtEpochMs,
        draftOptionsJson = json.encodeToString(options),
    )
}

/** Restore a persisted draft, tolerating rows written before the options payload was introduced. */
internal fun PendingDraftEntity.toPostComposerDraft(json: Json): PostComposerDraft {
    val kind = runCatching { PostKind.valueOf(kind) }.getOrDefault(PostKind.POST)
    val tags = runCatching { json.decodeFromString<List<String>>(tagsJson) }.getOrDefault(emptyList())
    val pollOptions = runCatching { json.decodeFromString<List<String>>(pollOptionsJson) }
        .getOrDefault(listOf("", ""))
    val media = runCatching { json.decodeFromString<List<PersistedMediaSnippet>>(uploadedMediaJson) }
        .getOrDefault(emptyList())
        .map { persisted ->
            val ready = persisted.stage == "READY" && persisted.mediaId.isNotBlank() && persisted.url.isNotBlank()
            val localUri = persisted.localUri
                ?.takeIf { it.startsWith("file://") }
                ?.let { encoded -> runCatching { Uri.parse(encoded) }.getOrNull() }
            ComposerMediaAttachment(
                localKey = persisted.localKey,
                localUri = localUri,
                mediaId = persisted.mediaId,
                url = persisted.url,
                thumbUrl = persisted.thumbUrl,
                altText = persisted.altText,
                progressPct = if (ready) 100 else 0,
                stage = if (ready) AttachmentUploadStage.READY else AttachmentUploadStage.FAILED,
                error = if (ready) null else if (localUri != null) {
                    if (language == "bn") "আপলোড মাঝপথে থেমেছে। আবার চেষ্টা করুন।" else "Upload was interrupted. Tap retry."
                } else {
                    if (language == "bn") "ছবিটি আবার নির্বাচন করুন।" else "Select the image again to retry."
                },
            )
        }
    val options = draftOptionsJson?.let { encoded ->
        runCatching { json.decodeFromString<PersistedComposerOptions>(encoded) }.getOrNull()
    } ?: PersistedComposerOptions()

    return PostComposerDraft(
        localDraftId = localId,
        remotePostId = remotePostId,
        kind = kind,
        visibility = options.visibility,
        channelId = options.channelId,
        channelTouched = options.channelTouched,
        language = if (language == "en") AppLanguage.EN else AppLanguage.BN,
        title = title,
        body = bodyMarkdown,
        coverUrl = options.coverUrl,
        code = code,
        codeLanguage = codeLanguage,
        tags = tags,
        pollOptions = if (pollOptions.size >= 2) pollOptions else listOf("", ""),
        media = media,
        isSensitive = options.isSensitive,
        allowComments = options.allowComments,
    )
}
