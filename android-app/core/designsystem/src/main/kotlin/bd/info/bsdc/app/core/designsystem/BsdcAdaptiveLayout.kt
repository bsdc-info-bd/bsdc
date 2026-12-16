package bd.info.bsdc.app.core.designsystem

/** Compact/medium/expanded width buckets in dp, matching Material adaptive breakpoints. */
enum class BsdcWindowWidthClass {
    COMPACT,
    MEDIUM,
    EXPANDED,
}

object BsdcAdaptiveBreakpoints {
    const val MEDIUM_MIN_WIDTH_DP = 600
    const val EXPANDED_MIN_WIDTH_DP = 840
}

fun bsdcWindowWidthClass(widthDp: Int): BsdcWindowWidthClass = when {
    widthDp < BsdcAdaptiveBreakpoints.MEDIUM_MIN_WIDTH_DP -> BsdcWindowWidthClass.COMPACT
    widthDp < BsdcAdaptiveBreakpoints.EXPANDED_MIN_WIDTH_DP -> BsdcWindowWidthClass.MEDIUM
    else -> BsdcWindowWidthClass.EXPANDED
}

/** Use bottom navigation on compact windows and a rail once there is room for one. */
fun bsdcShouldUseNavigationRail(widthDp: Int): Boolean =
    bsdcWindowWidthClass(widthDp) != BsdcWindowWidthClass.COMPACT
