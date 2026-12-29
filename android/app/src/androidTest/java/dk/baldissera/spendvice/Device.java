package dk.baldissera.spendvice;

import static org.junit.Assert.assertTrue;

import android.app.Instrumentation;
import android.app.UiAutomation;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** The emulator itself: shell commands, permissions, waiting and the notifications of other apps. */
final class Device {

    static final String APP = "dk.baldissera.spendvice";
    static final String BANK = APP + ".test";
    static final String SHELL = "com.android.shell";
    static final String LISTENER = APP + "/" + APP + ".PurchaseListener";

    private static int nextNotification = 1;

    private Device() {}

    interface Check {
        boolean ok() throws Exception;
    }

    static Instrumentation instrumentation() {
        return InstrumentationRegistry.getInstrumentation();
    }

    static Context app() {
        return instrumentation().getTargetContext();
    }

    static void waitFor(String what, long timeoutMs, Check check) throws Exception {
        long end = SystemClock.uptimeMillis() + timeoutMs;
        Throwable last = null;
        while (true) {
            try {
                if (check.ok()) return;
                last = null;
            } catch (Exception | AssertionError error) {
                last = error;
            }
            if (SystemClock.uptimeMillis() > end) {
                throw new AssertionError("Timed out after " + timeoutMs + " ms waiting for: " + what
                    + (last == null ? "" : " (" + last + ")"), last);
            }
            SystemClock.sleep(200);
        }
    }

    private static String drainFully(ParcelFileDescriptor descriptor) throws IOException {
        try (InputStream in = new ParcelFileDescriptor.AutoCloseInputStream(descriptor)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int n = in.read(buffer); n >= 0; n = in.read(buffer)) out.write(buffer, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** A command as the shell user. Arguments are split on spaces; there is no quoting. */
    static String shell(String command) throws IOException {
        UiAutomation automation = instrumentation().getUiAutomation();
        return drainFully(automation.executeShellCommand(command));
    }

    /** A line for a real shell, with quoting (API 31 and later). */
    static String script(String line) throws IOException {
        ParcelFileDescriptor[] pipes = instrumentation().getUiAutomation().executeShellCommandRw("sh");
        try (OutputStream in = new ParcelFileDescriptor.AutoCloseOutputStream(pipes[1])) {
            in.write((line + "\n").getBytes(StandardCharsets.UTF_8));
        }
        return drainFully(pipes[0]);
    }

    /** Permissions a person would give by hand, and no dialogs of a slow emulator on top. */
    static void prepare() throws Exception {
        shell("settings put global hide_error_dialogs 1");
        shell("input keyevent KEYCODE_WAKEUP");
        shell("wm dismiss-keyguard");
        if (Build.VERSION.SDK_INT >= 33) {
            shell("pm grant " + APP + " android.permission.POST_NOTIFICATIONS");
            shell("pm grant " + BANK + " android.permission.POST_NOTIFICATIONS");
        }
        clearBankNotifications();
    }

    static void allowListener() throws IOException {
        if (Build.VERSION.SDK_INT >= 27) {
            // Off and on again: the system then binds the service of the freshly cleared app.
            shell("cmd notification disallow_listener " + LISTENER);
            shell("cmd notification allow_listener " + LISTENER);
        } else {
            shell("settings put secure enabled_notification_listeners " + LISTENER);
        }
    }

    private static Intent toBank() {
        return new Intent()
            .setComponent(new ComponentName(BANK, APP + ".fakebank.FakeBankReceiver"))
            .addFlags(Intent.FLAG_INCLUDE_STOPPED_PACKAGES | Intent.FLAG_RECEIVER_FOREGROUND);
    }

    /** A payment notification from the made-up bank, which is another app than SpendVice. */
    static void bankPosts(String title, String text) {
        app().sendBroadcast(toBank()
            .putExtra("id", nextNotification++)
            .putExtra("title", title)
            .putExtra("text", text));
    }

    static void clearBankNotifications() {
        app().sendBroadcast(toBank().putExtra("cancel", true));
    }

    /** A notification from a second app, the shell, as a wallet would post about the same payment. */
    static void shellPosts(String title, String text) throws IOException {
        assertTrue("needs API 31", Build.VERSION.SDK_INT >= 31);
        script("cmd notification post -t '" + title + "' spendvice" + nextNotification++ + " '" + text + "'");
    }
}
