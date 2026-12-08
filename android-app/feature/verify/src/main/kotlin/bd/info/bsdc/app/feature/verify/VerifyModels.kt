package bd.info.bsdc.app.feature.verify

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class VerifiedReport(
    @SerialName("receipt_id") val receiptId: String,
    val app: String = "",
    val days: Int = 7,
    val title: String = "",
    val sections: List<String> = emptyList(),
    @SerialName("generated_at") val generatedAt: String = "",
    val sha256: String = "",
)

/** Row returned by `public.verify_certificate(p_code)` for legacy `BSDC-XXXX-XXXX-XXXX` course certificates. */
@Serializable
data class LegacyCertificateVerificationDto(
    val code: String = "",
    @SerialName("recipient_name") val recipientName: String = "",
    @SerialName("course_title") val courseTitle: String = "",
    @SerialName("course_slug") val courseSlug: String = "",
    val score: Int = 0,
    @SerialName("total_marks") val totalMarks: Int = 0,
    @SerialName("issued_at") val issuedAt: String? = null,
    val revoked: Boolean = false,
)

@Serializable
data class PublicNoticeRow(
    val id: String,
    val code: String,
    val title: String,
    val summary: String = "",
    val body: String = "",
    val category: String = "general",
    val audience: String = "public",
    val priority: String = "routine",
    val pinned: Boolean = false,
    @SerialName("requires_ack") val requiresAck: Boolean = false,
    @SerialName("publish_at") val publishAt: String? = null,
    @SerialName("expires_at") val expiresAt: String? = null,
    val acknowledged: Boolean = false,
)

enum class PdfCheckStatus {
    IDLE,
    CHECKING,
    MATCH,
    MISMATCH,
    ERROR,
}

enum class VerifySection {
    DOCUMENT,
    QR_SCAN,
    REPORT_PDF,
    NOTICES,
    HISTORY,
}
