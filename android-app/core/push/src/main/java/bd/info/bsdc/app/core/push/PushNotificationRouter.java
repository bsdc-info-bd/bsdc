package bd.info.bsdc.app.core.push;

import bd.info.bsdc.app.core.common.MessengerDestinationPolicy;
import bd.info.bsdc.app.core.common.RelativePathGuard;
import java.util.Locale;
import java.util.Map;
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

    // Real conversation rows use UUIDs, while older installed clients and tests still use
    // safe slugs. Keep that compatibility without allowing separators or path traversal.
    private static final String CONVERSATION_ID_PATTERN = "[A-Za-z0-9][A-Za-z0-9_-]{0,127}";
    private static final Pattern EXPLICIT_CONVERSATION_PATTERN = Pattern.compile(
        "^" + CONVERSATION_ID_PATTERN + "$"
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
        return MessengerDestinationPolicy.metadataField(data, key);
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

    /** The first raw destination alias, retained so sanitization cannot hide a conflict. */
    public static String rawDestination(Map<String, String> data) {
        if (data == null) return "";
        for (String key : new String[]{KEY_DEEP_LINK, KEY_LEGACY_URL, "path", "link"}) {
            String candidate = data.get(key);
            if (candidate != null && !candidate.isBlank()) return candidate.trim();
        }
        return "";
    }

    /** Reads the explicit conversation key, including the legacy messenger id alias. */
    public static String explicitConversationId(Map<String, String> data) {
        return MessengerDestinationPolicy.explicitConversationId(data);
    }

    /** Extracts a conversation id only when the URL and explicit payload field agree. */
    public static String extractConversationId(String url, String explicitConversationId) {
        String explicit = explicitConversationId == null ? "" : explicitConversationId.trim();
        boolean explicitValid = EXPLICIT_CONVERSATION_PATTERN.matcher(explicit).matches();
        String path = url == null ? "" : url.trim();
        String fromUrl = MessengerDestinationPolicy.conversationIdFromPath(path);
        if (fromUrl != null) {
            // A mismatched or malformed explicit id is not permission to choose a thread.
            return !explicit.isEmpty() && (!explicitValid || !fromUrl.equalsIgnoreCase(explicit))
                ? null : fromUrl;
        }
        // The flat schema may use an inbox fallback and carry conversation_id separately.
        // Do not honor that id for an unrelated post/profile destination.
        return explicitValid && isInboxFallbackPath(path) ? explicit : null;
    }

    /**
     * Validates every messenger destination alias before the service chooses a fallback.
     * A safe alias must never launder an unsafe or different alias from the same payload.
     */
    public static boolean hasMessengerDestinationConflict(Map<String, String> data) {
        return MessengerDestinationPolicy.hasConflict(data, explicitConversationId(data));
    }

    /** True when a messenger payload contains conflicting or malformed thread destinations. */
    public static boolean hasConversationConflict(String url, String explicitConversationId) {
        String explicit = explicitConversationId == null ? "" : explicitConversationId.trim();
        if (explicit.isEmpty()) return false;
        String path = url == null ? "" : url.trim();
        String fromUrl = MessengerDestinationPolicy.conversationIdFromPath(path);
        if (fromUrl != null) {
            return !EXPLICIT_CONVERSATION_PATTERN.matcher(explicit).matches()
                || !fromUrl.equalsIgnoreCase(explicit);
        }
        return !EXPLICIT_CONVERSATION_PATTERN.matcher(explicit).matches()
            || !isInboxFallbackPath(path);
    }

    private static boolean isInboxFallbackPath(String path) {
        return path.isEmpty() || MessengerDestinationPolicy.isInboxFallback(path);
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
