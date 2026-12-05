package bd.info.undal.app.net

import java.io.IOException

/**
 * What a request needs from a transport, and nothing else.
 *
 * The app talks to OkHttp today. It will talk to Okronet — OkHttp's engine backed by Cronet
 * over HTTP/3 — when the Android flavour can carry the native library, and to a replay
 * transport in tests. All three are the same three calls, so the client depends on this
 * interface rather than on `OkHttpClient` directly, and swapping the engine is a change in
 * one factory instead of in forty call sites.
 *
 * The interface is deliberately **synchronous**. `ApiClient.execute` is a suspend function
 * that runs the call on OkHttp's dispatcher thread and resumes; that is the same thread
 * behaviour `Call.execute()` has always had, and an asynchronous interface here would force
 * every caller to await a future whose completion the coroutine machinery already handles.
 * The one thing an async interface would buy — cancellation — is handled in
 * [CallHandle.cancel], which the ViewModels call when a screen goes away.
 */
interface Transport {
    fun call(request: WireRequest): CallHandle
}

/**
 * A request, in the shape the transport needs.
 *
 * Not `okhttp3.Request`: `:data` may not expose an OkHttp type on its public surface,
 * because `:ui` and `:app` would then compile against it and the day the engine changes is
 * the day every screen has to change too. The mapping happens inside the OkHttp transport.
 */
data class WireRequest(
    val method: String,
    val url: String,
    val headers: Map<String, String>,
    val body: ByteArray?,
)

/**
 * A response, already read.
 *
 * `code` is nullable because a transport that failed to connect has no status: an offline
 * device and a 503 are different, and the retry policy differs.
 */
data class WireResponse(
    val code: Int,
    val body: String,
    val headers: Map<String, List<String>>,
)

/**
 * One in-flight call.
 *
 * `execute()` throws [IOException] for anything the transport could not deliver — that is
 * the only exception the client catches, and it is what becomes `ApiError.Offline`. Any
 * other exception is a bug in the transport and is allowed to escape rather than be
 * silently turned into "no network".
 */
interface CallHandle {
    @Throws(IOException::class)
    fun execute(): WireResponse
    fun cancel()
}

/**
 * An outcome that may be a failure, without an exception.
 *
 * Kotlin has `Result<T>` in the standard library, but it is not serialisable and its
 * `failure` is a `Throwable`, which forces a caller to remember whether a `NetworkError`
 * among them should retry. This type names the two cases, and `ApiResult` names the four.
 */
sealed interface TransportResult<out T> {
    data class Ok<T>(val value: T) : TransportResult<T>
    data class Failed(val cause: String) : TransportResult<Nothing>
}
