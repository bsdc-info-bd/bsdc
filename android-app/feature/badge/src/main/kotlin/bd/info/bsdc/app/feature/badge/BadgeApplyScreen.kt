package bd.info.bsdc.app.feature.badge

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcFormChoice
import bd.info.bsdc.app.core.designsystem.BsdcFormChoiceRow
import bd.info.bsdc.app.core.designsystem.BsdcFormSection
import bd.info.bsdc.app.core.designsystem.BsdcFormText
import bd.info.bsdc.app.core.designsystem.BsdcInfoPill
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import kotlinx.coroutines.launch

/**
 * Sending a payment proof for review.
 *
 * The same screen renews: approving extends from the current expiry rather than
 * from today, so a renewal is the identical purchase, and the projection below
 * the ladder is the promise the database keeps. Quoting a date here that the
 * approval would not honour is the one way this screen could mislead somebody
 * about money, which is why it comes from [BadgePolicy.renewalEndsOn] and not
 * from arithmetic written beside it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BadgeApplyScreen(
    repository: BadgeRepository,
    viewerUid: String?,
    language: AppLanguage,
    initialPlanId: String,
    onBack: () -> Unit,
    onSubmitted: () -> Unit,
    onSignInRequired: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val s = badgeStrings(language)
    val signedIn = !viewerUid.isNullOrBlank()
    val scope = rememberCoroutineScope()

    var plans by remember { mutableStateOf<List<BadgePlanDto>>(emptyList()) }
    var instructions by remember { mutableStateOf<BadgeInstructionsDto?>(null) }
    var form by remember { mutableStateOf(BadgeApplyForm()) }
    var fieldErrors by remember { mutableStateOf<Map<BadgePolicy.Field, String>>(emptyMap()) }
    var serverError by remember { mutableStateOf<String?>(null) }
    var receipt by remember { mutableStateOf<BadgeSubmitResultDto?>(null) }
    var loading by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }

    LaunchedEffect(viewerUid) {
        if (!signedIn) return@LaunchedEffect
        loading = true
        repository.fetchPlans()
            .onSuccess { loaded ->
                plans = BadgePolicy.sortedPlans(loaded)
                // A rung chosen before arriving is honoured only if it is still
                // on offer; otherwise the member chooses, rather than the form
                // silently substituting a different price.
                val wanted = initialPlanId.trim()
                if (wanted.isNotEmpty() && form.planId.isEmpty() && plans.any { it.id == wanted }) {
                    form = form.copy(planId = wanted)
                }
            }
        repository.fetchInstructions().onSuccess { instructions = it }
        loading = false
    }

    fun issue(field: BadgePolicy.Field): String =
        fieldErrors[field]?.let { BadgeFormLogic.fieldError(it, language) }.orEmpty()

    val chosen = plans.firstOrNull { it.id == form.planId }
    val info = instructions
    val pending = info?.has_pending_request == true
    val bikash = info?.bikash_number?.trim().orEmpty()

    // What this purchase would be worth, from the two timestamps the server
    // wrote. Empty while nothing is chosen or cover has already lapsed, because
    // a first purchase has nothing to extend from — and quoting a date the
    // approval would not honour is the one way this screen could mislead
    // somebody about money.
    val projectedEnd = BadgeFormLogic.projectedCoverEnd(info, chosen?.months, language)

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = null)
                    }
                },
                title = { Text(s.applyTitle) },
            )
        },
    ) { padding ->
        if (!signedIn) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .padding(24.dp),
                verticalArrangement = Arrangement.Center,
            ) {
                BsdcEmptyState(
                    icon = Icons.Rounded.VerifiedUser,
                    title = s.signInForStatus,
                    subtitle = s.signInForStatusBody,
                )
                BsdcButton(
                    label = s.signInToApply,
                    onClick = onSignInRequired,
                    modifier = Modifier.padding(top = 12.dp),
                )
            }
            return@Scaffold
        }

        val done = receipt
        if (done != null) {
            // The receipt, and nothing else. A form left on screen behind a
            // success message invites a second submission for one payment.
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .padding(20.dp),
                verticalArrangement = Arrangement.Center,
            ) {
                BsdcStatusBanner(
                    title = s.receiptTitle,
                    body = s.receiptBody(
                        BadgePolicy.taka(done.amount_poisha, language),
                        done.months,
                    ),
                    tone = BsdcTone.OK,
                )
                BsdcButton(
                    label = s.receiptDone,
                    onClick = onSubmitted,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 16.dp),
                )
            }
            return@Scaffold
        }

        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                BsdcInfoPill(text = s.applyIntro, tone = BsdcTone.INFO)
            }

            if (pending) {
                item {
                    BsdcStatusBanner(
                        title = s.pendingReview,
                        body = s.pendingBody,
                        tone = BsdcTone.WARN,
                    )
                }
            }

            serverError?.let { message ->
                item {
                    BsdcStatusBanner(
                        title = s.loadFailed,
                        body = message,
                        tone = BsdcTone.BAD,
                    )
                }
            }

            if (fieldErrors.isNotEmpty()) {
                item {
                    BsdcStatusBanner(
                        title = s.errorsTitle,
                        body = s.firstFix,
                        tone = BsdcTone.BAD,
                    )
                }
            }

            item {
                BsdcFormSection(title = s.planSection, subtitle = s.plansSubtitle) {
                    BsdcFormChoiceRow(
                        label = s.planSection,
                        options = plans.map { plan ->
                            BsdcFormChoice(
                                value = plan.id,
                                label = "${BadgePolicy.planLabel(plan, language)} · " +
                                    BadgePolicy.taka(plan.price_poisha, language),
                            )
                        },
                        selected = form.planId,
                        onChange = { form = form.copy(planId = it) },
                        error = issue(BadgePolicy.Field.PLAN),
                        enabled = !sending,
                    )
                    if (chosen != null) {
                        BsdcInfoPill(
                            text = if (projectedEnd.isBlank()) {
                                s.monthsOfCover(chosen.months)
                            } else {
                                s.coverProgressLabel(projectedEnd)
                            },
                            tone = if (projectedEnd.isBlank()) BsdcTone.NEUTRAL else BsdcTone.OK,
                            modifier = Modifier.padding(top = 8.dp),
                        )
                    }
                }
            }

            item {
                BsdcFormSection(title = s.paymentSection, subtitle = paymentSubtitle(s, bikash, chosen, language)) {
                    if (bikash.isBlank()) {
                        BsdcStatusBanner(
                            title = s.bikashNumberLabel,
                            body = s.bikashNumberMissing,
                            tone = BsdcTone.WARN,
                        )
                    } else {
                        BsdcFormText(
                            label = s.bikashNumberLabel,
                            value = bikash,
                            onValueChange = { },
                            enabled = false,
                            keyboardType = KeyboardType.Phone,
                        )
                    }
                    BsdcFormText(
                        label = s.senderLabel,
                        value = form.senderNumber,
                        onValueChange = { form = form.copy(senderNumber = it) },
                        hint = if (form.senderNumber.isBlank()) {
                            ""
                        } else {
                            s.senderHint(BadgePolicy.mobileStoredAs(form.senderNumber))
                        },
                        error = issue(BadgePolicy.Field.SENDER),
                        keyboardType = KeyboardType.Phone,
                        enabled = !sending,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    BsdcFormText(
                        label = s.holderLabel,
                        value = form.accountHolder,
                        onValueChange = { form = form.copy(accountHolder = it) },
                        error = issue(BadgePolicy.Field.ACCOUNT_HOLDER),
                        enabled = !sending,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    BsdcFormText(
                        label = s.txnLabel,
                        value = form.txnId,
                        onValueChange = { form = form.copy(txnId = it) },
                        hint = s.txnHint,
                        error = issue(BadgePolicy.Field.TXN),
                        enabled = !sending,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
            }

            item {
                BsdcFormSection(title = s.identitySection, subtitle = s.identityNote) {
                    BsdcFormText(
                        label = s.fullNameLabel,
                        value = form.fullName,
                        onValueChange = { form = form.copy(fullName = it) },
                        error = issue(BadgePolicy.Field.FULL_NAME),
                        enabled = !sending,
                    )
                    BsdcFormText(
                        label = s.nidLabel,
                        value = form.nidNumber,
                        onValueChange = { form = form.copy(nidNumber = it) },
                        hint = s.nidHint,
                        error = issue(BadgePolicy.Field.NID),
                        keyboardType = KeyboardType.Number,
                        enabled = !sending,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    BsdcFormText(
                        label = s.dobLabel,
                        value = form.dateOfBirth,
                        onValueChange = { form = form.copy(dateOfBirth = it) },
                        hint = s.dobHint,
                        error = issue(BadgePolicy.Field.DATE_OF_BIRTH),
                        imeAction = ImeAction.Next,
                        enabled = !sending,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    BsdcFormText(
                        label = s.phoneLabel,
                        value = form.phoneNumber,
                        onValueChange = { form = form.copy(phoneNumber = it) },
                        error = issue(BadgePolicy.Field.PHONE),
                        keyboardType = KeyboardType.Phone,
                        enabled = !sending,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    BsdcFormText(
                        label = s.addressLabel,
                        value = form.address,
                        onValueChange = { form = form.copy(address = it) },
                        error = issue(BadgePolicy.Field.ADDRESS),
                        singleLine = false,
                        minLines = 2,
                        maxLines = 4,
                        enabled = !sending,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    BsdcFormText(
                        label = s.occupationLabel,
                        value = form.occupation,
                        onValueChange = { form = form.copy(occupation = it) },
                        error = issue(BadgePolicy.Field.OCCUPATION),
                        enabled = !sending,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    BsdcFormText(
                        label = s.noteLabel,
                        value = form.noteToReviewer,
                        onValueChange = { form = form.copy(noteToReviewer = it) },
                        hint = s.noteHint,
                        error = issue(BadgePolicy.Field.NOTE),
                        singleLine = false,
                        minLines = 2,
                        maxLines = 6,
                        imeAction = ImeAction.Done,
                        enabled = !sending,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    BsdcInfoPill(
                        text = s.documentsOptional,
                        tone = BsdcTone.NEUTRAL,
                        modifier = Modifier.padding(top = 10.dp),
                    )
                }
            }

            item {
                BsdcButton(
                    label = if (sending) s.submitting else s.submitCta,
                    onClick = {
                        val candidate = form.payload()
                        val problems = BadgePolicy.validate(
                            candidate,
                            knownPlanIds = plans.map { it.id }.toSet(),
                        )
                        fieldErrors = problems
                        serverError = null
                        if (problems.isNotEmpty() || pending) return@BsdcButton
                        sending = true
                        // A coroutine launched from a click rather than a
                        // LaunchedEffect: this one runs once, when asked.
                        scope.launch {
                            repository.submitApplication(candidate)
                                .onSuccess { receipt = it }
                                .onFailure {
                                    serverError = badgeServerError(it.message, language) ?: it.message
                                }
                            sending = false
                        }
                    },
                    busy = sending,
                    enabled = !sending && !loading && !pending && plans.isNotEmpty(),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

/**
 * The instruction line above the payment fields: where to send, and how much.
 *
 * The amount is the chosen plan's, formatted by the one taka renderer, so the
 * number a member transfers is the number the database will check.
 */
private fun paymentSubtitle(
    s: BadgeStrings,
    bikash: String,
    chosen: BadgePlanDto?,
    language: AppLanguage,
): String {
    val number = bikash.ifBlank { "—" }
    val amount = if (chosen == null) "—" else BadgePolicy.taka(chosen.price_poisha, language)
    return s.paymentIntro(number, amount)
}
