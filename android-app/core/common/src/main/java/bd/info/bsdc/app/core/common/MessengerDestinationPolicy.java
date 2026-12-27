package bd.info.bsdc.app.core.common;

import java.net.URI;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Shared fail-closed validation for messenger push destinations.
 *
 * <p>The Firebase adapter and the activity both consume the same flat payload aliases. Validate
 * every alias before either one chooses a sanitized fallback, and require any exact thread and
 * explicit conversation id to agree. The wire format intentionally remains in the push module;
 * this class contains only destination policy.</p>
 */
public final class MessengerDestinationPolicy {

    private static final String CONVERSATION_ID_PATTERN = "[A-Za-z0-9][A-Za-z0-9_-]{0,127}";
    private static final Pattern CONVERSATION_PATH_PATTERN = Pattern.compile(
        "^/messages/(" + CONVERSATION_ID_PATTERN + ")/?$"
    );
    private static final Pattern EXPLICIT_CONVERSATION_PATTERN = Pattern.compile(
        "^" + CONVERSATION_ID_PATTERN + "$"
    );
    private static final Pattern JSON_NUMBER = Pattern.compile(
        "-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?"
    );
    private static final String[] DESTINATION_KEYS = {"deep_link", "url", "path", "link"};

    private MessengerDestinationPolicy() {}

    /**
     * Returns a top-level string field from the flat metadata object. Malformed JSON, nested
     * lookalikes, duplicate fields, and non-string values are never treated as a trusted id.
     */
    public static String metadataField(Map<String, String> data, String key) {
        if (data == null || key == null || key.isEmpty()) return "";
        Metadata metadata = readMetadata(data);
        if (metadata == null || metadata.duplicates.contains(key)
            || metadata.nonStrings.contains(key)) return "";
        String value = metadata.strings.get(key);
        return value == null ? "" : value.trim();
    }

    /** Reads the explicit conversation key, including metadata and the legacy messenger id alias. */
    public static String explicitConversationId(Map<String, String> data) {
        if (data == null) return "";
        String direct = nonBlank(data.get("conversation_id"));
        if (direct != null) return direct;
        Metadata metadata = readMetadata(data);
        if (metadata != null && !metadata.duplicates.contains("conversation_id")
            && !metadata.nonStrings.contains("conversation_id")) {
            String fromMetadata = nonBlank(metadata.strings.get("conversation_id"));
            if (fromMetadata != null) return fromMetadata;
        }
        if (isMessengerKind(kindOf(data, metadata))) {
            String legacy = nonBlank(data.get("id"));
            if (legacy != null) return legacy;
        }
        return "";
    }

    /** Whether the payload carries any messenger-specific destination or conversation marker. */
    public static boolean isMessengerPayload(Map<String, String> data) {
        if (data == null || data.isEmpty()) return false;
        Metadata metadata = readMetadata(data);
        return isMessengerPayload(data, metadata);
    }

    /** Returns true when a payload is messenger-specific and has an unsafe or ambiguous route. */
    public static boolean hasConflict(Map<String, String> data, String explicitConversationId) {
        if (data == null || data.isEmpty()) return false;
        Metadata metadata = readMetadata(data);
        String rawMetadata = data.get("metadata_json");
        boolean malformedMetadata = metadata == null
            && rawMetadata != null && !rawMetadata.isBlank();
        String kind = kindOf(data, metadata);
        boolean messengerKind = isMessengerKind(kind);
        String channel = data.get("channel_id");
        boolean messengerChannel = "bsdc_messenger".equals(
            channel == null ? "" : channel.trim()
        );
        boolean messengerPath = hasMessengerPath(data);
        boolean conversationField = hasConversationField(data, metadata);
        if (hasConflictingKind(data, metadata)) return true;
        boolean messenger = messengerKind || messengerChannel || messengerPath || conversationField;
        if (!messenger) return false;
        if (!kind.isEmpty() && !messengerKind
            && (messengerChannel || messengerPath || conversationField)) return true;
        if ((messengerKind || messengerPath || conversationField) && channel != null
            && !channel.isBlank() && !messengerChannel) return true;

        // A malformed or duplicate metadata object must not be laundered through a safe alias.
        if (malformedMetadata || (metadata != null && !metadata.duplicates.isEmpty())) return true;
        if (metadata != null && (metadata.nonStrings.contains("conversation_id")
            || metadata.nonStrings.contains("id") || metadata.nonStrings.contains("kind"))) {
            return true;
        }

        Set<String> explicitIds = new HashSet<>();
        addExplicitId(explicitIds, explicitConversationId);
        addExplicitId(explicitIds, data.get("conversation_id"));
        if (metadata != null) {
            addExplicitId(explicitIds, metadata.strings.get("conversation_id"));
            // Legacy id is meaningful for messenger payloads and for payloads that also carry
            // an explicit conversation field. Never let it silently select a second thread.
            if (messengerKind || messengerChannel || messengerPath || conversationField) {
                addExplicitId(explicitIds, data.get("id"));
                addExplicitId(explicitIds, metadata.strings.get("id"));
            }
        } else if (messengerKind || messengerChannel || messengerPath || conversationField) {
            addExplicitId(explicitIds, data.get("id"));
        }
        Set<String> normalizedExplicitIds = new HashSet<>();
        for (String id : explicitIds) {
            if (!EXPLICIT_CONVERSATION_PATTERN.matcher(id).matches()) return true;
            normalizedExplicitIds.add(id.toLowerCase(Locale.ROOT));
        }
        if (normalizedExplicitIds.size() > 1) return true;

        Set<String> exactIds = new HashSet<>();
        boolean hasFallback = false;
        for (String key : DESTINATION_KEYS) {
            String candidate = data.get(key);
            if (candidate == null || candidate.isBlank()) continue;
            String trimmed = candidate.trim();
            // Push destinations are relative internal paths. Absolute URLs, including an
            // absolute BSDC URL, are rejected here rather than being sanitized into a fallback.
            if (!RelativePathGuard.isSafe(trimmed)) return true;
            String pathId = conversationIdFromPath(trimmed);
            if (pathId != null) {
                exactIds.add(pathId.toLowerCase(Locale.ROOT));
            } else if (isInboxFallback(trimmed)) {
                hasFallback = true;
            } else {
                return true;
            }
        }
        if (exactIds.size() > 1) return true;

        if (!normalizedExplicitIds.isEmpty()) {
            String explicit = normalizedExplicitIds.iterator().next();
            return !exactIds.isEmpty() && !exactIds.contains(explicit);
        }
        // Without an explicit id, a generic fallback and an exact thread are ambiguous.
        return !exactIds.isEmpty() && hasFallback;
    }

    /** True only for the two inbox routes accepted as a generic messenger fallback. */
    public static boolean isInboxFallback(String candidate) {
        if (candidate == null) return false;
        String path = pathOnly(candidate.trim());
        while (path.length() > 1 && path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        return "/notifications".equals(path) || "/messages".equals(path);
    }

    /** Extracts an id only from one exact relative /messages/<id> path. */
    public static String conversationIdFromPath(String candidate) {
        if (candidate == null) return null;
        String path = pathOnly(candidate.trim());
        while (path.length() > 1 && path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        Matcher matcher = CONVERSATION_PATH_PATTERN.matcher(path);
        return matcher.matches() ? matcher.group(1) : null;
    }

    private static boolean isMessengerPayload(Map<String, String> data, Metadata metadata) {
        String kind = kindOf(data, metadata);
        String channel = data.get("channel_id");
        return isMessengerKind(kind)
            || "bsdc_messenger".equals(channel == null ? "" : channel.trim())
            || hasConversationField(data, metadata) || hasMessengerPath(data);
    }

    private static boolean hasConversationField(Map<String, String> data, Metadata metadata) {
        if (nonBlank(data.get("conversation_id")) != null) return true;
        return metadata != null && metadata.keys.contains("conversation_id");
    }

    private static void addExplicitId(Set<String> ids, String raw) {
        // Keep the original value for validation. Trimming here would make a hostile
        // leading/trailing-whitespace id look safe after the router had already normalized it.
        if (raw != null && !raw.isBlank()) ids.add(raw);
    }

    private static String kindOf(Map<String, String> data, Metadata metadata) {
        String kind = firstNonBlank(data.get("type"), data.get("kind"));
        if (kind != null) return kind.toLowerCase(Locale.ROOT);
        if (metadata == null || metadata.duplicates.contains("kind")
            || metadata.nonStrings.contains("kind")) return "";
        String fromMetadata = nonBlank(metadata.strings.get("kind"));
        return fromMetadata == null ? "" : fromMetadata.toLowerCase(Locale.ROOT);
    }

    private static boolean isMessengerKind(String kind) {
        return "message".equals(kind) || "group_message".equals(kind)
            || "reaction_message".equals(kind) || "read_receipt".equals(kind)
            || kind.startsWith("c-") || kind.startsWith("bsdc-message-")
            || kind.startsWith("bsdc-group_message-") || kind.startsWith("bsdc-reaction_message-")
            || kind.startsWith("bsdc-read_receipt-");
    }

    private static boolean hasConflictingKind(Map<String, String> data, Metadata metadata) {
        boolean messenger = false;
        boolean other = false;
        String[] flatKinds = {data.get("type"), data.get("kind")};
        for (String raw : flatKinds) {
            String kind = nonBlank(raw);
            if (kind == null) continue;
            if (isMessengerKind(kind.toLowerCase(Locale.ROOT))) messenger = true;
            else other = true;
        }
        if (metadata != null && !metadata.duplicates.contains("kind")
            && !metadata.nonStrings.contains("kind")) {
            String kind = nonBlank(metadata.strings.get("kind"));
            if (kind != null) {
                if (isMessengerKind(kind.toLowerCase(Locale.ROOT))) messenger = true;
                else other = true;
            }
        }
        return messenger && other;
    }

    private static boolean hasMessengerPath(Map<String, String> data) {
        for (String key : DESTINATION_KEYS) {
            String candidate = data.get(key);
            if (candidate == null) continue;
            String trimmed = candidate.trim();
            String path = rawPath(trimmed);
            if (path == null) continue;
            String lower = path.toLowerCase(Locale.ROOT);
            if (lower.equals("/messages") || lower.startsWith("/messages/")
                || lower.contains("/messages/") || lower.endsWith("/messages")) return true;
        }
        return false;
    }

    /** Path-only parsing keeps query values such as ?next=/messages/other out of classification. */
    private static String rawPath(String candidate) {
        try {
            URI uri = URI.create(candidate);
            if (uri.isAbsolute() || uri.getRawAuthority() != null) {
                String authority = uri.getRawAuthority();
                String path = uri.getRawPath();
                // AppLinkUriRouter treats bsdc://messages/<id> as /messages/<id>;
                // include the authority during classification so that alias cannot bypass
                // the messenger policy by hiding behind the URI host component.
                if (authority != null && !authority.isEmpty()) {
                    return "/" + authority + (path == null ? "" : path);
                }
                return path;
            }
        } catch (IllegalArgumentException ignored) {
            // The guard rejects malformed paths later; this fallback still avoids looking at
            // query and fragment text while classifying the raw alias.
        }
        return pathOnly(candidate);
    }

    private static String pathOnly(String candidate) {
        int query = candidate.indexOf('?');
        int fragment = candidate.indexOf('#');
        int end = candidate.length();
        if (query >= 0) end = Math.min(end, query);
        if (fragment >= 0) end = Math.min(end, fragment);
        return candidate.substring(0, end);
    }

    private static String firstNonBlank(String first, String second) {
        String value = nonBlank(first);
        return value != null ? value : nonBlank(second);
    }

    private static String nonBlank(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static Metadata readMetadata(Map<String, String> data) {
        String raw = data.get("metadata_json");
        if (raw == null || raw.isBlank()) return new Metadata();
        if (raw.length() > 1200) return null;
        try {
            return new MetadataParser(raw).parse();
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }

    /** The small amount of JSON needed by the flat push metadata schema, without a dependency. */
    private static final class Metadata {
        final Map<String, String> strings = new HashMap<>();
        final Set<String> keys = new HashSet<>();
        final Set<String> nonStrings = new HashSet<>();
        final Set<String> duplicates = new HashSet<>();
    }

    private static final class MetadataParser {
        private final String input;
        private int cursor;

        MetadataParser(String input) {
            this.input = input;
        }

        Metadata parse() {
            Metadata result = new Metadata();
            skipWhitespace();
            expect('{');
            skipWhitespace();
            if (consume('}')) {
                requireEnd();
                return result;
            }
            while (true) {
                String key = readString();
                skipWhitespace();
                expect(':');
                skipWhitespace();
                boolean stringValue = cursor < input.length() && input.charAt(cursor) == '"';
                String value = stringValue ? readString() : null;
                if (!stringValue) skipValue(0);
                if (!result.keys.add(key)) result.duplicates.add(key);
                if (stringValue) result.strings.put(key, value);
                else result.nonStrings.add(key);
                skipWhitespace();
                if (consume('}')) break;
                expect(',');
                skipWhitespace();
            }
            requireEnd();
            return result;
        }

        private void skipValue(int depth) {
            if (depth > 8) throw new IllegalArgumentException("metadata nesting too deep");
            skipWhitespace();
            if (cursor >= input.length()) throw new IllegalArgumentException("missing value");
            char ch = input.charAt(cursor);
            if (ch == '"') {
                readString();
            } else if (ch == '{') {
                cursor++;
                skipWhitespace();
                if (consume('}')) return;
                while (true) {
                    readString();
                    skipWhitespace();
                    expect(':');
                    skipValue(depth + 1);
                    skipWhitespace();
                    if (consume('}')) return;
                    expect(',');
                    skipWhitespace();
                }
            } else if (ch == '[') {
                cursor++;
                skipWhitespace();
                if (consume(']')) return;
                while (true) {
                    skipValue(depth + 1);
                    skipWhitespace();
                    if (consume(']')) return;
                    expect(',');
                    skipWhitespace();
                }
            } else if (input.startsWith("true", cursor)) {
                cursor += 4;
            } else if (input.startsWith("false", cursor)) {
                cursor += 5;
            } else if (input.startsWith("null", cursor)) {
                cursor += 4;
            } else {
                Matcher number = JSON_NUMBER.matcher(input).region(cursor, input.length());
                if (!number.lookingAt()) throw new IllegalArgumentException("invalid value");
                cursor = number.end();
            }
        }

        private String readString() {
            skipWhitespace();
            expect('"');
            StringBuilder value = new StringBuilder();
            while (cursor < input.length()) {
                char ch = input.charAt(cursor++);
                if (ch == '"') return value.toString();
                if (ch < 0x20) throw new IllegalArgumentException("control in string");
                if (ch != '\\') {
                    value.append(ch);
                    continue;
                }
                if (cursor >= input.length()) throw new IllegalArgumentException("bad escape");
                char escaped = input.charAt(cursor++);
                switch (escaped) {
                    case '"', '\\', '/' -> value.append(escaped);
                    case 'b' -> value.append('\b');
                    case 'f' -> value.append('\f');
                    case 'n' -> value.append('\n');
                    case 'r' -> value.append('\r');
                    case 't' -> value.append('\t');
                    case 'u' -> value.append(readUnicodeEscape());
                    default -> throw new IllegalArgumentException("bad escape");
                }
            }
            throw new IllegalArgumentException("unterminated string");
        }

        private char readUnicodeEscape() {
            if (cursor + 4 > input.length()) throw new IllegalArgumentException("short unicode escape");
            int value = 0;
            for (int i = 0; i < 4; i++) {
                int digit = Character.digit(input.charAt(cursor++), 16);
                if (digit < 0) throw new IllegalArgumentException("bad unicode escape");
                value = value * 16 + digit;
            }
            return (char) value;
        }

        private void requireEnd() {
            skipWhitespace();
            if (cursor != input.length()) throw new IllegalArgumentException("trailing metadata");
        }

        private void skipWhitespace() {
            while (cursor < input.length() && Character.isWhitespace(input.charAt(cursor))) cursor++;
        }

        private boolean consume(char expected) {
            if (cursor < input.length() && input.charAt(cursor) == expected) {
                cursor++;
                return true;
            }
            return false;
        }

        private void expect(char expected) {
            if (!consume(expected)) throw new IllegalArgumentException("expected " + expected);
        }
    }
}
