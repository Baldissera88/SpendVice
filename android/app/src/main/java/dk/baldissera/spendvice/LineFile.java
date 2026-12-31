package dk.baldissera.spendvice;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;

/** A file of one record per line, added to at the end. Plain Java, tested without Android. */
final class LineFile {

    private LineFile() {}

    /**
     * Adds one line and waits until it is on the disk. The lines already there are not written
     * again. After a crash in the middle of a write the unfinished line is closed first, so that it
     * cannot take the new one with it; readers skip a damaged line.
     *
     * @param line text without line breaks
     */
    static void append(File file, String line) throws IOException {
        boolean unfinished = false;
        if (file.length() > 0) {
            try (RandomAccessFile end = new RandomAccessFile(file, "r")) {
                end.seek(end.length() - 1);
                unfinished = end.read() != '\n';
            }
        }
        byte[] bytes = ((unfinished ? "\n" : "") + line + "\n").getBytes(StandardCharsets.UTF_8);
        try (FileOutputStream stream = new FileOutputStream(file, true)) {
            stream.write(bytes);
            stream.getFD().sync();
        }
    }
}
