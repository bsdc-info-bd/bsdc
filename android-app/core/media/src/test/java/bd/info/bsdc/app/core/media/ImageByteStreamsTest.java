package bd.info.bsdc.app.core.media;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.junit.Test;

public class ImageByteStreamsTest {
    @Test
    public void readsWithinLimit() throws Exception {
        byte[] input = "image".getBytes(StandardCharsets.UTF_8);
        assertArrayEquals(input, ImageByteStreams.readBounded(new ByteArrayInputStream(input), 5));
    }

    @Test
    public void rejectsOversizedInputBeforeReturningIt() throws Exception {
        try {
            ImageByteStreams.readBounded(
                new ByteArrayInputStream(new byte[11]),
                10
            );
            fail("Expected the bounded read to reject the input");
        } catch (IOException expected) {
            assertEquals(true, expected.getMessage().contains("limit"));
        }
    }

    @Test
    public void emptyInputRemainsEmptyForCallerValidation() throws Exception {
        assertEquals(0, ImageByteStreams.readBounded(new ByteArrayInputStream(new byte[0]), 10).length);
    }
}
