package dk.baldissera.spendvice;

import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.app.Instrumentation;
import android.app.KeyguardManager;
import android.app.UiAutomation;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.util.Log;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.StaleObjectException;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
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

    private static String property(String name) throws IOException {
        return shell("getprop " + name).trim();
    }

    /** At least two of three independent signs: one alone can be true of a phone. Only reads. */
    static boolean isEmulator() throws IOException {
        int signs = 0;
        if (Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish")) signs++;
        String print = Build.FINGERPRINT;
        if (print.contains("generic") || print.contains("emulator") || print.contains("sdk_gphone")) signs++;
        if ("1".equals(property("ro.kernel.qemu")) || "1".equals(property("ro.boot.qemu"))) signs++;
        return signs >= 2;
    }

    static void requireEmulator() throws IOException {
        assumeTrue("Not an emulator: these tests change the device and erase data, so they do not run on a phone",
            isEmulator());
    }

    // What a test changes is noted in the global settings, which outlive a test process that dies.
    private static final String SAVED = "spendvice_test_saved_";
    private static final String OUR_PIN = "spendvice_test_pin";
    private static final String[][] CHANGED = {
        {"global", "hide_error_dialogs"},
        {"global", "stay_on_while_plugged_in"},
        {"secure", "show_ime_with_hard_keyboard"},
    };

    private static String setting(String namespace, String key) throws IOException {
        return shell("settings get " + namespace + " " + key).trim();
    }

    /** Changes one of the settings in CHANGED, remembering what it was. */
    static void change(String namespace, String key, String value) throws IOException {
        requireEmulator();
        if ("null".equals(setting("global", SAVED + key))) {
            String old = setting(namespace, key);
            shell("settings put global " + SAVED + key + " " + ("null".equals(old) ? "unset" : old));
        }
        shell("settings put " + namespace + " " + key + " " + value);
    }

    private static final String OUR_LOCALE = "spendvice_test_locale";

    /**
     * Gives SpendVice alone another language, as Settings → Apps → Language does (API 33). The
     * system's language cannot be changed without root. False if this image does not take it.
     */
    static boolean setAppLocale(String tag) throws Exception {
        requireEmulator();
        if (Build.VERSION.SDK_INT < 33) return false;
        shell("settings put global " + OUR_LOCALE + " 1");
        shell("cmd locale set-app-locales " + APP + " --user 0 --locales " + tag);
        String answer = shell("cmd locale get-app-locales " + APP + " --user 0").trim();
        Log.i("SVTEST", "app locales: " + answer);
        return answer.contains(tag);
    }

    static void removeOurAppLocale() throws Exception {
        requireEmulator();
        if (Build.VERSION.SDK_INT < 33 || !"1".equals(setting("global", OUR_LOCALE))) return;
        // Without --locales the list is emptied: the app follows the phone again.
        shell("cmd locale set-app-locales " + APP + " --user 0");
        shell("settings delete global " + OUR_LOCALE);
    }

    /** Puts back the settings, the app's language and the PIN, if a test changed them. */
    static void restore() throws Exception {
        requireEmulator();
        removeOurPin();
        removeOurAppLocale();
        for (String[] entry : CHANGED) {
            String old = setting("global", SAVED + entry[1]);
            if ("null".equals(old)) continue;
            if ("unset".equals(old)) shell("settings delete " + entry[0] + " " + entry[1]);
            else shell("settings put " + entry[0] + " " + entry[1] + " " + old);
            shell("settings delete global " + SAVED + entry[1]);
        }
    }

    /**
     * A slow emulator puts "Pixel Launcher isn't responding" on top while it boots. It takes every
     * tap and key until it is closed, and hiding error dialogs does not remove one that is there.
     */
    private static void closeNotRespondingDialogs() {
        UiDevice device = UiDevice.getInstance(instrumentation());
        for (int i = 0; i < 3; i++) {
            try {
                UiObject2 wait = device.findObject(By.res("android:id/aerr_wait"));
                if (wait == null) return;
                Log.w("SVTEST", "Closing a dialog about an app that is not responding");
                wait.click();
            } catch (StaleObjectException gone) {
                return;
            }
            SystemClock.sleep(1_000);
        }
    }

    /** Permissions a person would give by hand, and no dialogs of a slow emulator on top. */
    static void prepare() throws Exception {
        requireEmulator();
        change("global", "hide_error_dialogs", "1");
        closeNotRespondingDialogs();
        // A screen that goes off would lock a phone that has a PIN.
        change("global", "stay_on_while_plugged_in", "7");
        shell("input keyevent KEYCODE_WAKEUP");
        shell("wm dismiss-keyguard");
        if (Build.VERSION.SDK_INT >= 33) {
            shell("pm grant " + APP + " android.permission.POST_NOTIFICATIONS");
            shell("pm grant " + BANK + " android.permission.POST_NOTIFICATIONS");
        }
        clearBankNotifications();
    }

    /** The screen lock the lock tests put on the emulator, and only there. */
    static final String PIN = "1234";

    static boolean hasScreenLock() {
        return app().getSystemService(KeyguardManager.class).isDeviceSecure();
    }

    /** Refuses if there is a screen lock already: it is not ours to touch. */
    static void setPin() throws Exception {
        requireEmulator();
        assumeTrue("the emulator already has a screen lock", !hasScreenLock());
        // Noted first, so that a run that dies right after can still remove it.
        shell("settings put global " + OUR_PIN + " 1");
        shell("locksettings set-pin " + PIN);
        waitFor("the phone to have a screen lock", 20_000, Device::hasScreenLock);
    }

    /** Removes the PIN if, and only if, a test set it. */
    static void removeOurPin() throws Exception {
        requireEmulator();
        if (!"1".equals(setting("global", OUR_PIN))) return;
        shell("locksettings clear --old " + PIN);
        waitFor("the screen lock to be gone", 20_000, () -> !hasScreenLock());
        shell("settings delete global " + OUR_PIN);
        shell("wm dismiss-keyguard");
    }

    /** Starts SpendVice the way its icon does, from outside the app. */
    static void startFromOutside() throws IOException {
        shell("am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n "
            + APP + "/.MainActivity");
    }

    static void allowListener() throws IOException {
        requireEmulator();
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
