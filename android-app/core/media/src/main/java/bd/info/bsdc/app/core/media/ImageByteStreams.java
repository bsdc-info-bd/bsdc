package bd.info.bsdc.app.core.media;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

/** Bounded reads for picker URIs and network image bodies. */
public final class ImageByteStreams {
    private static final int BUFFER_BYTES = 16 * 1024;

    private ImageByteStreams() {}

    /**
     * Reads at most {@code maxBytes}; the limit is checked before each buffer is appended so an
     * oversized input never causes an unbounded allocation.
     */
    public static byte[] readBounded(InputStream input, long maxBytes) throws IOException {
        if (input == null) throw new NullPointerException("input");
        if (maxBytes <= 0) throw new IllegalArgumentException("maxBytes must be positive");
        ByteArrayOutputStream output = new ByteArrayOutputStream(
            (int) Math.min(BUFFER_BYTES, maxBytes)
        );
        byte[] buffer = new byte[BUFFER_BYTES];
        long total = 0;
        while (true) {
            int count = input.read(buffer);
            if (count < 0) break;
            if (count == 0) continue;
            if (count > maxBytes - total) {
                throw new IOException("Image exceeds the " + maxBytes + " byte limit");
            }
            output.write(buffer, 0, count);
            total += count;
        }
        return output.toByteArray();
    }
}
