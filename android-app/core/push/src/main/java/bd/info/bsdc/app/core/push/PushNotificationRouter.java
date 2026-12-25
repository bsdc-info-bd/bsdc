package bd.info.bsdc.app.core.push;

import bd.info.bsdc.app.core.common.RelativePathGuard;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure Java 21 deterministic push channel & deep-link routing engine matching
 * push-worker/src/fcm-core.ts and AppLinkUriRouter.
 *
 * The mesh sends a flat, data-only payload: {@code type}, {@code worker_source},
 * {@code title}, {@code body}, {@code deep_link}, {@code channel_id},
 * {@code collapse_key}, {@code timestamp}, {@code metadata_json}, plus the legacy
 * aliases ({@code url}, {@code path}, {@code tag}, {@code topic}, {@code icon},
 * {@code kind}, {@code sent_at}). Installed builds read the legacy keys; the
 * constants here name the flat schema so the parser can move to it without a
 * second routing table.
 */
public final class PushNotificationRouter {

    private PushNotificationRouter() {}

    public static final String CHANNEL_MESSENGER = "bsdc_messenger";
    public static final String CHANNEL_SOCIAL = "bsdc_social";
    public static final String CHANNEL_ORDERS = "bsdc_orders";
    public static final String CHANNEL_VERIFY_ALERTS = "bsdc_verify_alerts";
    public static final String CHANNEL_GENERAL = "bsdc_general";

    public static final String ACTION_INLINE_REPLY = "bd.info.bsdc.app.ACTION_INLINE_REPLY";
    public static final String ACTION_OPEN_URL = "OPEN_URL";
    public static final String EXTRA_CONVERSATION_ID = "conversation_id";
    public static final String EXTRA_NOTIFICATION_ID = "notification_id";
    public static final String REMOTE_INPUT_KEY = "bsdc_inline_reply_text";

    /** The nine flat data-only schema keys every mesh push carries. */
    public static final String KEY_TYPE = "type";
    public static final String KEY_WORKER_SOURCE = "worker_source";
    public static final String KEY_TITLE = "title";
    public static final String KEY_BODY = "body";
    public static final String KEY_DEEP_LINK = "deep_link";
    public static final String KEY_CHANNEL_ID = "channel_id";
    public static final String KEY_COLLAPSE_KEY = "collapse_key";
    public static final String KEY_TIMESTAMP = "timestamp";
    public static final String KEY_METADATA_JSON = "metadata_json";
    public static final String KEY_LEGACY_KIND = "kind";
    public static final String KEY_LEGACY_URL = "url";

    private static final Pattern CONVERSATION_PATH_PATTERN = Pattern.compile(
        "^/messages/([0-9a-fA-F-]{8,64})(?:[/?#].*)?$"
    );
    private static final Pattern ORDER_ALARM_QUERY_PATTERN = Pattern.compile(
        "(?:^|[?&])alarm=new(?:&|#|$)"
    );

    /**
     * Returns {@code true} when a push payload or notification URL marks a
     * vendor new-order looping alarm (`alarm=order_loop` or `?alarm=new`).
     */
    public static boolean isOrderAlarm(String alarmField, String url) {
        if (alarmField != null && "order_loop".equalsIgnoreCase(alarmField.trim())) {
            return true;
        }
        if (url == null || url.isBlank()) return false;
        return ORDER_ALARM_QUERY_PATTERN.matcher(url.trim()).find();
    }

    /**
     * The domain kind from a flat data-only payload: {@code type} first, then
     * the legacy {@code kind} alias, then the {@code metadata_json.kind} copy.
     */
    public static String kindOf(Map<String, String> data) {
        if (data == null) return "";
        String type = data.get(KEY_TYPE);
        if (type != null && !type.isBlank()) return type.trim();
        String legacy = data.get(KEY_LEGACY_KIND);
        if (legacy != null && !legacy.isBlank()) return legacy.trim();
        return metadataField(data, KEY_LEGACY_KIND);
    }

    /**
     * Reads one string field out of the payload's {@code metadata_json}.
     * Returns {@code ""} when it is absent, malformed, or not a string.
     */
    public static String metadataField(Map<String, String> data, String key) {
        if (data == null || key == null || key.isEmpty()) return "";
        String raw = data.get(KEY_METADATA_JSON);
        if (raw == null || raw.isBlank() || raw.length() > 1200) return "";
        // A tiny scanner for the flat string fields produced by JSON.stringify:
        // {"kind":"order","tag":"...","topic":"..."}. It never builds an object
        // graph and never throws on malformed input — a malformed metadata map
        // is simply a field that is not there.
        String needle = "\"" + key + "\"";
        int at = raw.indexOf(needle);
        while (at >= 0) {
            int cursor = at + needle.length();
            cursor = skipWhitespace(raw, cursor);
            if (cursor < raw.length() && raw.charAt(cursor) == ':') {
                cursor = skipWhitespace(raw, cursor + 1);
                if (cursor < raw.length() && raw.charAt(cursor) == '"') {
                    StringBuilder value = new StringBuilder();
                    boolean escaped = false;
                    for (int index = cursor + 1; index < raw.length(); index += 1) {
                        char ch = raw.charAt(index);
                        if (escaped) {
                            value.append(ch);
                            escaped = false;
                        } else if (ch == '\\') {
                            escaped = true;
                        } else if (ch == '"') {
                            return value.toString().trim();
                        } else {
                            value.append(ch);
                        }
                    }
                    return "";
                }
            }
            at = raw.indexOf(needle, at + 1);
        }
        return "";
    }

    private static int skipWhitespace(String text, int from) {
        int cursor = from;
        while (cursor < text.length() && Character.isWhitespace(text.charAt(cursor))) cursor += 1;
        return cursor;
    }

    /**
     * The collapse key a notification replaces within: the payload's
     * {@code collapse_key}, else its legacy {@code tag}, else {@code "bsdc-alert"}.
     */
    public static String collapseKeyOf(Map<String, String> data) {
        if (data == null) return "bsdc-alert";
        String collapse = data.get(KEY_COLLAPSE_KEY);
        if (collapse != null && !collapse.isBlank()) return collapse.trim();
        String tag = data.get("tag");
        if (tag != null && !tag.isBlank()) return tag.trim();
        return "bsdc-alert";
    }

    /**
     * The title for a flat payload: {@code title} (the flat key, also the legacy
     * key) and nothing else. Returns {@code ""} when the payload carries none.
     */
    public static String titleOf(Map<String, String> data) {
        if (data == null) return "";
        String title = data.get(KEY_TITLE);
        return title == null ? "" : title.trim();
    }

    /**
     * The body for a flat payload, falling back to the legacy nested shape's
     * body message if a caller passes one through.
     */
    public static String bodyOf(Map<String, String> data) {
        if (data == null) return "";
        String body = data.get(KEY_BODY);
        return body == null ? "" : body.trim();
    }

    public static String resolveChannelId(String kind, String url, String explicitChannelId) {
        if (explicitChannelId != null) {
            String trimmed = explicitChannelId.trim();
            if (CHANNEL_MESSENGER.equals(trimmed)
                || CHANNEL_SOCIAL.equals(trimmed)
                || CHANNEL_ORDERS.equals(trimmed)
                || CHANNEL_VERIFY_ALERTS.equals(trimmed)
                || CHANNEL_GENERAL.equals(trimmed)) {
                return trimmed;
            }
        }
        String k = kind == null ? "" : kind.trim().toLowerCase(Locale.ROOT);
        String u = url == null ? "" : url.trim().toLowerCase(Locale.ROOT);
        if ("message".equals(k) || "group_message".equals(k) || "reaction_message".equals(k)
            || "read_receipt".equals(k) || k.startsWith("c-") || k.startsWith("bsdc-message-")
            || k.startsWith("bsdc-group_message-") || k.startsWith("bsdc-reaction_message-")
            || k.startsWith("bsdc-read_receipt-") || u.startsWith("/messages")) {
            return CHANNEL_MESSENGER;
        }
        // Daily insights reminders are general alerts, never messenger traffic.
        // Keep the path-based messenger rule above authoritative for legacy rows.
        if ("notice_reminder".equals(k)) {
            return CHANNEL_GENERAL;
        }
        if ("order".equals(k) || "review".equals(k) || "payout".equals(k)
            || k.startsWith("bsdc-order-") || k.startsWith("bsdc-review-") || k.startsWith("bsdc-payout-")
            || u.startsWith("/orders") || u.startsWith("/market") || u.startsWith("/vendor")) {
            return CHANNEL_ORDERS;
        }
        if ("moderation".equals(k) || "certificate".equals(k) || "course".equals(k)
            || "job".equals(k) || "event".equals(k) || "gig".equals(k)
            || "gig_proposal".equals(k) || "gig_proposal_decision".equals(k)
            || "application_decision".equals(k)
            || k.startsWith("bsdc-moderation-") || k.startsWith("bsdc-certificate-")
            || k.startsWith("bsdc-course-") || k.startsWith("bsdc-job-")
            || k.startsWith("bsdc-event-") || k.startsWith("bsdc-gig-")
            || k.startsWith("bsdc-gig_proposal-")
            || u.startsWith("/verify") || u.startsWith("/jobs") || u.startsWith("/freelance")
            || u.startsWith("/gigs") || u.startsWith("/events")) {
            return CHANNEL_VERIFY_ALERTS;
        }
        if ("follow".equals(k) || "reaction".equals(k) || "comment".equals(k) || "reply".equals(k)
            || "mention".equals(k) || "mention_group".equals(k) || "bookmark".equals(k)
            || "share".equals(k) || "post_published".equals(k) || "group_invite".equals(k)
            || "project_star".equals(k) || "poll_vote".equals(k)
            || "comment_reaction".equals(k) || "answer_accepted".equals(k)
            || k.startsWith("p-") || k.startsWith("bsdc-follow-") || k.startsWith("bsdc-reaction-")
            || k.startsWith("bsdc-comment-") || k.startsWith("bsdc-reply-")
            || k.startsWith("bsdc-mention-") || k.startsWith("bsdc-mention_group-")
            || k.startsWith("bsdc-bookmark-") || k.startsWith("bsdc-share-")
            || k.startsWith("bsdc-post_published-") || k.startsWith("bsdc-group_invite-")
            || k.startsWith("bsdc-project_star-") || k.startsWith("bsdc-poll_vote-")
            || k.startsWith("bsdc-comment_reaction-") || k.startsWith("bsdc-answer_accepted-")) {
            return CHANNEL_SOCIAL;
        }
        return CHANNEL_GENERAL;
    }

    /** Extracts conversation UUID when a notification targets `/messages/<uuid>`. */
    public static String extractConversationId(String url, String explicitConversationId) {
        if (explicitConversationId != null && !explicitConversationId.isBlank()) {
            return explicitConversationId.trim();
        }
        if (url == null || url.isBlank()) return null;
        Matcher m = CONVERSATION_PATH_PATTERN.matcher(url.trim());
        return m.matches() ? m.group(1) : null;
    }

    /**
     * Enforces relative internal routing (`/notifications` fallback) so forged
     * push payloads cannot navigate the Android app to external domains.
     */
    public static String sanitizeRelativePath(Map<String, String> data) {
        if (data == null || data.isEmpty()) return "/notifications";
        // The flat schema key comes first, then the legacy aliases.
        for (String key : new String[]{KEY_DEEP_LINK, KEY_LEGACY_URL, "path", "link"}) {
            String candidate = data.get(key);
            if (candidate != null) {
                String trimmed = candidate.trim();
                if (trimmed.length() <= 300 && RelativePathGuard.isSafe(trimmed)) {
                    return trimmed;
                }
            }
        }
        return "/notifications";
    }

    public static int stableNotificationId(String tag, String channelId, String conversationId) {
        String key = (conversationId != null && !conversationId.isBlank())
            ? "conv:" + conversationId
            : (tag != null && !tag.isBlank() ? tag : channelId);
        return Math.abs(key.hashCode()) + 1000;
    }
}
