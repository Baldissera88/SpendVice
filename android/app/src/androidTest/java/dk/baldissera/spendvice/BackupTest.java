package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.os.SystemClock;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.StaleObjectException;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import java.util.regex.Pattern;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/** A backup to a folder picked in Android's own picker survives "delete all data". */
@RunWith(AndroidJUnit4.class)
public class BackupTest {

    /** A folder of this test's own. Nothing else on the storage is touched. */
    private static final String NAME = "SpendViceTest";
    private static final String FOLDER = "/sdcard/Documents/" + NAME;
    private static final Pattern DOCUMENTS_UI = Pattern.compile(".*documentsui");

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    private final UiDevice device = UiDevice.getInstance(Device.instrumentation());

    private boolean tap(BySelector selector) {
        try {
            UiObject2 found = device.findObject(selector);
            if (found == null || !found.isEnabled()) return false;
            found.click();
            device.waitForIdle(3_000);
            return true;
        } catch (StaleObjectException moved) {
            return false;
        }
    }

    private static BySelector label(String regex) {
        return By.text(Pattern.compile(regex, Pattern.CASE_INSENSITIVE));
    }

    private void waitForPicker() {
        assertTrue("the system picker did not open", device.wait(Until.hasObject(By.pkg(DOCUMENTS_UI)), 30_000));
        device.waitForIdle(5_000);
    }

    /** Picks the test's folder inside Documents, and checks its name before allowing access. */
    private static BySelector row(String name) {
        return By.res("android:id/title").text(name);
    }

    private void pickFolder() throws Exception {
        waitForPicker();
        long end = SystemClock.uptimeMillis() + 60_000;
        while (SystemClock.uptimeMillis() < end) {
            // Inside it: its name is shown, and no longer as a row to open.
            boolean inside = !device.hasObject(row(NAME)) && device.hasObject(By.textContains(NAME));
            if (inside && tap(label("use this folder"))) {
                assertTrue("no question whether to allow access", device.wait(Until.hasObject(label("allow")), 20_000));
                assertTrue("about to allow access to another folder", device.hasObject(By.textContains(NAME)));
                tap(label("allow"));
                return;
            }
            if (!inside && !tap(row(NAME)) && !tap(row("Documents")) && tap(By.desc("Show roots"))) {
                if (!tap(By.res("android:id/title").text(Pattern.compile("(?i).*(sdk|android|pixel|phone).*")))) {
                    device.pressBack();
                }
            }
            SystemClock.sleep(1_000);
        }
        throw new AssertionError("Could not pick " + FOLDER + " in the system picker");
    }

    @Test
    public void backupDeleteAllAndRestore() throws Exception {
        Device.requireEmulator();
        Device.shell("rm -rf " + FOLDER);
        Device.shell("mkdir -p " + FOLDER);
        try {
            backUpAndRestore();
        } finally {
            Device.shell("rm -rf " + FOLDER);
        }
    }

    private void backUpAndRestore() throws Exception {
        App.setUp();
        Device.bankPosts("Card payment", "You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel");
        App.waitForPurchases(1);

        App.go("settings/backup");
        App.click("#main .btn.primary.big");
        pickFolder();
        App.waitForPage();
        Device.waitFor("a backup to be written", 45_000,
            () -> App.state().getJSONObject("backup").optString("lastName").startsWith("SpendVice-backup-"));
        String name = App.state().getJSONObject("backup").getString("lastName");
        String listed = Device.shell("ls " + FOLDER);
        Log.i("SVTEST", "in the folder: " + listed);
        assertTrue(name + " is not in " + FOLDER, listed.contains(name));

        App.go("settings");
        App.click("#main .btn.danger");
        App.fill("dialog[open] input[name=confirm]", "DELETE", "input");
        App.click("dialog[open] .dialog-actions .btn.danger");
        App.waitForRoute("setup");
        App.waitForPurchases(0);
        assertEquals(0, App.plugin("Spend.getWatched()").getJSONArray("packages").length());
        assertTrue("the backup was deleted with the data", Device.shell("ls " + FOLDER).contains(name));

        // As on a new phone: restore from the first screen.
        App.click(".restore-offer .btn");
        waitForPicker();
        BySelector file = By.textStartsWith("SpendVice-backup-");
        Device.waitFor("the backup file in the picker", 60_000, () -> {
            if (tap(file)) return true;
            if (tap(row(NAME)) || tap(row("Documents"))) return false;
            if (tap(By.desc("Show roots"))) tap(By.res("android:id/title").text(Pattern.compile("(?i).*(sdk|android|pixel|phone|document).*")));
            return false;
        });
        App.waitForPage();
        App.waitForElement("dialog[open] .dialog-actions .btn.primary");
        App.click("dialog[open] .dialog-actions .btn.primary");
        JSONObject restored = App.waitForPurchases(1);
        assertEquals("Hotel Eksempel", restored.getString("merchant"));
        assertEquals(530.75, restored.getDouble("home"), 0.001);
    }
}
