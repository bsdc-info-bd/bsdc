package bd.info.bsdc.app.ui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.junit.Test;

/**
 * Keeps the verified mark honest: one rule, one glyph, two recommendation
 * surfaces, and the same sentences on both platforms.
 *
 * <p>Every failure this guards against compiles and renders. A screen can ask
 * for {@code verified_until} and forget to draw the check; a second screen can
 * draw the check from its own {@code if} instead of the shared rule and disagree
 * with the first about a member whose cover lapsed at midnight; a repository can
 * widen its select and leave the decoder dropping the column on the floor; the
 * recommendation can be added to the inbox and quietly omitted from the profile,
 * or added to somebody else's profile where it asks a visitor to buy a cover
 * they do not lack; and a Bangla string can ship untranslated because nothing in
 * an Android build checks that a sentence exists in the web's locale files.
 *
 * <p>So these assertions read the sources. They are structural rather than
 * count-based wherever possible: adding a screen that draws a name does not
 * require editing this file, it only requires the new code to draw the mark.
 */
public class VerifiedMarkContractTest {

    private static final String RULE =
        "core/common/src/main/kotlin/bd/info/bsdc/app/core/common/VerifiedBadgeRule.kt";

    private static final String MARK =
        "core/designsystem/src/main/kotlin/bd/info/bsdc/app/core/designsystem/BsdcVerifiedMark.kt";

    private static final String POLICY =
        "feature/badge/src/main/kotlin/bd/info/bsdc/app/feature/badge/BadgePolicy.kt";

    private static final String FEED_REPOSITORY =
        "feature/feed/src/main/kotlin/bd/info/bsdc/app/feature/feed/FeedRepository.kt";

    private static final String DISCOVER_REPOSITORY =
        "feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/DiscoverRepository.kt";

    private static final String DISCOVER_MODELS =
        "feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/DiscoverModels.kt";

    private static final String PREFETCH =
        "core/sync/src/main/kotlin/bd/info/bsdc/app/core/sync/FeedPrefetchService.kt";

    private static final String NOTIFICATIONS =
        "feature/notifications/src/main/kotlin/bd/info/bsdc/app/feature/notifications/"
            + "NotificationsScreen.kt";

    private static final String PROFILE =
        "feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/MemberProfileScreen.kt";

    private static final String UI_PREFERENCES =
        "core/network/src/main/kotlin/bd/info/bsdc/app/core/network/AppUiPreferences.kt";

    @Test
    public void theExpiryRuleLivesInOnePlaceAndTheBadgeFeatureDelegatesToIt() throws IOException {
        String rule = read(androidRoot().resolve(RULE));
        assertTrue(
            "VerifiedBadgeRule is the one place the cover arithmetic lives; without it the feed, "
                + "search, the inbox card and the badge screens each decide for themselves",
            rule.contains("fun isCoverActive(") && rule.contains("fun nudgeVisible("));
        assertTrue(
            "the snooze is fourteen days, the web's NUDGE_SNOOZE_DAYS",
            rule.contains("NUDGE_SNOOZE_DAYS = 14L"));
        assertTrue(
            "an unloaded cover must stay distinguishable from a member who was never covered, or "
                + "the card is offered to somebody whose live cover simply has not arrived",
            rule.contains("data class Cover(") && rule.contains("fun of(profile: MemberProfile?)"));

        String policy = read(androidRoot().resolve(POLICY));
        assertTrue(
            "BadgePolicy must delegate to the shared rule rather than keep its own copy",
            policy.contains("VerifiedBadgeRule.isCoverActive(verifiedUntil, now)")
                && policy.contains("VerifiedBadgeRule.nudgeVisible(cover, dismissedAt, now)")
                && policy.contains("VerifiedBadgeRule.parseInstant(raw)"));
        // Not a ban on the comparison itself: `renewalStartsFrom` legitimately
        // reads `until.isAfter(now)`, because it mirrors the server's
        // `greatest(now(), verified_until)` under a row lock and is a different
        // question from "is this member covered". What must not exist is a
        // second *implementation* of the cover test, and the shape that betrays
        // one is a block body on the delegating function.
        int declaration = policy.indexOf("fun isCoverActive(");
        assertTrue("BadgePolicy no longer exposes isCoverActive at all", declaration > 0);
        int endOfSignature = policy.indexOf('\n', declaration);
        String signature = policy.substring(declaration, endOfSignature).trim();
        assertTrue(
            "BadgePolicy.isCoverActive must stay an expression-bodied delegation; a block body is "
                + "a second copy of the cover comparison, and two copies of one expiry is how the "
                + "app ends up showing a check on one screen and a purchase card on the next. "
                + "Found: " + signature,
            signature.endsWith("="));
        String delegated = policy.substring(endOfSignature, Math.min(policy.length(), endOfSignature + 160));
        assertTrue(
            "the delegation has to reach the shared rule. Found: " + delegated.trim(),
            delegated.contains("VerifiedBadgeRule.isCoverActive("));
    }

    @Test
    public void everySelectThatFeedsANameAsksForTheExpiry() throws IOException {
        String feed = read(androidRoot().resolve(FEED_REPOSITORY));
        assertEquals(
            "the post embed, the lean feed-card embed (FEED_POST_SELECT, 0234) and the comment "
                + "embed all have to ask for verified_until, or the glyph silently renders "
                + "nothing on that surface",
            3,
            count(feed, "profiles:author_uid(uid,username,display_name,avatar_url,verified_until)"));
        assertTrue(
            "the joined author row has to decode the column it asks for",
            feed.contains("@SerialName(\"verified_until\") val verifiedUntil: String? = null"));
        assertEquals(
            "every decode of an author join has to carry the expiry into the summary",
            3,
            count(feed, "verifiedUntil = prof.verifiedUntil,"));

        String discover = read(androidRoot().resolve(DISCOVER_REPOSITORY));
        assertTrue(
            "a member's own post list is a name surface too",
            discover.contains("profiles:author_uid(uid,username,display_name,avatar_url,verified_until)")
                && discover.contains("verifiedUntil = prof.verifiedUntil,"));

        String models = read(androidRoot().resolve(DISCOVER_MODELS));
        assertTrue(
            "global_search gained a ninth column in migration 0209; the search row has to decode "
                + "it, defaulted so a server that has not applied the migration still works",
            models.contains("@SerialName(\"verified_until\") val verifiedUntil: String? = null"));

        String prefetch = read(androidRoot().resolve(PREFETCH));
        assertTrue(
            "the offline feed is drawn from the prefetch cache, so a cached post has to carry the "
                + "expiry or the mark appears only while the network is up",
            prefetch.contains("verified_until") && prefetch.contains("verifiedUntil = prof.verifiedUntil,"));
    }

    @Test
    public void theGlyphIsDrawnBesideNamesAndDefinedOnce() throws IOException {
        String mark = read(androidRoot().resolve(MARK));
        assertTrue(
            "the glyph decides from the rule and renders nothing when the cover has ended",
            mark.contains("fun BsdcVerifiedGlyph(")
                && mark.contains("if (!VerifiedBadgeRule.isCoverActive(verifiedUntil)) return"));
        assertTrue(
            "a mark a screen reader cannot hear is a mark only some members get",
            mark.contains("contentDescription = VerifiedBadgeRule.glyphLabel(bangla)"));

        int callSites = 0;
        List<String> drawing = new ArrayList<>();
        for (Path source : mainSources()) {
            String text = read(source);
            int hits = count(text, "BsdcVerifiedGlyph(");
            if (hits > 0) {
                callSites += hits;
                drawing.add(source.getFileName().toString());
            }
        }
        // Feed card, channel card, post header, comment, collections shelf,
        // profile heading, search result: one definition plus seven call sites.
        assertTrue(
            "only " + callSites + " references to BsdcVerifiedGlyph across " + drawing
                + "; the name surfaces are the feed card, the channel card, the post header, the "
                + "comment thread, the collections shelf, the profile heading and search",
            callSites >= 8);
        assertTrue(
            "the glyph has to reach both the feed and the search surfaces: " + drawing,
            drawing.contains("FeedScreen.kt")
                && drawing.contains("PostDetailScreen.kt")
                && drawing.contains("ChannelFeedScreen.kt")
                && drawing.contains("DiscoverHubScreen.kt")
                && drawing.contains("MemberProfileScreen.kt"));
    }

    @Test
    public void theRecommendationAppearsOnBothSurfacesAndNeitherDecidesForItself() throws IOException {
        String mark = read(androidRoot().resolve(MARK));
        assertTrue(
            "the card decides its own visibility, so no surface can add a second condition",
            mark.contains("fun BsdcVerifiedNudgeCard(")
                && mark.contains("if (!VerifiedBadgeRule.nudgeVisible(cover, dismissedAt, now)) return"));

        String inbox = read(androidRoot().resolve(NOTIFICATIONS));
        String profile = read(androidRoot().resolve(PROFILE));
        assertTrue(
            "the notifications inbox has to render the card",
            inbox.contains("BsdcVerifiedNudgeCard("));
        assertTrue(
            "a member's own profile has to render the card",
            profile.contains("BsdcVerifiedNudgeCard("));
        assertFalse(
            "the inbox must not re-implement the condition; it passes what it knows and the rule "
                + "answers",
            inbox.contains("isCoverActive") || inbox.contains("nudgeVisible("));
        assertFalse(
            "the profile must not re-implement the condition either",
            profile.contains("nudgeVisible("));

        // A nudge on somebody else's page asks a visitor to buy a cover they do
        // not lack, so the profile's card has to sit inside its own-profile branch.
        int nudgeItem = profile.indexOf("item(\"badgeNudge\")");
        assertTrue("the profile no longer renders the nudge as a list item", nudgeItem > 0);
        String before = profile.substring(Math.max(0, nudgeItem - 240), nudgeItem);
        assertTrue(
            "the profile's recommendation must be guarded by the own-profile check, and it is not: "
                + before,
            before.contains("if (isSelf)"));

        assertTrue(
            "the inbox card has to take the member's own cover from the session, wrapped so an "
                + "unloaded profile is not read as no badge",
            read(androidRoot().resolve("app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAppShell.kt"))
                .contains("badgeCover = VerifiedBadgeRule.Cover.of(authState.profile)"));
    }

    @Test
    public void theDismissalIsOnePreferenceSharedByBothSurfaces() throws IOException {
        String prefs = read(androidRoot().resolve(UI_PREFERENCES));
        assertTrue(
            "the dismissal is a preference of this device, stored beside the theme and language",
            prefs.contains("badge_nudge_dismissed_at")
                && prefs.contains("fun getBadgeNudgeDismissedAt(")
                && prefs.contains("fun setBadgeNudgeDismissedAt("));

        for (String surface : new String[] {NOTIFICATIONS, PROFILE}) {
            String text = read(androidRoot().resolve(surface));
            assertTrue(
                surface + " has to read the shared dismissal, or the two surfaces snooze separately",
                text.contains("AppUiPreferences.getBadgeNudgeDismissedAt("));
            assertTrue(
                surface + " has to write the shared dismissal",
                text.contains("AppUiPreferences.setBadgeNudgeDismissedAt("));
        }
    }

    @Test
    public void bothPlatformsSayTheSameSentences() throws IOException {
        String rule = read(androidRoot().resolve(RULE));
        String english = read(repoRoot().resolve("main-site/src/i18n/locales/en.ts"));
        String bangla = read(repoRoot().resolve("main-site/src/i18n/locales/bn.ts"));

        String[][] pairs = {
            {"NUDGE_TITLE_EN = \"Verified badge\"", "Verified badge"},
            {"NUDGE_BODY_EN = \"See the plans and apply.\"", "See the plans and apply."},
            {"NUDGE_ACTION_EN = \"See plans\"", "See plans"},
            {"NUDGE_DISMISS_EN = \"Not now\"", "Not now"},
        };
        for (String[] pair : pairs) {
            assertTrue("the Android rule no longer says " + pair[0], rule.contains(pair[0]));
            assertTrue("the web no longer says " + pair[1], english.contains(pair[1]));
        }

        String[][] banglaPairs = {
            {"NUDGE_TITLE_BN = \"ভেরিফাইড ব্যাজ\"", "ভেরিফাইড ব্যাজ"},
            {"NUDGE_BODY_BN = \"প্ল্যান দেখুন এবং আবেদন করুন।\"", "প্ল্যান দেখুন এবং আবেদন করুন।"},
            {"NUDGE_ACTION_BN = \"প্ল্যান দেখুন\"", "প্ল্যান দেখুন"},
            {"NUDGE_DISMISS_BN = \"এখন নয়\"", "এখন নয়"},
            {"GLYPH_LABEL_BN = \"যাচাইকৃত\"", "যাচাইকৃত"},
        };
        for (String[] pair : banglaPairs) {
            assertTrue("the Android rule no longer says " + pair[0], rule.contains(pair[0]));
            assertTrue(
                "the web's Bangla locale no longer says " + pair[1] + ", so the two platforms have "
                    + "drifted in the language most members read",
                bangla.contains(pair[1]));
        }

        // The glyph's word is the pill's word on the web, not a new coinage.
        assertTrue(
            "the web pill says 'Verified' and the Android glyph must say the same",
            english.contains("verified: 'Verified'") && rule.contains("GLYPH_LABEL_EN = \"Verified\""));
    }

    @Test
    public void theSearchWideningIsProvenByAMigrationAndAHarness() throws IOException {
        Path migration =
            repoRoot().resolve("supabase/migrations/0209_bsdc_verified_name_check.sql");
        assertTrue(
            "search only carries the mark because 0209 widened global_search; without the "
                + "migration the ninth column is a decode-time null on every row",
            Files.isRegularFile(migration));
        String sql = read(migration);
        assertTrue(
            "the widened search has to be a new function: CREATE OR REPLACE cannot change a return "
                + "type, and dropping the old name would make the second pass over 0017 and 0050 "
                + "fail with 42P13, which is the replayability t48 exists to prove",
            sql.contains("create or replace function public.global_search_v2(")
                && sql.contains("verified_until timestamptz")
                && sql.contains("grant execute on function public.global_search_v2(text, text[], integer)"));
        assertTrue(
            "the eight-column name has to stay a projection of the widened one, not a second copy "
                + "of the query: two bodies is how a filter gets lost from one of them",
            sql.contains("from public.global_search_v2(p_query, p_kinds, p_limit)"));
        assertTrue(
            "the widened body is 0050's, whose deleted_at filter keeps a member's deleted post out "
                + "of search - the first draft of this migration was written against 0017 and lost it",
            sql.contains("and p.deleted_at is null"));

        Path harness = repoRoot().resolve("main-site/scripts/db-prove/t119.mjs");
        assertTrue("t119 proves the widened search on PGlite", Files.isRegularFile(harness));
        assertTrue(
            "a harness nobody registered is a harness CI never runs",
            read(repoRoot().resolve("main-site/scripts/db-prove/run.mjs")).contains("t119"));
    }

    /** Counts non-overlapping occurrences. */
    private int count(String haystack, String needle) {
        int hits = 0;
        int from = 0;
        while (true) {
            int at = haystack.indexOf(needle, from);
            if (at < 0) {
                return hits;
            }
            hits++;
            from = at + needle.length();
        }
    }

    /** Every production Kotlin source in the app, excluding build output and tests. */
    private List<Path> mainSources() throws IOException {
        List<Path> sources = new ArrayList<>();
        try (Stream<Path> paths = Files.walk(androidRoot())) {
            paths.forEach(path -> {
                String name = path.toString().replace('\\', '/');
                if (name.endsWith(".kt") && name.contains("/src/main/") && !name.contains("/build/")) {
                    sources.add(path);
                }
            });
        }
        return sources;
    }

    /**
     * Reads a source file line by line.
     *
     * <p>Not {@code Files.readString}: unit tests compile against {@code android.jar} as well as
     * the JDK, and Android's {@code java.nio.file.Files} carries the OpenJDK 8 surface.
     */
    private String read(Path path) throws IOException {
        StringBuilder out = new StringBuilder();
        for (String line : Files.readAllLines(path, StandardCharsets.UTF_8)) {
            out.append(line).append('\n');
        }
        return out.toString();
    }

    /** Gradle runs unit tests with the module directory as the working directory. */
    private Path androidRoot() {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null) {
            if (Files.isRegularFile(dir.resolve("settings.gradle.kts"))
                && Files.isDirectory(dir.resolve("app/src/main"))) {
                return dir;
            }
            dir = dir.getParent();
        }
        throw new IllegalStateException(
            "could not locate the android-app root from " + Path.of("").toAbsolutePath());
    }

    /** The monorepo root, for the migration and the web locale files. */
    private Path repoRoot() {
        Path root = androidRoot().getParent();
        if (root == null || !Files.isDirectory(root.resolve("main-site/src"))) {
            throw new IllegalStateException(
                "could not locate the repository root above " + androidRoot());
        }
        return root;
    }
}
