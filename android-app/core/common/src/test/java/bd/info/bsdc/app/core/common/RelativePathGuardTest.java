package bd.info.bsdc.app.core.common;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class RelativePathGuardTest {

    @Test
    public void acceptsOrdinaryInternalPaths() {
        assertTrue(RelativePathGuard.isSafe("/"));
        assertTrue(RelativePathGuard.isSafe("/streak?source=reminder"));
        assertTrue(RelativePathGuard.isSafe("/p/বাংলা"));
        assertTrue(RelativePathGuard.isSafe("/p/foo+bar"));
        assertTrue(RelativePathGuard.isSafe("/p/foo%2Bbar"));
    }

    @Test
    public void rejectsTraversalAndAmbiguousEncoding() {
        for (String hostile : new String[] {
            "https://evil.test/phish", "//evil.test/phish", "/\\evil.test/phish",
            "/../admin", "/%2e%2e/admin", "/%252e%252e/admin", "/streak/../admin",
            "/p/foo%2Fbar", "/p/foo%252Fbar", "/p/foo%3Fbar", "/p/foo%23bar",
            "/p/foo%20bar", "/p/foo%", "/p/foo\n/bar"
        }) {
            assertFalse("hostile path must be refused: " + hostile, RelativePathGuard.isSafe(hostile));
        }
    }
}
