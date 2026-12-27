package bd.info.bsdc.app.core.media

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BillboardPlacement
import bd.info.bsdc.app.core.network.SupabaseRestClient
import coil3.ImageLoader

/**
 * Android's mobile-only native house surfaces. No authoring UI lives here:
 * these are consumption slots backed by the same approved inventory as Web.
 */
@Composable
fun BsdcMobileBillboardBanners(
    supabase: SupabaseRestClient,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onOpenExternal: (String) -> Unit,
    path: String = "/",
    tags: List<String> = emptyList(),
    includePull: Boolean = true,
    includePopup: Boolean = true,
    includeSlide: Boolean = true,
    pageKey: String? = null,
) {
    val widthDp = LocalConfiguration.current.screenWidthDp
    if (widthDp < 600) {
        if (includePull) {
            BsdcBillboardSlot(
                placement = BillboardPlacement.MOBILE_PULL,
                supabase = supabase,
                imageLoader = imageLoader,
                language = language,
                onOpenExternal = onOpenExternal,
                path = path,
                pageKey = pageKey,
                tags = tags,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp),
            )
        }
        if (includePopup) {
            BsdcBillboardSlot(
                placement = BillboardPlacement.MOBILE_POPUP,
                supabase = supabase,
                imageLoader = imageLoader,
                language = language,
                onOpenExternal = onOpenExternal,
                path = path,
                pageKey = pageKey,
                tags = tags,
                presentation = BillboardPresentation.POPUP,
            )
        }
        if (includeSlide) {
            BsdcBillboardSlot(
                placement = BillboardPlacement.MOBILE_SLIDE,
                supabase = supabase,
                imageLoader = imageLoader,
                language = language,
                onOpenExternal = onOpenExternal,
                path = path,
                pageKey = pageKey,
                tags = tags,
                presentation = BillboardPresentation.SLIDE,
            )
        }
    }
}
