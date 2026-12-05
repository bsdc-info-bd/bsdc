package bd.info.undal.app.customer.data

import bd.info.undal.app.customer.chat.InboxEntry
import bd.info.undal.app.customer.chat.QuickReply
import bd.info.undal.app.customer.chat.ReadResult
import bd.info.undal.app.customer.chat.SendMessageRequest
import bd.info.undal.app.customer.chat.SendMessageResult
import bd.info.undal.app.customer.chat.ThreadViewDto
import bd.info.undal.app.customer.chat.UnreadView
import bd.info.undal.app.customer.substitution.SubstitutionAnswerDto
import bd.info.undal.app.customer.substitution.SubstitutionAnswerRequest
import bd.info.undal.app.customer.substitution.SubstitutionsView
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult

/**
 * R44 — the order thread, as the customer app calls it.
 *
 * Split out of `CustomerApi.kt` because the console's rule applies here too: one surface,
 * one file, and a change to the thread should not touch the shopping contract. The methods
 * are declared on `CustomerApiContract` itself (an interface cannot be extended across
 * files in Kotlin), so this file holds the *implementation*: an extension that gives
 * `CustomerApi` the six thread calls over the dispatch worker.
 *
 * ### The dispatch client
 *
 * The thread lives on the dispatch worker (0191's functions, R44's routes) because the
 * rider is the person most often mid-thread and it is the worker the rider app already
 * talks to. `CustomerApi` therefore holds a third client; it defaults to `core` so an
 * existing construction site compiles, and `AppContainer` passes the real dispatch origin.
 */
class CustomerThreadApi(
    private val dispatch: ApiClient,
) {
    suspend fun thread(orderId: String): ApiResult<ThreadViewDto> =
        dispatch.get("/v1/orders/$orderId/messages")

    suspend fun say(
        orderId: String,
        body: String,
        clientToken: String,
        quickKey: String? = null,
    ): ApiResult<SendMessageResult> =
        dispatch.post(
            "/v1/orders/$orderId/messages",
            SendMessageRequest(body = body, quickKey = quickKey, clientToken = clientToken),
        )

    suspend fun threads(): ApiResult<List<InboxEntry>> =
        when (val result = dispatch.get<bd.info.undal.app.customer.chat.InboxView>("/v1/messages")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.conversations)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }

    suspend fun unreadMessages(): ApiResult<Int> =
        when (val result = dispatch.get<UnreadView>("/v1/messages/unread")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.unread)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }

    suspend fun quickReplies(): ApiResult<List<QuickReply>> =
        when (
            val result = dispatch.get<bd.info.undal.app.customer.chat.QuickRepliesView>(
                "/v1/messages/quick-replies?role=customer",
            )
        ) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.lines)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }

    suspend fun markThreadRead(orderId: String): ApiResult<Int> =
        when (val result = dispatch.postEmpty<ReadResult>("/v1/orders/$orderId/messages/read")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.marked)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }
}


/**
 * R44's substitution calls, as an extension of the same idea.
 *
 * Written as a value class over the core client rather than three more methods on
 * `CustomerApi`: the offers are an order fact and live on `core`, where the thread lives
 * on `dispatch`, and keeping the two origins in two objects is what stops a base URL
 * being passed to the wrong call.
 */
class CustomerSubstitutionApi(
    private val core: ApiClient,
) {
    suspend fun substitutions(orderId: String): ApiResult<SubstitutionsView> =
        core.get("/v1/orders/$orderId/substitutions")

    suspend fun accept(offerId: String, note: String? = null): ApiResult<SubstitutionAnswerDto> =
        core.post(
            "/v1/substitutions/$offerId/accept",
            SubstitutionAnswerRequest(note = note),
        )

    suspend fun decline(offerId: String, note: String? = null): ApiResult<SubstitutionAnswerDto> =
        core.post(
            "/v1/substitutions/$offerId/decline",
            SubstitutionAnswerRequest(note = note),
        )
}
