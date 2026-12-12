package bd.info.undal.app.net

import java.io.IOException
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.serializer

/**
 * The HTTP client, and the shape of every failure the app can have.
 *
 * Three decisions, each of which is a bug avoided:
 *
 *  1. **The token is never passed to the API object.** It is a suspend provider, read
 *     at request time, so a refresh that lands between two calls is picked up by the
 *     second one. A token captured in a constructor is a token that expires while the
 *     app is open.
 *  2. **The error envelope is parsed, not string-matched.** Workers answer
 *     `{ error: { code, message } }`; the app switches on `code`, because a message is
 *     for a human and a code is for the retry policy.
 *  3. **A 401 is surfaced as [ApiError.Unauthorized]** so one place — not forty call
 *     sites — decides that the session is over.
 *
 * The four verbs are `inline` for the call site (`client.get<T>(path)`), and everything
 * they touch is `@PublishedApi internal`. That is not decoration: an inline body cannot
 * read a `private` member, so the alternative would be passing a serializer by hand at
 * every call site — exactly where a wrong one gets passed.
 *
 * **The engine is a parameter, not a field.** `ApiClient` is built with a [Transport]
 * rather than an `OkHttpClient`, so the app can be moved from OkHttp to Okronet (OkHttp's
 * engine behind Cronet, over HTTP/3) without touching this file — the whole of that change
 * is a different [Transport] in `AppContainer`. R31 did that refactor; the three verbs and
 * every failure category above are unchanged, which is the evidence it was a refactor.
 */
interface TokenProvider {
    suspend fun idToken(forceRefresh: Boolean = false): String
}

/** What went wrong, in the only four categories that change what the UI does. */
sealed interface ApiError {

    /** 401/403: the session is over, or this role may not do this. */
    data class Unauthorized(val code: String, val message: String) : ApiError

    /**
     * Any 4xx the screen has copy for: `422 BUSINESS_RULE`, `409 CONFLICT`.
     *
     * [reason] is the refusal's own name when the Worker sent one, read from the envelope's
     * `fields` array (`{ path: "reason", message: "RUN_SHEET_OUT_OF_SEQUENCE" }`). A screen
     * switches on it rather than on [message], because [message] is a sentence written for a
     * human and somebody will eventually improve it — and a `when` over a sentence breaks the
     * day they do. Defaulted to null so every existing construction site still compiles: most
     * refusals have no reason code, and only the ones that do can be switched on.
     */
    data class Refused(
        val status: Int,
        val code: String,
        val message: String,
        val reason: String? = null,
    ) : ApiError

    /** 5xx or an unreadable body. Worth retrying, and the UI says "checking…". */
    data class Transient(val status: Int?, val cause: String) : ApiError

    /** The device is offline. Distinct from [Transient]: the banner copy differs. */
    data class Offline(val cause: String) : ApiError
}

/** A result that is either a value or an [ApiError]. No exceptions cross the client. */
sealed interface ApiResult<out T> {
    data class Ok<T>(val value: T) : ApiResult<T>
    data class Err(val error: ApiError) : ApiResult<Nothing>

    fun <R> map(transform: (T) -> R): ApiResult<R> = when (this) {
        is Ok -> Ok(transform(value))
        is Err -> this
    }
}

fun <T> ApiResult<T>.valueOrNull(): T? = (this as? ApiResult.Ok)?.value

class ApiClient(
    private val baseUrl: String,
    private val tokens: TokenProvider,
    private val transport: Transport = OkHttpTransport(),
) {
    @PublishedApi
    internal val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }

    suspend inline fun <reified T> get(path: String): ApiResult<T> =
        execute(build("GET", path, null), serializer<T>())

    suspend inline fun <reified Req, reified Res> post(path: String, payload: Req): ApiResult<Res> =
        execute(
            build("POST", path, json.encodeToString(serializer<Req>(), payload)),
            serializer<Res>(),
        )

    /**
     * A POST with no body.
     *
     * An empty body with no `Content-Type` is the shape a Worker route that reads no
     * body expects; sending `"null"` as JSON would be a body the server has to reject.
     */
    suspend inline fun <reified Res> postEmpty(path: String): ApiResult<Res> =
        execute(build("POST", path, null), serializer<Res>())

    /**
     * PATCH, with a body.
     *
     * The vendor app's menu toggle is a `PATCH` of one field — a partial update, not a
     * replace — so the method has to be `PATCH` and not `PUT`; the Worker validates a
     * partial draft and would reject a full one that omitted a required field.
     */
    suspend inline fun <reified Req, reified Res> patch(path: String, payload: Req): ApiResult<Res> =
        execute(
            build("PATCH", path, json.encodeToString(serializer<Req>(), payload)),
            serializer<Res>(),
        )

    /**
     * PUT, with a body.
     *
     * The cart's write is `PUT /cart/items` with `{itemId, qty}` and it **replaces** the
     * line's quantity rather than adding to it. That distinction matters on a handset:
     * a customer tapping `+` three times and retrying a failed request must not end up
     * with six of something, which an `add`-style POST would give them.
     */
    suspend inline fun <reified Req, reified Res> put(path: String, payload: Req): ApiResult<Res> =
        execute(
            build("PUT", path, json.encodeToString(serializer<Req>(), payload)),
            serializer<Res>(),
        )

    suspend inline fun <reified Res> delete(path: String): ApiResult<Res> =
        execute(build("DELETE", path, null), serializer<Res>())

    /**
     * Build the request *without* the token.
     *
     * The bearer header is added in [execute], after awaiting the provider, because a
     * suspend call cannot happen inside this synchronous builder chain. The `body == null`
     * case is a verb with no body at all (GET, DELETE); `body == ""` is a POST with an
     * empty body, which is what a route that reads nothing expects — sending `null` as
     * JSON there is a body the server has to reject.
     */
    @PublishedApi
    internal fun build(method: String, path: String, body: String?): WireRequest {
        val headers = buildMap {
            put("Accept", "application/json")
            if (body != null && body.isNotEmpty()) put("Content-Type", "application/json")
        }
        return WireRequest(
            method = method,
            url = baseUrl.trimEnd('/') + path,
            headers = headers,
            // A `null` body is no body; an empty string is a zero-length body. OkHttp
            // distinguishes them and so does this.
            body = body?.toByteArray(),
        )
    }

    @PublishedApi
    internal suspend fun <T> execute(
        request: WireRequest,
        deserializer: DeserializationStrategy<T>,
    ): ApiResult<T> {
        val token = try {
            tokens.idToken()
        } catch (io: IOException) {
            return ApiResult.Err(ApiError.Offline(io.message ?: "no network"))
        }

        val authorized = withToken(request, token)

        return try {
            val response = transport.call(authorized).execute()
            when {
                response.code in 200..299 -> decode(response.body, deserializer)
                response.code == 401 || response.code == 403 -> {
                    // One forced refresh, then give up: an expired ID token is the common
                    // case and the SDK renews it silently.
                    val refreshed = runCatching { tokens.idToken(forceRefresh = true) }.getOrNull()
                    if (refreshed != null) {
                        retry(request, refreshed, deserializer)
                    } else {
                        ApiResult.Err(envelope(response.code, response.body))
                    }
                }
                response.code in 400..499 -> ApiResult.Err(envelope(response.code, response.body))
                else -> ApiResult.Err(ApiError.Transient(response.code, response.body.take(200)))
            }
        } catch (io: IOException) {
            ApiResult.Err(ApiError.Offline(io.message ?: "no network"))
        }
    }

    /**
     * A copy of [request] with the bearer header set.
     *
     * `map + merge` rather than `map + (…)` because a header map with two `Authorization`
     * entries is a request the edge rejects as ambiguous, and `+` on a `Map<String, String>`
     * replaces — which is right, but only by accident of type. Stated so it stays right if
     * the type ever becomes multi-valued.
     */
    private fun withToken(request: WireRequest, token: String): WireRequest {
        val headers = request.headers.toMutableMap()
        headers["Authorization"] = "Bearer $token"
        return request.copy(headers = headers)
    }

    private fun <T> retry(
        request: WireRequest,
        token: String,
        deserializer: DeserializationStrategy<T>,
    ): ApiResult<T> = try {
        val response = transport.call(withToken(request, token)).execute()
        if (response.code in 200..299) {
            decode(response.body, deserializer)
        } else {
            ApiResult.Err(envelope(response.code, response.body))
        }
    } catch (io: IOException) {
        ApiResult.Err(ApiError.Offline(io.message ?: "no network"))
    }

    private fun <T> decode(body: String, deserializer: DeserializationStrategy<T>): ApiResult<T> =
        try {
            ApiResult.Ok(json.decodeFromString(deserializer, body))
        } catch (parse: SerializationException) {
            // A response we cannot read is a contract break, not an offline error — the
            // retry policy differs, so the classification must too.
            ApiResult.Err(ApiError.Transient(null, "unreadable response: ${parse.message?.take(120)}"))
        }

    /**
     * The Workers' error envelope: `{ error: { code, message, fields? } }`.
     *
     * Falls back to a status-derived code when the body is not the envelope (a proxy
     * page, an HTML 502). A screen is never handed an empty string as the reason
     * something failed.
     *
     * `fields` is read for the one entry whose `path` is `reason`, which is how a Worker
     * hands a screen a machine-readable refusal name beside the sentence.
     */
    private fun envelope(status: Int, body: String): ApiError {
        val parsed = runCatching {
            json.parseToJsonElement(body).jsonObject["error"]?.jsonObject
        }.getOrNull()

        val code = parsed?.get("code")?.jsonPrimitive?.contentOrNullSafe()
            ?: if (status == 401 || status == 403) "UNAUTHORIZED" else "HTTP_$status"
        val message = parsed?.get("message")?.jsonPrimitive?.contentOrNullSafe()
            ?: "the platform refused this request ($status)"
        val reason = runCatching {
            parsed?.get("fields")?.jsonArray
                ?.firstOrNull { it.jsonObject["path"]?.jsonPrimitive?.contentOrNullSafe() == "reason" }
                ?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNullSafe()
        }.getOrNull()

        return if (status == 401 || status == 403) {
            ApiError.Unauthorized(code, message)
        } else {
            ApiError.Refused(status, code, message, reason)
        }
    }

    companion object {
        /**
         * The client the app builds by default.
         *
         * Kept as a companion factory so `AppContainer` has one line to change when the
         * engine moves to Cronet, and so a test can construct an `ApiClient` with the
         * three arguments it actually cares about.
         */
        fun defaultTransport(): Transport = OkHttpTransport(OkHttpTransport.defaultClient())
    }
}

/** `contentOrNull` without the experimental opt-in some Kotlin versions require. */
@PublishedApi
internal fun kotlinx.serialization.json.JsonPrimitive.contentOrNullSafe(): String? =
    runCatching { content }.getOrNull()?.takeIf { it.isNotBlank() && !it.startsWith("json") }

/** Convenience for a caller that only needs one string field of an envelope. */
@PublishedApi
internal fun JsonObject.string(key: String): String? =
    get(key)?.jsonPrimitive?.contentOrNullSafe()
