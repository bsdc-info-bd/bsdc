package bd.info.bsdc.app.ui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.Test;

/**
 * Keeps every screen's way back honest.
 *
 * <p>A missing or dead back arrow is the one navigation bug nobody reports precisely: the member
 * just says "back does not work on some screens", because the failure is scattered - a new screen
 * forgets the arrow, a shared header loses it, a destination is added to the nav graph without an
 * {@code onBack}, or an arrow is wired to an empty lambda. Each of those compiles, renders, and
 * passes every other test in the app.
 *
 * <p>These assertions scan the sources instead, so the whole class of bug fails the build. They are
 * structural rather than count-based on purpose: adding a route or a screen does not require
 * editing this file, it only requires the new code to offer a way back.
 */
public class BackNavigationContractTest {

    /** Any back-pointing glyph this app uses for a top-bar return affordance. */
    private static final Pattern ARROW =
        Pattern.compile("\\b(?:ArrowBack|ArrowBackIos|KeyboardArrowLeft|ChevronLeft)\\b");

    /**
     * The shared control that now owns that glyph on every screen.
     *
     * <p>Thirty-seven separately-grown back arrows had drifted: most carried no content
     * description at all, the tap target was the glyph alone, and over a cover photograph a bare
     * arrow has no guaranteed contrast. {@code BsdcBackButton} is the single place those four
     * properties are decided now, so a screen rendering it counts as rendering an arrow here, and
     * {@link #theBackGlyphLivesInOnePlaceAndEveryScreenUsesIt} forbids the glyph anywhere else.
     */
    private static final Pattern SHARED_BACK = Pattern.compile("\\bBsdcBackButton\\s*\\(");

    /** A parameter that means "the caller wants a way back". */
    private static final Pattern BACK_PARAM = Pattern.compile("\\b(?:onBack|onNavigateBack)\\s*:");

    /** Only declarations at column zero: a nested local {@code fun} must not end its parent. */
    private static final Pattern TOP_LEVEL_FUN =
        Pattern.compile(
            "^(?:(?:private|internal|public)\\s+)?fun\\s+(?:<[^>]*>\\s*)?(?:[\\w<>.]+\\.)?(\\w+)\\s*\\(",
            Pattern.MULTILINE);

    /**
     * Members of an {@code object} or class body too, for files whose declarations are all nested.
     * Leading indentation is allowed here and only here.
     */
    private static final Pattern ANY_FUN =
        Pattern.compile(
            "^[ \\t]*(?:(?:private|internal|public|protected)\\s+)?fun\\s+(?:<[^>]*>\\s*)?"
                + "(?:[\\w<>.]+\\.)?(\\w+)\\s*\\(",
            Pattern.MULTILINE);

    /** Passing the callback straight through to whatever renders the bar. */
    private static final Pattern DELEGATES_BACK =
        Pattern.compile("onBack\\s*=\\s*onBack|onBack\\s*=\\s*\\{[^}]*\\bonBack\\b");

    private static final Pattern DESTINATION = Pattern.compile("composable<BsdcRoute\\.(\\w+)");

    /**
     * Destinations that legitimately have no back arrow.
     *
     * <p>{@code TabRoot} hosts the five tabs: it is the graph's start destination, and its own
     * {@code BackHandler} unwinds a secondary tab to Home before the app exits. {@code
     * AccessRestricted} is shown to a suspended or restricted account, where the only meaningful
     * action is signing out - offering "back" into an app the member cannot use would be a lie.
     */
    private static final Set<String> DESTINATIONS_WITHOUT_BACK =
        new LinkedHashSet<>(Arrays.asList("TabRoot", "AccessRestricted"));

    @Test
    public void everyScreenThatTakesABackParamOffersAWayBack() throws IOException {
        Map<String, String> takingBack = new LinkedHashMap<>();
        Set<String> rendersArrow = new LinkedHashSet<>();
        for (Path source : mainSources()) {
            for (Map.Entry<String, String> declaration : declarations(read(source)).entrySet()) {
                String name = declaration.getKey();
                String body = declaration.getValue();
                if (!BACK_PARAM.matcher(parameterList(body)).find()) {
                    continue;
                }
                takingBack.put(name, body);
                if (ARROW.matcher(body).find() || SHARED_BACK.matcher(body).find()) {
                    rendersArrow.add(name);
                }
            }
        }

        assertTrue(
            "the scanner found only " + takingBack.size() + " composables taking a back param; this "
                + "app has dozens, so the scan itself is broken and this test would pass vacuously",
            takingBack.size() >= 30);

        List<String> stranded = new ArrayList<>();
        int delegated = 0;
        for (Map.Entry<String, String> entry : takingBack.entrySet()) {
            String name = entry.getKey();
            if (rendersArrow.contains(name)) {
                continue;
            }
            String target = delegatedBackTarget(entry.getValue(), rendersArrow);
            if (target == null) {
                stranded.add(name);
            } else {
                delegated++;
            }
        }

        assertEquals(
            "these composables accept a back callback but render no arrow and delegate to nothing "
                + "that does, so the member has no on-screen way back: " + stranded,
            0,
            stranded.size());
        assertTrue(
            "screens that share a header (the market create scaffold, the channel header) should be "
                + "resolved as delegating rather than stranded; found " + delegated,
            delegated >= 5);
    }

    @Test
    public void theSharedCreateAndChannelHeadersStillRenderTheArrow() throws IOException {
        // Five create screens and the channel timeline have no arrow of their own: they hand
        // `onBack` to a shared header. Deleting the glyph there strands six screens at once, and
        // nothing else in the build would say which ones.
        Set<String> rendersArrow = new LinkedHashSet<>();
        for (Path source : mainSources()) {
            for (Map.Entry<String, String> declaration : declarations(read(source)).entrySet()) {
                String body = declaration.getValue();
                if (ARROW.matcher(body).find() || SHARED_BACK.matcher(body).find()) {
                    rendersArrow.add(declaration.getKey());
                }
            }
        }
        // The glyph itself moved into BsdcBackButton; what these two must keep is rendering the
        // shared control, because deleting it there strands six screens at once and nothing else
        // in the build would say which ones.
        assertTrue(
            "MkCreateScaffold renders the back button for the event, gig, group, job and project "
                + "create screens - it must keep it",
            rendersArrow.contains("MkCreateScaffold"));
        assertTrue(
            "MkChannelHeader renders the back button for ChannelFeedScreen - it must keep it",
            rendersArrow.contains("MkChannelHeader"));
    }

    @Test
    public void everyNavigableDestinationWiresOnBack() throws IOException {
        String shell = read(shellPath());
        // A Matcher is stateful, so the route and the offset are copied out during the single pass
        // over the file; keeping the Matcher itself and asking it later would throw.
        List<String> routes = new ArrayList<>();
        List<Integer> starts = new ArrayList<>();
        Matcher matcher = DESTINATION.matcher(shell);
        while (matcher.find()) {
            routes.add(matcher.group(1));
            starts.add(matcher.start());
        }
        assertTrue(
            "only " + routes.size() + " destinations were found in the nav graph; the scan is "
                + "broken and this test would pass vacuously",
            routes.size() >= 25);

        List<String> unwired = new ArrayList<>();
        for (int i = 0; i < routes.size(); i++) {
            String route = routes.get(i);
            if (DESTINATIONS_WITHOUT_BACK.contains(route)) {
                continue;
            }
            int end = i + 1 < routes.size() ? starts.get(i + 1) : shell.length();
            String block = shell.substring(starts.get(i), end);
            if (!block.contains("onBack")) {
                unwired.add(route);
            }
        }
        assertEquals(
            "these destinations never receive an onBack, so their screen cannot leave: " + unwired,
            0,
            unwired.size());
    }

    @Test
    public void theTwoDestinationsWithoutAnArrowStillHandleSystemBack() throws IOException {
        String shell = read(shellPath());
        // TabRoot has no arrow by design, so the system gesture has to do the unwinding: a
        // secondary tab returns to Home instead of closing the app.
        String tabRoot = blockFor(shell, "TabRoot");
        assertTrue(
            "TabRoot must keep its BackHandler, or pressing back on Explore/Messages/Create exits "
                + "the app instead of returning to Home",
            tabRoot.contains("BackHandler(enabled = selectedTab != MainTab.HOME)"));
        // AccessRestricted offers sign-out instead of back; that affordance has to exist.
        String restricted = blockFor(shell, "AccessRestricted");
        assertTrue(
            "AccessRestricted must still offer onSignOut, since it deliberately has no back arrow",
            restricted.contains("onSignOut"));
    }

    @Test
    public void backIsDebouncedAndFallsBackToTheTabRoot() throws IOException {
        String shell = read(shellPath());
        assertTrue(
            "safeNavigateBack is the single way back for every arrow; it must keep debouncing, or a "
                + "double-tap during the 180ms transition pops two screens",
            shell.contains("if (now - lastBackAtMs < BACK_DEBOUNCE_MS) return"));
        assertTrue(
            "safeNavigateBack must pop the back stack",
            shell.contains("val popped = navController.popBackStack()"));
        assertTrue(
            "safeNavigateBack must fall back to TabRoot when there is nothing to pop, which is what "
                + "happens when the app is opened straight into a deep link or a notification",
            shell.contains("if (!popped) {") && shell.contains("selectedTab = MainTab.HOME"));
        assertTrue(
            "no destination may be handed an empty onBack",
            !shell.contains("onBack = {}"));
    }

    @Test
    public void noBackArrowIsWiredToAnEmptyClick() throws IOException {
        List<String> dead = new ArrayList<>();
        int affordances = 0;
        for (Path source : mainSources()) {
            String code = stripCommentsAndStrings(read(source));
            List<Integer> anchors = new ArrayList<>();
            Matcher arrow = ARROW.matcher(code);
            while (arrow.find()) {
                anchors.add(arrow.start());
            }
            Matcher shared = SHARED_BACK.matcher(code);
            while (shared.find()) {
                anchors.add(shared.start());
            }
            for (int at : anchors) {
                affordances++;
                int from = Math.max(0, at - 400);
                String before = code.substring(from, at);
                Matcher click = Pattern.compile("onClick\\s*=\\s*(\\{\\s*\\}|\\{|[\\w.]+)").matcher(before);
                String last = null;
                while (click.find()) {
                    last = click.group(1);
                }
                if (last != null && last.replaceAll("\\s", "").equals("{}")) {
                    dead.add(source.getFileName() + ":" + lineOf(code, at));
                }
            }
        }
        assertTrue(
            "only " + affordances + " back affordances were found; the scan is broken and this "
                + "test would pass vacuously",
            affordances >= 20);
        assertEquals("these back affordances are wired to an empty onClick: " + dead, 0, dead.size());
    }

    /**
     * The glyph, the size and the label are decided in exactly one place now.
     *
     * <p>This is the regression the member actually reported: every screen's back control was its
     * own little drawing, so "too small to hit" and "silent under TalkBack" were true on most
     * screens and false on a few, with nothing in the build able to say which. Collapsing them
     * into {@code BsdcBackButton} fixes the fleet once; these assertions are what stop it growing
     * back one screen at a time.
     */
    @Test
    public void theBackGlyphLivesInOnePlaceAndEveryScreenUsesIt() throws IOException {
        List<String> withGlyph = new ArrayList<>();
        int sharedCalls = 0;
        for (Path source : mainSources()) {
            String code = stripCommentsAndStrings(read(source));
            if (ARROW.matcher(code).find()) {
                withGlyph.add(source.getFileName().toString());
            }
            Matcher shared = SHARED_BACK.matcher(code);
            while (shared.find()) {
                sharedCalls++;
            }
        }
        assertEquals(
            "a back glyph outside BsdcBackButton is a back control that can drift from every "
                + "other one in size, label and contrast: " + withGlyph,
            "[BsdcBackButton.kt]",
            withGlyph.toString());
        assertTrue(
            "only " + sharedCalls + " screens use the shared back button; the app has dozens, so "
                + "the scan is broken and this test would pass vacuously",
            sharedCalls >= 30);

        String button = read(androidRoot().resolve(
            "core/designsystem/src/main/kotlin/bd/info/bsdc/app/core/designsystem/"
                + "BsdcBackButton.kt"));
        assertTrue(
            "the disc and the tap target must stay the same 48dp: the visible control is the "
                + "target, which is the Material minimum met without an invisible padding trick",
            button.contains("BACK_TARGET = 48.dp"));
        assertTrue(
            "the button must carry a real content description, or a screen reader announces "
                + "nothing on the control a blind member needs most",
            button.contains("contentDescription = label"));
        assertTrue(
            "the label must exist in Bangla, the language the theme defaults to",
            button.contains("ফিরে যান"));
        assertTrue("the label must exist in English too", button.contains("BACK_LABEL_EN = \"Back\""));
    }

    /**
     * The debounce must be armed by a press that moved, never before.
     *
     * <p>Arming it first means a press that could not move anywhere - nothing left to pop while
     * already on Home - still swallows the next one, so a member who taps twice because the first
     * tap looked dead gets two no-ops. That is the difference between "back is slow" and "back does
     * nothing", which is how the report arrives.
     */
    @Test
    public void aPressThatCannotMoveDoesNotArmTheDebounce() throws IOException {
        String shell = read(shellPath());
        assertTrue(
            "the debounce window must be a named constant so the reason for it stays readable",
            shell.contains("private const val BACK_DEBOUNCE_MS = 180L"));
        assertTrue(shell.contains("if (now - lastBackAtMs < BACK_DEBOUNCE_MS) return"));
        assertTrue(
            "a press with nothing to pop while already on Home must return before arming the guard",
            shell.contains("if (!popped && selectedTab == MainTab.HOME) {"));
        assertEquals(
            "the timestamp is written exactly once, after the press has moved somewhere",
            1,
            occurrences(shell, "lastBackAtMs = now"));
        assertTrue(
            "and that write must come after the pop, not before it",
            shell.indexOf("lastBackAtMs = now") > shell.indexOf("navController.popBackStack()"));
    }

    @Test
    public void predictiveBackIsEnabled() throws IOException {
        String manifest =
            read(androidRoot().resolve("app/src/main/AndroidManifest.xml"));
        assertTrue(
            "the manifest must opt into the predictive back gesture, or Android 13+ shows no "
                + "preview and the system gesture fights the in-app BackHandlers",
            manifest.contains("android:enableOnBackInvokedCallback=\"true\""));
    }

    @Test
    public void navigationTransitionsRespectReducedMotion() throws IOException {
        String graph = read(androidRoot().resolve(
            "app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcNavGraph.kt"));
        Map<String, String> transitions = declarations(graph, true);
        for (String direction : Arrays.asList("enter", "exit", "popEnter", "popExit")) {
            String body = transitions.get(direction);
            assertTrue(
                "BsdcNavTransitions." + direction + " is missing: the NavHost asks for all four",
                body != null);
            assertTrue(
                "BsdcNavTransitions." + direction + " must take the member's reduced-motion "
                    + "preference into account",
                body.contains("reducedMotion"));
            assertTrue(
                "BsdcNavTransitions." + direction + " must offer a None transition, or a member who "
                    + "asked for reduced motion still gets a slide on every back press",
                body.contains(".None"));
        }
        String shell = read(shellPath());
        for (String slot : Arrays.asList("enterTransition", "exitTransition",
            "popEnterTransition", "popExitTransition")) {
            assertTrue(
                "the NavHost must pass " + slot + " through BsdcNavTransitions, or back feels "
                    + "different from forward",
                shell.contains(slot + " = { BsdcNavTransitions."));
        }
    }

    // --- helpers -------------------------------------------------------------

    private int occurrences(String haystack, String needle) {
        int total = 0;
        int from = 0;
        while (true) {
            int at = haystack.indexOf(needle, from);
            if (at < 0) {
                return total;
            }
            total++;
            from = at + needle.length();
        }
    }

    /** The shared header a screen hands its back callback to, or {@code null} if it keeps its own. */
    private String delegatedBackTarget(String body, Set<String> rendersArrow) {
        if (!DELEGATES_BACK.matcher(body).find()) {
            return null;
        }
        Matcher call = Pattern.compile("\\b(\\w+)\\s*\\(").matcher(body);
        while (call.find()) {
            if (rendersArrow.contains(call.group(1))) {
                return call.group(1);
            }
        }
        return null;
    }

    /** The {@code composable<BsdcRoute.X>} block for a route, sliced to the next destination. */
    private String blockFor(String shell, String route) {
        Matcher matcher = DESTINATION.matcher(shell);
        int start = -1;
        int end = shell.length();
        while (matcher.find()) {
            if (start >= 0) {
                end = matcher.start();
                break;
            }
            if (matcher.group(1).equals(route)) {
                start = matcher.start();
            }
        }
        assertTrue("no composable<BsdcRoute." + route + "> in the nav graph", start >= 0);
        return shell.substring(start, end);
    }

    /** Everything from the opening paren to its match: the declaration's parameter list. */
    private String parameterList(String body) {
        int open = body.indexOf('(');
        if (open < 0) {
            return "";
        }
        int depth = 0;
        for (int i = open; i < body.length(); i++) {
            char c = body.charAt(i);
            if (c == '(') {
                depth++;
            } else if (c == ')') {
                depth--;
                if (depth == 0) {
                    return body.substring(open, i + 1);
                }
            }
        }
        return body.substring(open);
    }

    /**
     * Top-level declarations by name, each with the source up to the next one.
     *
     * <p>Only column-zero {@code fun}s start a declaration: a nested local function inside a screen
     * would otherwise end the screen's body early and hide the arrow that screen really renders.
     */
    private Map<String, String> declarations(String source) {
        return declarations(source, false);
    }

    /** @param allowIndented also treat members of an object or class body as declarations. */
    private Map<String, String> declarations(String source, boolean allowIndented) {
        Map<String, String> out = new LinkedHashMap<>();
        List<Integer> starts = new ArrayList<>();
        List<String> names = new ArrayList<>();
        Matcher matcher = (allowIndented ? ANY_FUN : TOP_LEVEL_FUN).matcher(source);
        while (matcher.find()) {
            starts.add(matcher.start());
            names.add(matcher.group(1));
        }
        for (int i = 0; i < starts.size(); i++) {
            int end = i + 1 < starts.size() ? starts.get(i + 1) : source.length();
            // An overload keeps the last body; the arrow check is per name, which is what the
            // delegation rule needs anyway.
            out.put(names.get(i), source.substring(starts.get(i), end));
        }
        return out;
    }

    /**
     * Blanks string and character literals and removes comments, keeping line breaks.
     *
     * <p>Without this, a comment that mentions a glyph - several explain why a chevron was *not*
     * used - reads as a rendered arrow, and a URL in a string reads as a comment start.
     */
    private String stripCommentsAndStrings(String source) {
        StringBuilder out = new StringBuilder(source.length());
        int i = 0;
        while (i < source.length()) {
            if (source.startsWith("\"\"\"", i)) {
                int end = source.indexOf("\"\"\"", i + 3);
                i = blank(out, source, i, end < 0 ? source.length() : end + 3);
            } else if (source.charAt(i) == '"') {
                int j = i + 1;
                while (j < source.length() && source.charAt(j) != '"') {
                    j += source.charAt(j) == '\\' ? 2 : 1;
                }
                i = blank(out, source, i, Math.min(j + 1, source.length()));
            } else if (source.charAt(i) == '\'') {
                int j = i + 1;
                while (j < source.length() && source.charAt(j) != '\'') {
                    j += source.charAt(j) == '\\' ? 2 : 1;
                }
                i = blank(out, source, i, Math.min(j + 1, source.length()));
            } else if (source.startsWith("//", i)) {
                int end = source.indexOf('\n', i);
                i = blank(out, source, i, end < 0 ? source.length() : end);
            } else if (source.startsWith("/*", i)) {
                int end = source.indexOf("*/", i + 2);
                i = blank(out, source, i, end < 0 ? source.length() : end + 2);
            } else {
                out.append(source.charAt(i));
                i++;
            }
        }
        return out.toString();
    }

    /** Replaces {@code source[from, to)} with spaces, preserving newlines; returns {@code to}. */
    private int blank(StringBuilder out, String source, int from, int to) {
        for (int k = from; k < to; k++) {
            out.append(source.charAt(k) == '\n' ? '\n' : ' ');
        }
        return to;
    }

    private int lineOf(String source, int offset) {
        int line = 1;
        for (int i = 0; i < offset && i < source.length(); i++) {
            if (source.charAt(i) == '\n') {
                line++;
            }
        }
        return line;
    }

    private Path shellPath() {
        return androidRoot().resolve(
            "app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAppShell.kt");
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
     * Not {@code Files.readString}: unit tests compile against {@code android.jar} as well as the
     * JDK, and Android's {@code java.nio.file.Files} carries the OpenJDK 8 surface, so a Java 11
     * method is "cannot find symbol" here even though the toolchain is 21 and {@code Path.of} -
     * added to Android in API 33 - resolves fine. {@code readAllLines} is the exact API the
     * neighbouring baseline-profile contract test already compiles and runs with.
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
}
