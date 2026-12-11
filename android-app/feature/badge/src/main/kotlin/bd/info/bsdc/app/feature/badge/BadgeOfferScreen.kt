package bd.info.bsdc.app.feature.badge

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.Badge
import androidx.compose.material.icons.rounded.Dashboard
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material.icons.rounded.WorkspacePremium
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcHeroBanner
import bd.info.bsdc.app.core.designsystem.BsdcInfoPill
import bd.info.bsdc.app.core.designsystem.BsdcSectionHeader
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage

/**
 * The price ladder: what a term costs, and what the badge is claimed to do.
 *
 * Guests see this screen. `badge_list_plans` is granted to `anon` precisely so
 * that somebody deciding whether to pay can read the price without creating an
 * account first, and a screen that hid the ladder behind a sign-in would answer
 * the only question a buyer arrives with.
 *
 * The instructions row — the bKash number, and whether a payment is already
 * waiting — is authenticated, so it is fetched only for a signed-in member, and
 * its absence is never shown as an error: a guest is not failing to load
 * anything.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BadgeOfferScreen(
    repository: BadgeRepository,
    viewerUid: String?,
    language: AppLanguage,
    onBack: () -> Unit,
    onApply: (String) -> Unit,
    onSeeStatus: () -> Unit,
    onOpenHelp: () -> Unit,
    onSignInRequired: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val s = badgeStrings(language)
    val signedIn = !viewerUid.isNullOrBlank()

    var plans by remember { mutableStateOf<List<BadgePlanDto>>(emptyList()) }
    var instructions by remember { mutableStateOf<BadgeInstructionsDto?>(null) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var nonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(viewerUid, nonce) {
        loading = true
        repository.fetchPlans()
            .onSuccess {
                // The server already sorts by `sort`, and sorting again here is
                // not a second opinion: it is the same rule, so a plan the
                // database puts first is the plan drawn first.
                plans = BadgePolicy.sortedPlans(it)
                errorMsg = null
            }
            .onFailure { errorMsg = it.message }
        if (signedIn) {
            repository.fetchInstructions().onSuccess { instructions = it }
        }
        loading = false
    }

    val best = BadgePolicy.bestValuePlan(plans)

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = null)
                    }
                },
                title = { Text(s.offerTitle) },
            )
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = loading,
            onRefresh = { nonce++ },
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item {
                    BsdcHeroBanner(
                        title = s.offerTitle,
                        subtitle = s.offerHero,
                        eyebrow = s.offerEyebrow,
                        icon = Icons.Rounded.WorkspacePremium,
                        primaryActionLabel = if (signedIn) s.applyCta else s.signInToApply,
                        onPrimaryAction = {
                            if (signedIn) onApply("") else onSignInRequired()
                        },
                        secondaryActionLabel = if (signedIn) s.seeMyBadgeCta else null,
                        onSecondaryAction = if (signedIn) onSeeStatus else null,
                    )
                }

                val info = instructions
                if (info != null && info.already_verified) {
                    item {
                        BsdcStatusBanner(
                            title = s.offerTitle,
                            body = s.alreadyVerified(BadgeFormLogic.dateLabel(info.verified_until, language)),
                            tone = BsdcTone.OK,
                            actionLabel = s.seeMyBadgeCta,
                            onAction = onSeeStatus,
                        )
                    }
                } else if (info != null && info.has_pending_request) {
                    item {
                        BsdcStatusBanner(
                            title = s.pendingReview,
                            body = s.pendingBody,
                            tone = BsdcTone.WARN,
                            actionLabel = s.seeMyBadgeCta,
                            onAction = onSeeStatus,
                        )
                    }
                }

                errorMsg?.let { message ->
                    item {
                        BsdcStatusBanner(
                            title = s.loadFailed,
                            body = message,
                            tone = BsdcTone.BAD,
                            actionLabel = s.retry,
                            onAction = { nonce++ },
                        )
                    }
                }

                item {
                    BsdcSectionHeader(title = s.plansTitle, subtitle = s.plansSubtitle)
                }

                if (!loading && plans.isEmpty() && errorMsg == null) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.Info,
                            title = s.plansTitle,
                            subtitle = s.plansEmpty,
                        )
                    }
                }

                items(plans, key = { it.id }) { plan ->
                    PlanRung(
                        plan = plan,
                        language = language,
                        isBestValue = plan.id == best?.id,
                        alreadyVerified = info?.already_verified == true,
                        onChoose = {
                            if (signedIn) onApply(plan.id) else onSignInRequired()
                        },
                    )
                }

                item {
                    BsdcSectionHeader(title = s.benefitsTitle)
                }
                item {
                    BsdcCard(modifier = Modifier.fillMaxWidth()) {
                        BenefitRow(icon = Icons.Rounded.Badge, text = s.benefitBadge)
                        BenefitRow(icon = Icons.Rounded.ArrowUpward, text = s.benefitPriority)
                        BenefitRow(icon = Icons.Rounded.Dashboard, text = s.benefitAnalytics)
                    }
                }

                item {
                    BsdcSectionHeader(title = s.howTitle)
                }
                item {
                    BsdcCard(modifier = Modifier.fillMaxWidth()) {
                        // Numbered in the language of the screen: a Bangla
                        // reader gets ১, ২, ৩, as everywhere else the app counts.
                        StepRow(label = BanglaDigitFormatter.formatCount(1, language), text = s.howStep1)
                        StepRow(label = BanglaDigitFormatter.formatCount(2, language), text = s.howStep2)
                        StepRow(label = BanglaDigitFormatter.formatCount(3, language), text = s.howStep3)
                    }
                }

                item {
                    // Said on the offer page rather than discovered at the expiry
                    // date: no auto-renewal is the reason an early payment is
                    // safe, and it is also the reason a lapse is not a surprise.
                    BsdcInfoPill(
                        text = s.noAutoRenewal,
                        icon = Icons.Rounded.VerifiedUser,
                        tone = BsdcTone.INFO,
                    )
                }

                item {
                    BsdcButton(
                        label = s.helpCta,
                        onClick = onOpenHelp,
                        secondary = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

/**
 * One rung of the ladder.
 *
 * The price shown is the price the database will charge: `price_poisha`, never a
 * figure assembled on the client. The list price is drawn struck through beside
 * it because the discount is the offer, and the cheapest-per-month rung is
 * marked so a member comparing four rungs does not have to do the division.
 */
@Composable
private fun PlanRung(
    plan: BadgePlanDto,
    language: AppLanguage,
    isBestValue: Boolean,
    alreadyVerified: Boolean,
    onChoose: () -> Unit,
) {
    val s = badgeStrings(language)
    val price = BadgePolicy.taka(plan.price_poisha, language)
    val list = BadgePolicy.taka(plan.list_price_poisha, language)
    val perMonth = BadgePolicy.taka(plan.per_month_poisha, language)
    val saved = BadgePolicy.taka(plan.saved_poisha, language)
    val discounted = plan.list_price_poisha > plan.price_poisha

    BsdcCard(
        modifier = Modifier.fillMaxWidth(),
        onClick = onChoose,
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = BadgePolicy.planLabel(plan, language),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                    )
                    if (isBestValue) {
                        BsdcBadge(
                            label = s.bestValue,
                            tone = BsdcTone.OK,
                            modifier = Modifier.padding(start = 8.dp),
                        )
                    }
                }
                Text(
                    text = s.monthsOfCover(plan.months),
                    style = MaterialTheme.typography.bodySmall,
                )
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(
                        text = price,
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = " · $perMonth ${s.perMonth}",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                if (discounted) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = s.wasPrice(list),
                            style = MaterialTheme.typography.bodySmall,
                            textDecoration = TextDecoration.LineThrough,
                        )
                        if (plan.saved_poisha > 0L) {
                            Text(
                                text = "  ·  ${s.youSave(saved)}",
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
                val perk = BadgePolicy.planPerk(plan, language)
                if (perk.isNotBlank()) {
                    Text(
                        text = perk,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(top = 4.dp),
                    )
                }
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(
                    // A renewal is the same purchase as a first term: the
                    // database extends from the current expiry, so the label
                    // follows what the member is doing, not a different price.
                    text = if (alreadyVerified) s.renewCta else s.applyCta,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                )
                Icon(
                    imageVector = Icons.Rounded.VerifiedUser,
                    contentDescription = null,
                    modifier = Modifier.padding(top = 4.dp),
                )
            }
        }
    }
}

@Composable
private fun BenefitRow(icon: ImageVector, text: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(imageVector = icon, contentDescription = null)
        Text(
            text = text,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(start = 10.dp),
        )
    }
}

@Composable
private fun StepRow(label: String, text: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.Top,
    ) {
        BsdcBadge(label = label, tone = BsdcTone.NEUTRAL)
        Text(
            text = text,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(start = 10.dp),
        )
    }
}
