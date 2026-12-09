package bd.info.bsdc.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.Test;

/**
 * Keeps {@code app/src/main/baseline-prof.txt} honest.
 *
 * <p>A baseline profile is the one build artifact that fails silently: ART simply ignores a rule
 * that matches nothing, so a renamed screen or an uninstalled ProfileInstaller leaves the release
 * build looking fine while cold start quietly falls back to the interpreter. These assertions turn
 * that drift into a red unit test on every push.
 *
 * <p>Profile grammar accepted here is the ART human-readable format AGP merges into the release
 * APK: {@code Lpkg/Class;} for a whole class, optional {@code H}/{@code S}/{@code P} flags plus
 * {@code ->name(signature)} for a single method, and {@code #} comments.
 */
public class BaselineProfileContractTest {

    private static final Pattern CLASS_RULE = Pattern.compile("^L[a-zA-Z0-9_/$]+;$");
    /** Hot/Startup/Post-startup flags are optional in the ART format, so allow zero or more. */
    private static final Pattern METHOD_RULE =
        Pattern.compile("^[HSP]*L[a-zA-Z0-9_/$]+;->[a-zA-Z0-9_<>$]+\\([a-zA-Z0-9_\\[$;/]*\\)[a-zA-Z0-9_\\[$;/]*$");
    private static final Pattern DESCRIPTOR = Pattern.compile("L([a-zA-Z0-9_/$]+);");

    /** Rules that must survive any regeneration: the process start path itself. */
    private static final String[] STARTUP_RULES = {
        "HSPLbd/info/bsdc/app/BsdcApplication;-><init>()V",
        "HSPLbd/info/bsdc/app/BsdcApplication;->onCreate()V",
        "HSPLbd/info/bsdc/app/MainActivity;-><init>()V",
        "HSPLbd/info/bsdc/app/MainActivity;->onCreate(Landroid/os/Bundle;)V",
        "HSPLbd/info/bsdc/app/di/BsdcAppContainer;-><init>(Landroid/content/Context;)V",
    };

    @Test
    public void profileExistsAndIsSubstantial() throws IOException {
        List<String> rules = ruleLines();
        assertTrue(
            "baseline profile should cover the startup path, the screens and the Compose/Coil hot "
                + "paths; found only " + rules.size() + " rules",
            rules.size() >= 150);
    }

    @Test
    public void everyLineIsACommentOrValidProfileGrammar() throws IOException {
        Path profile = profilePath();
        List<String> lines = Files.readAllLines(profile, StandardCharsets.UTF_8);
        for (int i = 0; i < lines.size(); i++) {
            String line = lines.get(i).trim();
            if (line.isEmpty() || line.startsWith("#")) {
                continue;
            }
            assertTrue(
                profile.getFileName() + ":" + (i + 1) + " is not valid ART profile syntax: " + line,
                CLASS_RULE.matcher(line).matches() || METHOD_RULE.matcher(line).matches());
        }
    }

    @Test
    public void profileHasNoDuplicateRules() throws IOException {
        Set<String> seen = new HashSet<>();
        List<String> duplicates = new ArrayList<>();
        for (String rule : ruleLines()) {
            if (!seen.add(rule)) {
                duplicates.add(rule);
            }
        }
        assertEquals("duplicate profile rules: " + duplicates, 0, duplicates.size());
    }

    @Test
    public void startupPathIsPinnedMethodByMethod() throws IOException {
        Set<String> rules = new HashSet<>(ruleLines());
        for (String required : STARTUP_RULES) {
            assertTrue(
                "cold start regresses without " + required + " - regenerate the profile instead of "
                    + "deleting the rule",
                rules.contains(required));
        }
    }

    /**
     * Every app-class rule must still point at a real source file. This is the check that catches a
     * renamed screen: the rule keeps parsing, ART keeps ignoring it, and only this test notices.
     */
    @Test
    public void everyAppClassRuleMapsToARealSourceFile() throws IOException {
        Path androidRoot = androidRoot();
        Set<String> sourceKeys = collectSourceKeys(androidRoot);
        assertFalse("no Kotlin/Java sources found under " + androidRoot, sourceKeys.isEmpty());

        List<String> missing = new ArrayList<>();
        for (String rule : ruleLines()) {
            Matcher matcher = DESCRIPTOR.matcher(rule);
            if (!matcher.find()) {
                continue;
            }
            String binaryName = matcher.group(1);
            if (!binaryName.startsWith("bd/info/bsdc/app/")) {
                // Library rules (androidx, coil3, okhttp3, kotlinx) are version-pinned elsewhere and
                // are discarded by the toolchain when they stop matching; they are not source files.
                continue;
            }
            String filePath = binaryName;
            // A top-level composable file also produces a `FileNameKt` facade class; both rules
            // resolve to the same source file.
            if (filePath.endsWith("Kt")) {
                filePath = filePath.substring(0, filePath.length() - 2);
            }
            if (!sourceKeys.contains(filePath)) {
                missing.add(rule);
            }
        }
        if (!missing.isEmpty()) {
            fail(
                "baseline profile references app classes with no source file (renamed or deleted?): "
                    + missing
                    + " - regenerate app/src/main/baseline-prof.txt");
        }
    }

    /**
     * The profile is dead weight unless ProfileInstaller compiles it on first launch, and it is only
     * merged into builds that go through R8. Both halves are declared in Gradle, so pin them here.
     */
    @Test
    public void profileInstallerAndMinificationStayWired() throws IOException {
        Path androidRoot = androidRoot();
        String catalog = read(androidRoot.resolve("gradle/libs.versions.toml"));
        String appBuild = read(androidRoot.resolve("app/build.gradle.kts"));

        assertTrue(
            "libs.versions.toml must keep the androidx.profileinstaller coordinates",
            catalog.contains("androidx.profileinstaller") && catalog.contains("profileinstaller = \""));
        assertTrue(
            "app/build.gradle.kts must depend on ProfileInstaller, otherwise the merged baseline "
                + "profile is never compiled by ART on device",
            appBuild.contains("libs.androidx.profileinstaller"));
        assertTrue(
            "the release build must keep isMinifyEnabled: baseline profiles are rewritten through R8",
            appBuild.contains("isMinifyEnabled = true"));
    }

    @Test
    public void releaseBuildIsPartOfTheAlwaysOnCiGate() throws IOException {
        String workflow = read(androidRoot().getParent().resolve(".github/workflows/android.yml"));
        assertTrue(
            "the push/PR job must build :app:assembleRelease so the baseline profile and R8 rules "
                + "are verified on every push, not only when a release tag is cut",
            workflow.contains(":app:assembleRelease"));
    }

    // --- helpers -------------------------------------------------------------

    private List<String> ruleLines() throws IOException {
        List<String> rules = new ArrayList<>();
        for (String line : Files.readAllLines(profilePath(), StandardCharsets.UTF_8)) {
            String trimmed = line.trim();
            if (!trimmed.isEmpty() && !trimmed.startsWith("#")) {
                rules.add(trimmed);
            }
        }
        return rules;
    }

    private Path profilePath() {
        return androidRoot().resolve("app/src/main/baseline-prof.txt");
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

    /** Relative source paths without extension, e.g. {@code bd/info/bsdc/app/ui/BsdcAppShell}. */
    private Set<String> collectSourceKeys(Path androidRoot) throws IOException {
        Set<String> keys = new HashSet<>();
        try (Stream<Path> paths = Files.walk(androidRoot)) {
            paths.forEach(path -> {
                String fileName = path.getFileName().toString();
                if (!fileName.endsWith(".kt") && !fileName.endsWith(".java")) {
                    return;
                }
                String relative = androidRoot.relativize(path).toString().replace('\\', '/');
                for (String segment : relative.split("/")) {
                    if (segment.equals("build") || segment.equals(".gradle") || segment.equals(".git")) {
                        return;
                    }
                }
                int marker = relative.indexOf("src/main/");
                if (marker < 0) {
                    return;
                }
                String tail = relative.substring(marker + "src/main/".length());
                for (String root : new String[] {"kotlin/", "java/"}) {
                    if (tail.startsWith(root)) {
                        tail = tail.substring(root.length());
                        break;
                    }
                }
                keys.add(tail.substring(0, tail.lastIndexOf('.')));
            });
        }
        return keys;
    }

    private String read(Path path) throws IOException {
        assertTrue("missing " + path, Files.isRegularFile(path));
        return new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
    }
}
