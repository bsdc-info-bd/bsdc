package bd.info.bsdc.app.feature.verify;

import bd.info.bsdc.app.core.common.DocCodeChecksum;
import bd.info.bsdc.app.core.common.PdfSha256Verifier;
import bd.info.bsdc.app.core.model.VerificationState;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Pure Java 21 deterministic engine for parsing QR/deep-link/manual verification inputs
 * and matching vf-site verification status copy.
 */
public final class VerificationInputEngine {

    public enum InputKind {
        DOC_CODE,
        REPORT_RECEIPT,
        UNRECOGNIZED
    }

    public static final class ParsedVerificationInput {
        private final InputKind kind;
        private final String normalizedValue;
        private final boolean checkDigitValid;

        public ParsedVerificationInput(InputKind kind, String normalizedValue, boolean checkDigitValid) {
            this.kind = kind;
            this.normalizedValue = normalizedValue;
            this.checkDigitValid = checkDigitValid;
        }

        public InputKind getKind() {
            return kind;
        }

        public String getNormalizedValue() {
            return normalizedValue;
        }

        public boolean isCheckDigitValid() {
            return checkDigitValid;
        }
    }

    private VerificationInputEngine() {}

    /**
     * Accepts raw document code, full vf-site URL (?code= / ?c= / ?report=),
     * bsdc://verify/<code|uuid> URI, or bare report receipt UUID.
     */
    public static ParsedVerificationInput classifyInput(String raw) {
        if (raw == null) {
            return unrecognizedInput("");
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
            return unrecognizedInput("");
        }

        // A bare UUID is unambiguous. Link targets are handled below so a URL
        // cannot bypass duplicate or mixed-parameter checks by containing one.
        String directUuid = PdfSha256Verifier.normaliseReportReceiptId(trimmed);
        if (!directUuid.isEmpty()) {
            return new ParsedVerificationInput(InputKind.REPORT_RECEIPT, directUuid, true);
        }

        if (trimmed.contains("://") || trimmed.startsWith("/verify")) {
            try {
                URI uri = URI.create(trimmed.startsWith("/") ? "https://vf.main.bsdc.info.bd" + trimmed : trimmed);
                String query = uri.getRawQuery();
                String queryKind = null;
                String queryValue = null;
                if (query != null && !query.isEmpty()) {
                    for (String pair : query.split("&", -1)) {
                        int eq = pair.indexOf('=');
                        String rawKey = eq < 0 ? pair : pair.substring(0, eq);
                        String rawValue = eq < 0 ? "" : pair.substring(eq + 1);
                        String key = URLDecoder.decode(rawKey, StandardCharsets.UTF_8)
                            .toLowerCase(Locale.ROOT);
                        String value = URLDecoder.decode(rawValue, StandardCharsets.UTF_8);
                        String kind = null;
                        if ("report".equals(key) || "id".equals(key)) {
                            kind = "report";
                        } else if ("code".equals(key) || "c".equals(key)) {
                            kind = "code";
                        }
                        if (kind == null) continue;
                        // More than one recognized target, including two aliases
                        // for the same kind, is ambiguous and must not be resolved
                        // by query order. Empty targets fail closed as well.
                        if (queryKind != null || value.trim().isEmpty()) {
                            return unrecognizedInput(trimmed);
                        }
                        queryKind = kind;
                        queryValue = value;
                    }
                }

                String pathKind = null;
                String pathValue = null;
                String path = uri.getPath();
                if (path != null) {
                    String[] segments = path.split("/");
                    for (String segment : segments) {
                        String seg = segment.trim();
                        if (seg.isEmpty() || "verify".equalsIgnoreCase(seg)) continue;
                        String kind = null;
                        String value = null;
                        String uuid = PdfSha256Verifier.normaliseReportReceiptId(seg);
                        if (!uuid.isEmpty()) {
                            kind = "report";
                            value = uuid;
                        } else if (seg.toUpperCase(Locale.ROOT).startsWith("BSDC-")) {
                            kind = "code";
                            value = seg;
                        }
                        if (kind == null) continue;
                        if (pathKind != null) {
                            return unrecognizedInput(trimmed);
                        }
                        pathKind = kind;
                        pathValue = value;
                    }
                }

                // Inspect both locations before choosing either one. Otherwise a
                // query target could hide an ambiguous path such as
                // /verify/BSDC-...?...report=... and select the wrong credential.
                if (pathKind != null && queryKind != null) {
                    return unrecognizedInput(trimmed);
                }
                if (queryKind != null) {
                    if ("report".equals(queryKind)) {
                        return reportInput(queryValue, trimmed);
                    }
                    return documentInput(queryValue);
                }
                if ("report".equals(pathKind)) {
                    return reportInput(pathValue, trimmed);
                }
                if ("code".equals(pathKind)) {
                    return documentInput(pathValue);
                }
            } catch (IllegalArgumentException malformed) {
                // A malformed link must not fall through to a different parser
                // and accidentally select another embedded value.
                return unrecognizedInput(trimmed);
            }
        }

        String norm = DocCodeChecksum.normaliseDocCode(trimmed);
        if (norm.startsWith("BSDC-") || DocCodeChecksum.isValidDocCode(norm)) {
            return documentInput(norm);
        }
        return unrecognizedInput(trimmed);
    }

    private static ParsedVerificationInput reportInput(String value, String fallback) {
        String uuid = PdfSha256Verifier.normaliseReportReceiptId(value);
        if (uuid.isEmpty()) return unrecognizedInput(fallback);
        return new ParsedVerificationInput(InputKind.REPORT_RECEIPT, uuid, true);
    }

    private static ParsedVerificationInput documentInput(String value) {
        String norm = DocCodeChecksum.normaliseDocCode(value);
        return new ParsedVerificationInput(
            InputKind.DOC_CODE,
            norm,
            DocCodeChecksum.isValidDocCode(norm)
        );
    }

    private static ParsedVerificationInput unrecognizedInput(String raw) {
        return new ParsedVerificationInput(InputKind.UNRECOGNIZED, raw, false);
    }

    public static String stateHeadline(VerificationState state, boolean bn) {
        if (state == null) {
            return bn ? "অজানা অবস্থা" : "Unknown status";
        }
        switch (state) {
            case VALID:
                return bn ? "বৈধ ও নিবন্ধিত" : "Verified & authentic";
            case REVOKED:
                return bn ? "বাতিলকৃত নথি" : "Revoked document";
            case EXPIRED:
                return bn ? "মেয়াদোত্তীর্ণ নথি" : "Expired document";
            case WITHDRAWN:
                return bn ? "প্রত্যাহারকৃত / অপ্রকাশিত" : "Withdrawn / unpublished";
            case MALFORMED:
                return bn ? "কোডের ফরম্যাট বা চেক-ডিজিট ভুল" : "Invalid code or check digit";
            case UNKNOWN:
            default:
                return bn ? "রেজিস্ট্রিতে পাওয়া যায়নি" : "Not found in registry";
        }
    }

    public static String adviceText(VerificationState state, boolean bn) {
        if (state == null) {
            return bn
                ? "ডকুমেন্টে মুদ্রিত কোডটি মিলিয়ে দেখুন (যেমন BSDC-CT-4A7C21B9-6)।"
                : "Check the code against the document. Every BSDC code looks like BSDC-CT-4A7C21B9-6.";
        }
        switch (state) {
            case VALID:
                return bn
                    ? "উপরের তথ্য সরাসরি BSDC রেজিস্ট্রি থেকে এসেছে। কাগজের তথ্যের সাথে না মিললে নথিটি পরিবর্তিত বলে ধরুন।"
                    : "The details above come from the registry. If they do not match the document in front of you, the document has been altered.";
            case REVOKED:
                return bn
                    ? "প্রদানকারী কর্তৃপক্ষ এই নথিটি বাতিল করেছে। কাগজে যাই থাকুক এটি আর বৈধ নয়।"
                    : "The issuer withdrew this document. Treat it as no longer carrying any authority, whatever the paper says.";
            case EXPIRED:
                return bn
                    ? "নথিটি আসল ছিল কিন্তু এর মেয়াদ শেষ হয়েছে। হালনাগাদ নথি সংগ্রহ করুন।"
                    : "This document was genuine and is recorded, but its period has ended. Ask for a current one.";
            case WITHDRAWN:
                return bn
                    ? "এই নোটিশটি বর্তমানে প্রকাশিত নয় — নির্ধারিত, আর্কাইভকৃত বা প্রতিস্থাপিত হতে পারে।"
                    : "This notice is not published at the moment. It may be scheduled, archived or superseded.";
            case UNKNOWN:
                return bn
                    ? "রেজিস্ট্রিতে এই কোডের কোনো নথি নেই। বানান বা অক্ষর পরীক্ষা করে অযাচাইকৃত হিসেবে ধরুন।"
                    : "Nothing in the registry carries this code. Check for a mistyped character, then treat the document as unverified.";
            case MALFORMED:
            default:
                return bn
                    ? "কোডের শেষ চেক-ডিজিট মেলেনি বা আকৃতি সঠিক নয়। ডকুমেন্টে মুদ্রিত কোডটি পুনরায় লিখুন।"
                    : "Check the code against the document. Every BSDC code looks like BSDC-CT-4A7C21B9-6.";
        }
    }

    public static String docKindLabel(String rawKind, boolean bn) {
        String k = rawKind == null ? "" : rawKind.trim().toUpperCase(Locale.ROOT);
        switch (k) {
            case "CT":
                return bn ? "সার্টিফিকেট (CT)" : "Certificate";
            case "NT":
                return bn ? "অফিশিয়াল নোটিশ (NT)" : "Official Notice";
            case "ID":
                return bn ? "স্টাফ আইডি কার্ড (ID)" : "Staff Identity Card";
            case "RP":
                return bn ? "পারফরম্যান্স রিপোর্ট (PDF)" : "Performance Report Receipt";
            default:
                return bn ? "BSDC নথি" : "BSDC Document";
        }
    }
}
