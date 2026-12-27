package bd.info.bsdc.app.core.media

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BillboardPlacement
import bd.info.bsdc.app.core.network.SupabaseRestClient
import coil3.ImageLoader

/**
 * Android's mobile-only native house surface. On phones there is no reading
 * sidebar: the billboard it would have carried presents as a Material 3 modal
 * bottom sheet — the same surface as web mobile — backed by the same approved
 * inventory, delivery and safe-content path as every other billboard. Paid
 * ads never use this component. The sheet closes as a presentation; the unit
 * itself carries no hide or cross control.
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
    if (widthDp < 600 && includePopup) {
        BsdcBillboardSlot(
            placement = BillboardPlacement.MOBILE_POPUP,
            supabase = supabase,
            imageLoader = imageLoader,
            language = language,
            onOpenExternal = onOpenExternal,
            path = path,
            pageKey = pageKey,
            tags = tags,
            presentation = BillboardPresentation.BOTTOM_SHEET,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}
