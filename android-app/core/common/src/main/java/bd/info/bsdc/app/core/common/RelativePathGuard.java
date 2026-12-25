package bd.info.bsdc.app.core.common;

import java.io.UnsupportedEncodingException;
import java.net.URI;
import java.net.URLDecoder;

/**
 * Shared fail-closed guard for path-style BSDC links.
 *
 * A push or RPC destination is data, not an instruction to open a URL. This
 * guard accepts only one leading slash, rejects authorities/schemes, and
 * inspects repeatedly decoded path segments so encoded traversal cannot turn a
 * harmless-looking notification into a different route. Query and fragment
 * text is retained; only the path is interpreted for traversal.
 */
public final class RelativePathGuard {

    private static final int MAX_LINK_LENGTH = 2048;

    private RelativePathGuard() {}

    public static boolean isSafe(String raw) {
        if (raw == null) return false;
        String value = raw.trim();
        if (value.isEmpty() || value.length() > MAX_LINK_LENGTH) return false;
        if (!value.startsWith("/") || value.startsWith("//") || value.contains("\\")) {
            return false;
        }
        if (containsUnsafeWhitespace(value)) return false;

        final URI uri;
        try {
            uri = URI.create(value);
        } catch (IllegalArgumentException malformed) {
            return false;
        }
        if (uri.isAbsolute() || uri.getScheme() != null || uri.getRawAuthority() != null) {
            return false;
        }
        String rawPath = uri.getRawPath();
        if (rawPath == null || rawPath.isEmpty()) return false;

        // Decode more than once. A single decode catches the usual %2e%2e
        // attack; the loop also fails closed on double-encoded separators.
        String decoded = rawPath;
        int rawSlashes = slashCount(rawPath);
        for (int round = 0; round < 4; round += 1) {
            if (!isSafeDecodedPath(decoded) || slashCount(decoded) != rawSlashes) return false;
            String next = decodePath(decoded);
            if (next == null || slashCount(next) != rawSlashes) return false;
            if (next.equals(decoded)) return true;
            decoded = next;
        }
        return false;
    }

    private static boolean isSafeDecodedPath(String path) {
        if (path == null || path.isEmpty() || !path.startsWith("/") || path.startsWith("//")) {
            return false;
        }
        if (path.contains("\\") || path.contains("?") || path.contains("#")) return false;
        if (path.contains("//") || path.contains("..")) return false;
        if (path.equals("/.") || path.endsWith("/.") || path.contains("/./")) return false;
        return !containsUnsafeWhitespace(path);
    }

    private static int slashCount(String value) {
        int count = 0;
        for (int index = 0; index < value.length(); index += 1) {
            if (value.charAt(index) == '/') count += 1;
        }
        return count;
    }

    private static String decodePath(String value) {
        try {
            // URLDecoder treats '+' as a form-space. A path plus is literal,
            // so protect it before decoding percent escapes.
            return URLDecoder.decode(value.replace("+", "%2B"), "UTF-8");
        } catch (UnsupportedEncodingException impossible) {
            return null;
        } catch (IllegalArgumentException malformedEscape) {
            return null;
        }
    }

    private static boolean containsUnsafeWhitespace(String value) {
        for (int index = 0; index < value.length(); index += 1) {
            char ch = value.charAt(index);
            if (Character.isISOControl(ch) || Character.isWhitespace(ch) || Character.isSpaceChar(ch)) {
                return true;
            }
        }
        return false;
    }
}
