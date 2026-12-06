package bd.info.undal.app.net

import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.Headers.Companion.toHeaders
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * The transport the app uses today: OkHttp.
 *
 * Two things here are not boilerplate and are the reason this lives in its own file.
 *
 * **The timeouts are chosen for the network the app is actually used on.** A 10 s connect
 * timeout is generous on purpose: a rider on a 3G handover in traffic would otherwise see
 * "checking…" become a failure while the request was still recoverable. A 20 s read
 * timeout is shorter than the Workers' own 25 s ceiling, so the client gives up before the
 * edge does and the retry starts while the user is still looking at the screen.
 *
 * **The response body is read inside the transport.** `CallHandle.execute` takes no
 * `close()`, which means it must not hand the caller a stream that a forgotten `use {}`
 * would leak. Reading the body to a string first is what makes a leaked connection
 * impossible: there is no open resource to leak.
 */
class OkHttpTransport(
    private val client: OkHttpClient = shared,
) : Transport {

    override fun call(request: WireRequest): CallHandle {
        val body = when {
            request.body != null -> request.body.toRequestBody(JSON_MEDIA)
            request.method == "POST" || request.method == "PUT" || request.method == "PATCH" ->
                ByteArray(0).toRequestBody(null)
            else -> null
        }
        val built = Request.Builder()
            .url(request.url)
            .apply {
                for ((name, value) in request.headers) header(name, value)
            }
            .apply {
                // `method(method, null)` is not the same as `GET`: OkHttp rejects a body on
                // GET with a body, and a DELETE with an empty body is legal, so the null
                // path is the correct one for both.
                method(request.method, body)
            }
            .build()

        val call = client.newCall(built)
        return object : CallHandle {
            override fun execute(): WireResponse {
                call.execute().use { response ->
                    val text = response.body?.string().orEmpty()
                    return WireResponse(
                        code = response.code,
                        body = text,
                        headers = response.headers.toMap(),
                    )
                }
            }

            override fun cancel() {
                call.cancel()
            }
        }
    }

    private fun okhttp3.Headers.toMap(): Map<String, List<String>> =
        names().associateWith { name -> values(name) }

    companion object {
        private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()

        /**
         * A client tuned for a Dhaka mobile network, not a fibre office.
         *
         * `retryOnConnectionFailure` is on because a dropped connection mid-request is a
         * normal event here, and a fresh connection usually succeeds where the old one
         * failed. The client does **not** retry a 5xx: that decision belongs to the
         * ViewModel, which knows whether the user is looking at the screen.
         */
        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()

        /**
         * One client per process.
         *
         * Each `OkHttpClient` owns a connection pool and a dispatcher thread pool. A
         * client per `ApiClient` would mean the customer app's two clients maintain two
         * pools and two idle thread sets against one host — and on a 2 GB Android Go
         * handset, which is most of the market this platform serves, that is memory spent
         * on nothing. `lazy` is also what makes the first HTTPS handshake's TLS session
         * cache shared between the two clients, which is the difference between one
         * handshake and two at cold start.
         */
        val shared: OkHttpClient by lazy { defaultClient() }
    }
}

/**
 * A transport that never touches the network, for tests.
 *
 * It lives in `main` rather than in a test source set because the *flavours'* tests in
 * `:app` need it and `:data`'s test fixtures do not reach them. It is not a fake of the
 * platform — it is a fake of the *wire*, which is the boundary being tested: a test says
 * "when the Worker answers 409 with this envelope, this ViewModel does that", and the
 * thing that must be real is the ViewModel.
 *
 * Every call is recorded, so a test can assert the request as well as the response — the
 * bearer header, the path, the body — which is how the auth retry is proved without an
 * HTTP server.
 */
class ReplayTransport(
    private val responder: (WireRequest) -> TransportResult<WireResponse>,
) : Transport {

    /** Every request this transport has been asked to send, in order. */
    val requests: MutableList<WireRequest> = mutableListOf()

    override fun call(request: WireRequest): CallHandle {
        requests.add(request)
        val result = responder(request)
        return object : CallHandle {
            override fun execute(): WireResponse = when (result) {
                is TransportResult.Ok -> result.value
                is TransportResult.Failed -> throw IOException(result.cause)
            }

            override fun cancel() = Unit
        }
    }
}

/** A transport whose every call fails as if the device were offline. */
fun offlineTransport(cause: String = "no network"): Transport =
    ReplayTransport { TransportResult.Failed(cause) }
