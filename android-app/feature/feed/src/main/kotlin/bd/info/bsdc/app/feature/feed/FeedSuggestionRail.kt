package bd.info.bsdc.app.feature.feed

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.media.BsdcImgbbImage
import bd.info.bsdc.app.core.model.AppLanguage
import coil3.ImageLoader

/**
 * A horizontal rail of suggested content shown between posts in the home feed.
 *
 * The rail is deliberately self-contained: it renders whatever [FeedSuggestionRailData] the app shell
 * hands it and reports a tap as an opaque `routeToken` through [onOpenSuggestion], so the feed module
 * never learns about the nav graph. Personalisation (which items, in what order, for *this* member's
 * skills and city) happens upstream in [FeedSuggestionsPolicy] and the shell's aggregator - this is
 * only the pixels.
 */
@Composable
fun FeedSuggestionRail(
    rail: FeedSuggestionRailData,
    language: AppLanguage,
    imageLoader: ImageLoader,
    onOpenSuggestion: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (rail.items.isEmpty()) return
    val bn = language == AppLanguage.BN
    Column(modifier = modifier.fillMaxWidth()) {
        Text(
            text = if (bn) rail.titleBn else rail.titleEn,
            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(start = 2.dp, bottom = 8.dp),
        )
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            contentPadding = PaddingValues(horizontal = 2.dp),
        ) {
            items(rail.items, key = { "${rail.kind.name}_${it.id}" }) { item ->
                FeedSuggestionCard(
                    item = item,
                    imageLoader = imageLoader,
                    onClick = { onOpenSuggestion(item.routeToken) },
                )
            }
        }
    }
}

@Composable
private fun FeedSuggestionCard(
    item: FeedSuggestionItemData,
    imageLoader: ImageLoader,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = BsdcThemeTokens.colors
    BsdcCard(onClick = onClick, modifier = modifier.width(172.dp)) {
        if (item.imageUrl.isNotBlank()) {
            BsdcImgbbImage(
                fullUrl = item.imageUrl,
                contentDescription = item.title,
                imageLoader = imageLoader,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(96.dp),
                cornerRadiusDp = 0,
            )
        }
        Column(modifier = Modifier.padding(10.dp)) {
            Text(
                text = item.title,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (item.subtitle.isNotBlank()) {
                Text(
                    text = item.subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = tokens.mutedText,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(top = 2.dp),
                )
            }
        }
    }
}
