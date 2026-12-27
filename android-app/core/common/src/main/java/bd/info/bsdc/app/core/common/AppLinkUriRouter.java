package bd.info.bsdc.app.core.common;

import bd.info.bsdc.app.core.model.BsdcHosts;
import bd.info.bsdc.app.core.model.LinkDestination;
import java.net.URI;
import java.io.UnsupportedEncodingException;
import java.net.URLDecoder;
import java.util.Locale;
import java.util.Map;

/**
 * Security-first URI and push-notification destination classifier.
 *
 * <ul>
 *   <li>{@code www.bsdc.info.bd}, {@code bsdc.info.bd}, {@code vf.main.bsdc.info.bd},
 *       {@code vf.bsdc.info.bd}, and {@code bsdc://} open natively without any WebView.</li>
 *   <li>{@code https://news.bsdc.info.bd/...} opens strictly inside the isolated News WebView.</li>
 *   <li>All {@code /admin*} routes are classified as staff-only and can reach only the
 *       native console after the app's server-backed RBAC gate.</li>
 *   <li>External HTTPS URLs are classified for an explicit browser action; exported intents do
 *       not auto-open arbitrary third-party hosts.</li>
 *   <li>Insecure, credential-bearing, protocol-relative, or script URIs are rejected.</li>
 * </ul>
 */
public final class AppLinkUriRouter {

    private AppLinkUriRouter() {}

    public static LinkDestination resolveLink(String raw) {
        if (raw == null) {
            return new LinkDestination.Ignored("There was no address in the intent.");
        }
        String value = raw.trim();
        if (value.isEmpty() || value.length() > 2048) {
            return new LinkDestination.Ignored("There was no valid address in the intent.");
        }
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch <= 0x1F || ch == 0x7F) {
                return new LinkDestination.Ignored("Control characters in deep links are refused.");
            }
        }

        // Bare relative paths only permitted when strictly clean internal app paths.
        if (value.startsWith("/")) {
            return routeNativePath(value);
        }

        URI uri;
        try {
            uri = URI.create(value);
        } catch (IllegalArgumentException ex) {
            return new LinkDestination.Ignored("That is not an address the app can open.");
        }

        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (scheme.isEmpty()) {
            return new LinkDestination.Ignored("Missing URI scheme.");
        }

        if (BsdcHosts.APP_SCHEME.equals(scheme)) {
            if (uri.getRawUserInfo() != null) {
                return new LinkDestination.Ignored("Credentials in deep links are refused.");
            }
            String hostSegment = (uri.getHost() == null || uri.getHost().isEmpty())
                ? ""
                : "/" + uri.getHost();
            String rawPath = uri.getRawPath() == null || "/".equals(uri.getRawPath())
                ? ""
                : uri.getRawPath();
            String path = (hostSegment + rawPath).isEmpty() ? "/" : (hostSegment + rawPath);
            if (path.startsWith("/post/")) {
                path = "/p/" + path.substring("/post/".length());
            }
            return routeNativePath(appendQueryAndFragment(path, uri.getRawQuery(), uri.getRawFragment()));
        }

        if (!"https".equals(scheme)) {
            return new LinkDestination.Ignored("Only secure HTTPS or bsdc:// links are accepted.");
        }

        if (uri.getRawUserInfo() != null) {
            return new LinkDestination.Ignored("URLs containing embedded credentials are refused.");
        }

        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
        if (host.isEmpty()) {
            return new LinkDestination.Ignored("Missing host.");
        }
        if ((BsdcHosts.NATIVE_HOSTS.contains(host) || BsdcHosts.NEWS_HOSTS.contains(host))
            && !hasDefaultHttpsPort(uri)) {
            return new LinkDestination.Ignored("BSDC App Links only accept the default HTTPS port.");
        }

        if (BsdcHosts.NEWS_HOSTS.contains(host)) {
            return new LinkDestination.NewsReader(uri.toString());
        }

        if (BsdcHosts.NATIVE_HOSTS.contains(host)) {
            String path = normalisePath(uri.getRawPath(), uri.getRawQuery(), uri.getRawFragment());
            boolean verificationHost = "vf.main.bsdc.info.bd".equals(host)
                || "vf.bsdc.info.bd".equals(host);
            if (verificationHost && ("/".equals(path) || path.startsWith("/?"))) {
                path = "/verify" + (path.length() > 1 ? path.substring(1) : "");
            } else if (verificationHost && isReportPath(uri.getRawPath())) {
                // The public verification site issues the report URL as ?report=<uuid>.
                // Older VF links used /report?id=<uuid>; converge those aliases on the same
                // native verifier route and parameter so both web and app parse one contract.
                path = appendQueryAndFragment(
                    "/verify",
                    renameQueryParameter(uri.getRawQuery(), "id", "report"),
                    uri.getRawFragment()
                );
            }
            return routeNativePath(path);
        }

        return new LinkDestination.ExternalBrowser(uri.toString());
    }

    public static LinkDestination pushDestination(Map<String, String> data) {
        if (data == null || data.isEmpty()) {
            return new LinkDestination.Ignored("The notification carried no destination.");
        }
        // The current push worker uses the flat schema (deep_link/type), while older
        // notifications and installed clients still use path/url and kind/id.
        String candidate = firstNonBlank(
            data.get("deep_link"), data.get("url"), data.get("path"), data.get("link")
        );
        String rawKind = firstNonBlank(
            data.get("type"), data.get("kind"), MessengerDestinationPolicy.metadataField(data, "kind")
        );
        String kind = rawKind == null ? "" : rawKind.trim().toLowerCase(Locale.ROOT);
        String id = rawNonBlank(data.get("id"), data.get("conversation_id"));
        if (id == null) id = "";
        if (id.isEmpty() && MessengerDestinationPolicy.isMessengerPayload(data)) {
            id = MessengerDestinationPolicy.explicitConversationId(data);
        }
        if (MessengerDestinationPolicy.hasConflict(data, id)) {
            return new LinkDestination.Ignored("The notification named conflicting messenger destinations.");
        }
        // A flat messenger payload may use /notifications as its generic fallback while
        // carrying the exact conversation separately. A URL and explicit id must agree;
        // otherwise fail closed instead of opening whichever destination appeared first.
        if (MessengerDestinationPolicy.isMessengerPayload(data) && !id.isEmpty()) {
            if (!isSafePushId(id)) {
                return new LinkDestination.Ignored("The notification named an unsafe conversation id.");
            }
            if (candidate == null || isInboxFallback(candidate)) {
                return routeNativePath("/messages/" + id);
            }
            String pathId = messengerPathId(candidate);
            if (pathId == null || !pathId.equalsIgnoreCase(id)) {
                return new LinkDestination.Ignored("The notification named conflicting conversation destinations.");
            }
            return routeNativePath("/messages/" + id);
        }
        if (candidate != null) {
            return resolveLink(candidate);
        }

        // Every path below is built by concatenation, so the id is the whole of the
        // validation. Today the result is safe because the screen router matches known
        // prefixes and never hands a path to a WebView — but that safety lives in a
        // `when` far from here, and it is not why the id was trusted. An id is a
        // A conversation id, UUID, or slug does not legitimately contain path separators,
        // query/fragment delimiters, percent escapes, dot segments, or control whitespace.
        // Rejecting those at ingress makes the invariant live here, not three files away.
        if (!isSafePushId(id)) {
            return new LinkDestination.Ignored("The notification named an id the app will not open.");
        }

        // Kinds whose whole meaning is an id. Without one there is no page to open, and
        // guessing (the directory, the inbox) would put the member somewhere they did not ask
        // to be, so these fall through to Ignored rather than a substituted route.
        switch (kind) {
            case "message":
            case "group_message":
            case "reaction_message":
            case "read_receipt":
                return id.isEmpty()
                    ? new LinkDestination.Ignored("The notification named no conversation.")
                    : routeNativePath("/messages/" + id);
            case "post":
            case "comment":
            case "reply":
            case "reaction":
            case "mention":
            case "bookmark":
            case "share":
            case "post_published":
            case "poll_vote":
            case "comment_reaction":
            case "answer_accepted":
                return id.isEmpty()
                    ? new LinkDestination.Ignored("The notification named no post.")
                    : routeNativePath("/p/" + id);
            case "follow":
                return id.isEmpty()
                    ? new LinkDestination.Ignored("The notification named no member.")
                    : routeNativePath("/@" + id);
            case "certificate":
                return id.isEmpty()
                    ? new LinkDestination.Ignored("The notification named no certificate.")
                    : routeNativePath("/verify/" + id);
            default:
                break;
        }

        // Directory kinds: the payload names a section, not a row, so an id is optional. A
        // proposal or application decision still opens the board it was decided on; the board
        // then shows the member's own row, which is the same place the website sends them.
        switch (kind) {
            case "order":
            case "review":
            case "payout":
                return routeNativePath("/orders");
            case "course":
                return routeNativePath("/courses");
            case "job":
            case "application_decision":
                return routeNativePath("/jobs");
            case "event":
                return routeNativePath("/events");
            case "gig":
            case "gig_proposal":
            case "gig_proposal_decision":
                return routeNativePath("/freelance");
            case "project_star":
                return routeNativePath("/projects");
            case "group_invite":
            case "mention_group":
                return routeNativePath("/groups");
            case "moderation":
                return routeNativePath("/notifications");
            default:
                return new LinkDestination.Ignored("The notification carried no destination.");
        }
    }

    public static boolean isImgBbUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) return false;
        try {
            URI uri = URI.create(rawUrl.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            if (uri.getRawUserInfo() != null) return false;
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            return BsdcHosts.IMGBB_HOSTS.contains(host) || host.endsWith(".ibb.co");
        } catch (IllegalArgumentException ex) {
            return false;
        }
    }

    /**
     * Whether a push id can be concatenated into a route path unchanged.
     *
     * Deliberately a deny-list of separators rather than an allow-list of characters: a
     * slug may contain Bangla letters, and a certificate code contains hyphens, so an
     * allow-list of `[a-z0-9-]` would reject real ids. Nothing that is allowed to reach
     * a path can contain separators, query/fragment delimiters, percent escapes, or dot segments
     * that change what the path means.
     */
    private static boolean isSafePushId(String id) {
        if (id.isEmpty()) return true; // absence is handled per kind, not here
        if (id.length() > 128) return false;
        if (id.indexOf('/') >= 0 || id.indexOf('\\') >= 0 || id.indexOf(':') >= 0 ||
            id.indexOf('?') >= 0 || id.indexOf('#') >= 0 || id.indexOf('%') >= 0) return false;
        if (".".equals(id) || id.contains("..")) return false;
        // Control characters and whitespace would let an id terminate or split a path.
        for (int i = 0; i < id.length(); i++) {
            char c = id.charAt(i);
            if (Character.isISOControl(c) || Character.isWhitespace(c) ||
                Character.isSpaceChar(c)) return false;
        }
        return true;
    }

    private static LinkDestination routeNativePath(String normalizedPath) {
        if (!RelativePathGuard.isSafe(normalizedPath)) {
            return new LinkDestination.Ignored("Protocol-relative, malformed, or traversal paths are refused.");
        }
        String lower = normalizedPath.toLowerCase(Locale.ROOT);
        if (lower.equals("/admin") || lower.startsWith("/admin/") || lower.startsWith("/admin?")) {
            return new LinkDestination.AdminWebOnly(normalizedPath);
        }
        return new LinkDestination.NativeRoute(normalizedPath);
    }

    private static boolean hasDefaultHttpsPort(URI uri) {
        int port = uri.getPort();
        return port == -1 || port == 443;
    }

    private static boolean isReportPath(String rawPath) {
        if (rawPath == null || rawPath.isEmpty()) return false;
        String path = rawPath;
        while (path.length() > 1 && path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        return "/report".equalsIgnoreCase(path);
    }

    /** Rename a single legacy `id` query key without changing the encoded value or other keys. */
    private static String renameQueryParameter(String rawQuery, String from, String to) {
        if (rawQuery == null || rawQuery.isEmpty()) return rawQuery;
        String[] pairs = rawQuery.split("&", -1);
        int sourceIndex = -1;
        boolean targetAlreadyPresent = false;
        for (int i = 0; i < pairs.length; i++) {
            String pair = pairs[i];
            int equals = pair.indexOf('=');
            String rawName = equals < 0 ? pair : pair.substring(0, equals);
            String decodedName;
            try {
                // The String charset overload is available at minSdk 26; the newer
                // Charset overload is not present on every supported Android runtime.
                decodedName = URLDecoder.decode(rawName, "UTF-8");
            } catch (UnsupportedEncodingException | IllegalArgumentException malformedEncoding) {
                decodedName = rawName;
            }
            if (to.equalsIgnoreCase(decodedName)) targetAlreadyPresent = true;
            if (from.equalsIgnoreCase(decodedName)) {
                if (sourceIndex >= 0) return rawQuery; // ambiguous duplicate ids fail closed
                sourceIndex = i;
            }
        }
        if (targetAlreadyPresent || sourceIndex < 0) return rawQuery;

        String pair = pairs[sourceIndex];
        int equals = pair.indexOf('=');
        pairs[sourceIndex] = to + (equals < 0 ? "" : pair.substring(equals));
        return String.join("&", pairs);
    }

    private static String normalisePath(String rawPath, String rawQuery, String rawFragment) {
        String path = (rawPath == null || rawPath.isEmpty()) ? "/" : rawPath;
        if (path.length() > 1 && path.endsWith("/")) {
            path = path.replaceAll("/+$", "");
            if (path.isEmpty()) path = "/";
        }
        return appendQueryAndFragment(path, rawQuery, rawFragment);
    }

    private static String appendQueryAndFragment(String path, String query, String fragment) {
        StringBuilder sb = new StringBuilder(path);
        if (query != null && !query.isEmpty()) {
            sb.append('?').append(query);
        }
        if (fragment != null && !fragment.isEmpty()) {
            sb.append('#').append(fragment);
        }
        return sb.toString();
    }

    private static boolean isInboxFallback(String candidate) {
        return MessengerDestinationPolicy.isInboxFallback(candidate);
    }

    /** Returns the id only for one exact /messages/<id> path, not a child or encoded path. */
    private static String messengerPathId(String candidate) {
        return MessengerDestinationPolicy.conversationIdFromPath(candidate);
    }

    private static String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) return v.trim();
        }
        return null;
    }

    private static String rawNonBlank(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) return value;
        }
        return null;
    }
}
