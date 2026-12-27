package bd.info.bsdc.app.core.media

import android.app.ActivityManager
import android.content.Context
import android.net.Uri
import bd.info.bsdc.app.core.auth.DataAccessBootstrapManager
import bd.info.bsdc.app.core.model.BsdcBackendConfig
import bd.info.bsdc.app.core.model.BsdcHosts
import bd.info.bsdc.app.core.model.MediaPurpose
import bd.info.bsdc.app.core.model.BsdcGalleryCursor
import bd.info.bsdc.app.core.model.BsdcGalleryImage
import bd.info.bsdc.app.core.model.BsdcGalleryPage
import bd.info.bsdc.app.core.model.MediaUploadResult
import bd.info.bsdc.app.core.network.SupabaseApiException
import bd.info.bsdc.app.core.network.SupabaseRestClient
import coil3.ImageLoader
import coil3.disk.DiskCache
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import com.google.firebase.auth.FirebaseAuth
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import okio.Path.Companion.toOkioPath
import java.io.File
import java.io.IOException
import java.util.UUID

@Serializable
private data class EdgeMediaUploadResponse(
    val ok: Boolean = false,
    val provider: String = "imgbb",
    val kind: String = "image",
    val url: String = "",
    val thumbUrl: String = "",
    val deleteToken: String = "",
    val width: Int? = null,
    val height: Int? = null,
    val bytes: Long = 0L,
    val mimeType: String = "image/webp",
    val expiresAt: String? = null,
    val errorKey: String? = null,
)

/** How many tiles a page fills: a 4-column grid twice over, the website's own number. */
const val GALLERY_PAGE_SIZE = 60

class MediaUploadException(
    val errorKey: String,
    override val message: String = errorKey,
) : Exception(message)

/**
 * Pure HTTP/Supabase transport for ImgBB edge uploads and `record_media_asset`
 * database persistence (testable directly on JVM with MockWebServer).
 */
class ImgbbEdgeMediaTransport(
    private val config: BsdcBackendConfig,
    private val okHttpClient: OkHttpClient,
    private val supabase: SupabaseRestClient,
) {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    suspend fun uploadToEdge(
        idToken: String,
        bytes: ByteArray,
        fileName: String,
        mimeType: String,
        purpose: MediaPurpose,
        onProgress: (Int) -> Unit = {},
    ): MediaUploadResult = withContext(Dispatchers.IO) {
        val endpoint = config.siteUrl.trim().trimEnd('/') + "/api/media/upload"
        val fileBody = ProgressBytesRequestBody(bytes, mimeType.toMediaType(), onProgress)
        val multipart = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addFormDataPart("purpose", purpose.wireValue)
            .addFormDataPart("file", fileName, fileBody)
            .build()

        val request = Request.Builder()
            .url(endpoint)
            .header("Authorization", "Bearer $idToken")
            .post(multipart)
            .build()

        val response = okHttpClient.newCall(request).execute()
        val bodyStr = response.body?.string().orEmpty()
        val parsed = runCatching { json.decodeFromString<EdgeMediaUploadResponse>(bodyStr) }.getOrNull()

        if (!response.isSuccessful || parsed == null || !parsed.ok) {
            throw MediaUploadException(parsed?.errorKey ?: "media.errors.failed", bodyStr)
        }
        val urlAllowed = if (purpose == MediaPurpose.CHAT_IMAGE) {
            BsdcImageUrlResolver.isAllowedChatImageUrl(parsed.url)
        } else {
            ImgbbUrlAllowlist.isAllowedImageUrl(parsed.url)
        }
        val thumbAllowed = if (parsed.thumbUrl.isBlank()) {
            true
        } else if (purpose == MediaPurpose.CHAT_IMAGE) {
            BsdcImageUrlResolver.isAllowedChatImageUrl(parsed.thumbUrl)
        } else {
            ImgbbUrlAllowlist.isAllowedImageUrl(parsed.thumbUrl)
        }
        if (parsed.provider != "imgbb" || !urlAllowed || !thumbAllowed ||
            (purpose == MediaPurpose.CHAT_IMAGE && parsed.kind != "image")
        ) {
            throw MediaUploadException("media.errors.unsupported", "Only ImgBB image URLs are accepted")
        }

        MediaUploadResult(
            provider = parsed.provider,
            kind = parsed.kind,
            url = parsed.url,
            thumbUrl = parsed.thumbUrl.ifBlank { parsed.url },
            deleteToken = parsed.deleteToken,
            width = parsed.width,
            height = parsed.height,
            bytes = parsed.bytes,
            mimeType = parsed.mimeType,
            expiresAt = parsed.expiresAt,
        )
    }

    /**
     * Writes the row that says this member uploaded this picture.
     *
     * `purpose` is not a label the platform keeps for itself: it is what turns a
     * member's uploads into a library they can search, and 0132 files a row without
     * one under `other` — which is the one heading the gallery will never offer as a
     * filter. So every caller says what the picture was for, and says it here and not
     * only to the edge: the edge uses it to decide how hard to compress, while this
     * call is the only place the answer is remembered.
     */
    suspend fun recordMediaAsset(
        ownerUid: String,
        upload: MediaUploadResult,
        purpose: MediaPurpose = MediaPurpose.OTHER,
    ): String {
        val rpcParams = buildJsonObject {
            put("p_provider", upload.provider)
            put("p_kind", upload.kind)
            put("p_url", upload.url)
            put("p_thumb_url", upload.thumbUrl)
            put("p_delete_token", upload.deleteToken)
            put("p_width", upload.width?.let { JsonPrimitive(it) } ?: JsonNull)
            put("p_height", upload.height?.let { JsonPrimitive(it) } ?: JsonNull)
            put("p_bytes", upload.bytes)
            put("p_mime_type", upload.mimeType)
            put("p_expires_at", upload.expiresAt?.let { JsonPrimitive(it) } ?: JsonNull)
            // The tenth argument of 0132. Sent always, including by a caller that has
            // not been taught it, because Postgres resolves an omitted defaulted
            // argument here and a stale client elsewhere — and those are two different
            // rows for one picture.
            put("p_purpose", purpose.wireValue)
        }

        val rpcOutcome = runCatching {
            supabase.rpcText("record_media_asset", rpcParams, requireAuth = true)
        }

        rpcOutcome.onSuccess { raw ->
            val id = parseAssetId(raw)
            if (!id.isNullOrBlank()) return id
        }

        val err = rpcOutcome.exceptionOrNull()
        if (err is SupabaseApiException && err.pgCode != "PGRST202" && err.pgCode != "42883") {
            throw err
        }

        val insertBody = buildJsonObject {
            put("owner_uid", ownerUid)
            put("provider", upload.provider)
            put("kind", upload.kind)
            put("url", upload.url)
            put("thumb_url", upload.thumbUrl)
            put("delete_token", upload.deleteToken)
            put("width", upload.width?.let { JsonPrimitive(it) } ?: JsonNull)
            put("height", upload.height?.let { JsonPrimitive(it) } ?: JsonNull)
            put("bytes", upload.bytes)
            put("mime_type", upload.mimeType)
            put("checksum", "")
            // Same column, same value, on the path that writes it directly because the
            // RPC call could not be resolved.
            put("purpose", purpose.wireValue)
        }
        val insertedRaw = supabase.postJson(
            table = "media_assets",
            body = insertBody,
            queryPairs = listOf("select" to "id"),
            prefer = "return=representation",
            requireAuth = true,
        )
        return parseAssetId(insertedRaw)
            ?: throw MediaUploadException("media.errors.recordFailed")
    }

    /**
     * One page of the member's own library.
     *
     * `purpose` is the shelf — a null asks for all of them — and `query` is the words
     * the function matches inside the page rather than after it, which is why a member
     * whose matching picture is the three-hundredth newest still finds it. Both halves
     * of the cursor travel together or not at all, because the function answers a half
     * cursor with 22023; and an empty page carries no cursor, so a list that keeps
     * asking for more cannot spin.
     *
     * A failure is thrown rather than turned into an empty shelf. "You have no covers"
     * and "your filter was refused" are different sentences to a member, and the second
     * one is the only reason a bad constant in this app is findable at all.
     */
    suspend fun listGallery(
        limit: Int = GALLERY_PAGE_SIZE,
        purpose: MediaPurpose? = null,
        query: String = "",
        cursor: BsdcGalleryCursor? = null,
    ): BsdcGalleryPage = withContext(Dispatchers.IO) {
        val params = buildJsonObject {
            put("p_limit", limit)
            put("p_purpose", purpose?.wireValue ?: "all")
            put("p_query", query)
            put("p_before", cursor?.before?.let { JsonPrimitive(it) } ?: JsonNull)
            put("p_before_id", cursor?.beforeId?.let { JsonPrimitive(it) } ?: JsonNull)
        }
        val raw = supabase.rpcText("my_gallery", params, requireAuth = true)
        // PostgREST answers an empty library with `[]`, and a host that answers with
        // nothing at all is the same page. A body that is present but unreadable is a
        // bug in this client, and it propagates instead of becoming "no pictures".
        val rows: List<BsdcGalleryImage> =
            if (raw.isBlank()) emptyList() else json.decodeFromString<List<BsdcGalleryImage>>(raw)
        val last = rows.lastOrNull()
        val next = if (last == null || last.createdAt.isEmpty() || last.id.isEmpty()) {
            null
        } else {
            BsdcGalleryCursor(before = last.createdAt, beforeId = last.id)
        }
        BsdcGalleryPage(items = rows, nextCursor = next)
    }

    private fun parseAssetId(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        if (trimmed.startsWith("\"")) {
            return trimmed.removeSurrounding("\"").takeIf { it.isNotBlank() }
        }
        val elem = runCatching { json.parseToJsonElement(trimmed) }.getOrNull() ?: return null
        val obj: JsonObject? = when (elem) {
            is JsonObject -> elem
            is JsonArray -> elem.jsonArray.firstOrNull()?.jsonObject
            is JsonPrimitive -> return elem.contentOrNull?.takeIf { it.isNotBlank() }
            else -> null
        }
        return obj?.get("id")?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
    }
}

class BsdcMediaRepository(
    private val context: Context,
    private val config: BsdcBackendConfig,
    private val okHttpClient: OkHttpClient,
    private val firebaseAuth: FirebaseAuth,
    private val bootstrapManager: DataAccessBootstrapManager,
    supabase: SupabaseRestClient,
) {
    companion object {
        /** Context-based cleanup avoids initializing the repository during account sign-out. */
        suspend fun clearOutboxImages(context: Context): Unit = withContext(Dispatchers.IO) {
            val directory = File(context.filesDir, "messenger_outbox")
            directory.listFiles()?.forEach { runCatching { it.delete() } }
            runCatching { directory.delete() }
            Unit
        }
    }

    /** The only directory whose generated picker copies may be deleted by outbox recovery. */
    val outboxDirectory: File
        get() = File(context.filesDir, "messenger_outbox")

    private val transport = ImgbbEdgeMediaTransport(config, okHttpClient, supabase)

    fun createImageLoader(maxCacheMb: Int = 150): ImageLoader {
        val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memoryInfo = ActivityManager.MemoryInfo().also { activityManager?.getMemoryInfo(it) }
        val deviceMemory = MediaCachePolicy.DeviceMemory(
            totalMemBytes = memoryInfo?.totalMem,
            memoryClassMb = activityManager?.memoryClass ?: 256,
            lowRam = activityManager?.isLowRamDevice == true,
        )
        val boundedMb = MediaCachePolicy.diskCacheMb(maxCacheMb, deviceMemory)
        val boundedBytes = boundedMb.toLong() * 1024L * 1024L
        val siteBase = config.siteUrl.trim().trimEnd('/')
        val canonicalBase = BsdcHosts.SITE_ORIGIN.trimEnd('/')
        val guardedOkHttp = okHttpClient.newBuilder()
            .addInterceptor { chain ->
                val orig = chain.request()
                val url = orig.url.toString()
                val isEdgeProxy = (siteBase.isNotEmpty() && url.startsWith("$siteBase/media/i")) ||
                    url.startsWith("$canonicalBase/media/i")
                if (!ImgbbUrlAllowlist.isAllowedImageUrl(url) && !isEdgeProxy) {
                    throw IOException("Blocked non-allowlisted image host: ${orig.url.host}")
                }
                val withHeaders = orig.newBuilder()
                    .header("Accept", "image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8")
                    .header("User-Agent", "BSDC-Android/1.0")
                    .build()
                chain.proceed(withHeaders)
            }
            .build()

        return ImageLoader.Builder(context)
            .components {
                add(OkHttpNetworkFetcherFactory(callFactory = { guardedOkHttp }))
            }
            .memoryCache {
                MemoryCache.Builder()
                    .maxSizePercent(context, MediaCachePolicy.memoryCachePercent(deviceMemory))
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(File(context.cacheDir, "bsdc_image_cache").toOkioPath())
                    .maxSizeBytes(boundedBytes)
                    .build()
            }
            .crossfade(160)
            .build()
    }

    /**
     * The member's library, for a screen that lets them reuse a picture instead of
     * taking it again. The app's own half of the shelf the web's picker shows.
     */
    suspend fun myGallery(
        limit: Int = GALLERY_PAGE_SIZE,
        purpose: MediaPurpose? = null,
        query: String = "",
        cursor: BsdcGalleryCursor? = null,
    ): BsdcGalleryPage = transport.listGallery(
        limit = limit,
        purpose = purpose,
        query = query,
        cursor = cursor,
    )

    /** Copy a picker URI into app-private storage before it is committed to the durable outbox. */
    suspend fun persistImageForOutbox(uri: Uri): String = withContext(Dispatchers.IO) {
        val bytes = try {
            context.contentResolver.openInputStream(uri)?.use {
                ImageByteStreams.readBounded(it, ImageSignatureInspector.MAX_IMAGE_BYTES)
            } ?: throw MediaUploadException("media.errors.empty", "Unable to open selected image")
        } catch (err: IOException) {
            throw MediaUploadException("media.errors.tooLarge", err.message ?: "Image is too large")
        }
        if (bytes.isEmpty()) throw MediaUploadException("media.errors.empty")
        if (!ImageSignatureInspector.looksLikeImageBytes(bytes)) {
            throw MediaUploadException("media.errors.unsupported")
        }

        val directory = outboxDirectory.apply { mkdirs() }
        val target = File(directory, "${UUID.randomUUID()}.img")
        try {
            target.writeBytes(bytes)
        } catch (err: Throwable) {
            runCatching { target.delete() }
            throw err
        }
        Uri.fromFile(target).toString()
    }

    suspend fun uploadImageUri(
        uri: Uri,
        purpose: MediaPurpose,
        onProgress: (Int) -> Unit = {},
    ): MediaUploadResult = withContext(Dispatchers.IO) {
        val rawBytes = try {
            context.contentResolver.openInputStream(uri)?.use {
                ImageByteStreams.readBounded(it, ImageSignatureInspector.MAX_IMAGE_BYTES)
            } ?: throw MediaUploadException("media.errors.empty", "Unable to open selected image")
        } catch (err: IOException) {
            throw MediaUploadException("media.errors.tooLarge", err.message ?: "Image is too large")
        }

        val fileName = uri.lastPathSegment?.substringAfterLast('/') ?: "bsdc_image.webp"
        uploadRawBytes(
            rawBytes = rawBytes,
            fileName = fileName,
            purpose = purpose,
            onProgress = onProgress,
        )
    }

    suspend fun uploadRawBytes(
        rawBytes: ByteArray,
        fileName: String,
        purpose: MediaPurpose,
        onProgress: (Int) -> Unit = {},
    ): MediaUploadResult = withContext(Dispatchers.IO) {
        if (rawBytes.isEmpty()) throw MediaUploadException("media.errors.empty")
        if (rawBytes.size > ImageSignatureInspector.MAX_IMAGE_BYTES) {
            throw MediaUploadException("media.errors.tooLarge")
        }
        if (!ImageSignatureInspector.looksLikeImageBytes(rawBytes)) {
            throw MediaUploadException("media.errors.unsupported")
        }

        val user = firebaseAuth.currentUser
            ?: throw MediaUploadException("media.errors.signInRequired")
        val (idToken, _) = bootstrapManager.ensureDataAccess(user)

        val transcoded = ImageResizeTranscoder.transcodeForPurpose(rawBytes, fileName, purpose)
        val edgeUpload = try {
            transport.uploadToEdge(
                idToken = idToken,
                bytes = transcoded.bytes,
                fileName = transcoded.fileName,
                mimeType = transcoded.mimeType,
                purpose = purpose,
                onProgress = onProgress,
            )
        } catch (err: MediaUploadException) {
            if (err.errorKey != "media.errors.signInRequired") throw err
            val (refreshedToken, _) = bootstrapManager.ensureDataAccess(user, forceRefresh = true)
            transport.uploadToEdge(
                idToken = refreshedToken,
                bytes = transcoded.bytes,
                fileName = transcoded.fileName,
                mimeType = transcoded.mimeType,
                purpose = purpose,
                onProgress = onProgress,
            )
        }
        val assetId = transport.recordMediaAsset(user.uid, edgeUpload, purpose)
        edgeUpload.copy(assetId = assetId)
    }
}

private class ProgressBytesRequestBody(
    private val data: ByteArray,
    private val mediaType: okhttp3.MediaType,
    private val onProgress: (Int) -> Unit,
) : RequestBody() {
    override fun contentType(): okhttp3.MediaType = mediaType
    override fun contentLength(): Long = data.size.toLong()

    override fun writeTo(sink: BufferedSink) {
        val chunkSize = 8192
        var offset = 0
        var lastPct = -1
        while (offset < data.size) {
            val count = minOf(chunkSize, data.size - offset)
            sink.write(data, offset, count)
            offset += count
            val pct = ((offset * 100L) / data.size.coerceAtLeast(1)).toInt().coerceIn(0, 100)
            if (pct != lastPct) {
                lastPct = pct
                onProgress(pct)
            }
        }
    }
}
