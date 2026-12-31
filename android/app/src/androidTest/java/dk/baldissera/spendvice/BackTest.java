package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.Until;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Android's Back, pressed on the phone: sheets first, then the app's pages, then out of the app. */
@RunWith(AndroidJUnit4.class)
public class BackTest {

    private static final String AMOUNT = "dialog[open] input[name=amount]";

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    private final UiDevice device = UiDevice.getInstance(Device.instrumentation());

    private static void back() throws Exception {
        Device.shell("input keyevent KEYCODE_BACK");
    }

    private static void waitForSheets(int number) throws Exception {
        Device.waitFor(number + " open sheet(s)", 20_000, () -> App.count("dialog[open]") == number);
    }

    private static void waitForAmount(String value) throws Exception {
        Device.waitFor("the amount " + value, 20_000,
            () -> value.equals(App.text("document.querySelector('" + AMOUNT + "').value")));
    }

    /** The address and, with it, the page that has been drawn for it. */
    private static void waitForPlace(String hash, String route) throws Exception {
        Device.waitFor("the page " + hash, 20_000, () -> hash.equals(App.text("location.hash"))
            && route.equals(App.text("document.body.dataset.route")));
    }

    private static final String FOCUSED = "document.activeElement === document.querySelector('" + AMOUNT + "')";

    /** Opens the sheet as a person does, with a finger on "+ Add purchase". */
    private static void openAddSheet() throws Exception {
        App.go("purchases");
        App.tap("#main .btn.primary.big");
        App.waitForElement(AMOUNT);
        logCursor();
    }

    /** What the app itself does with the cursor, for a person to read in the log. Asserts nothing. */
    private static void logCursor() throws Exception {
        long seen = SystemClock.uptimeMillis();
        for (long at : new long[] {0, 300, 1_000, 3_000}) {
            long left = seen + at - SystemClock.uptimeMillis();
            if (left > 0) SystemClock.sleep(left);
            String focused = App.text("(e => e ? e.tagName + ' name=' + (e.getAttribute('name') || '-')"
                + " + ' id=' + (e.id || '-') : 'none')(document.activeElement)");
            Log.i("SVTEST", "New purchase sheet: API " + Build.VERSION.SDK_INT + ", " + at + " ms: focus on "
                + focused + ", keyboard " + (App.keyboardShown() ? "shown" : "not shown"));
        }
    }

    /**
     * Puts the cursor in the amount with a finger, whoever had it, and types. Each step is checked,
     * and all of it is done again if a tap or a key was lost.
     */
    private static void typeAmount(String value) throws Exception {
        Device.waitFor("'" + value + "' typed into the amount", 45_000, () -> {
            App.tap(AMOUNT);
            SystemClock.sleep(700);
            if (!App.is(FOCUSED)) return false;
            App.is("((document.querySelector('" + AMOUNT + "').value = ''), true)");
            App.type(value);
            SystemClock.sleep(1_500);
            return value.equals(App.text("document.querySelector('" + AMOUNT + "').value"));
        });
    }

    @Test
    public void aSheetWithTypedTextAsksBeforeItIsDiscarded() throws Exception {
        App.setUp();
        openAddSheet();
        typeAmount("123");
        App.hideKeyboard();

        back();
        waitForSheets(2);
        App.waitForText("body", "Discard what you typed?");
        App.clickButton("Keep editing");
        waitForSheets(1);
        waitForAmount("123");
        // Giving the field its focus back may bring the keyboard up again.
        App.hideKeyboard();

        back();
        waitForSheets(2);
        App.clickButton("Discard");
        waitForSheets(0);
        waitForPlace("#purchases", "purchases");
    }

    /**
     * The page is kept busy for longer than the phone side waits for it. Back then leaves the app,
     * and what was typed is still there on the way back.
     */
    @Test
    public void backWhileThePageIsBusyKeepsTheTypedText() throws Exception {
        App.setUp();
        openAddSheet();
        typeAmount("123");
        App.hideKeyboard();
        MainActivity activity = App.resumed();

        App.keepBusy(5_000);
        SystemClock.sleep(500);
        back();
        // Only the timeout can do this while the page cannot answer.
        assertTrue("Back was not decided while the page was busy",
            device.wait(Until.gone(By.pkg(Device.APP)), 3_000));
        SystemClock.sleep(5_000);
        assertTrue("the activity was finished", !activity.isFinishing() && !activity.isDestroyed());

        Device.startFromOutside();
        App.waitForPage();
        waitForAmount("123");
        assertTrue("the sheet was closed", App.count("dialog[open] input[name=amount]") == 1);
    }

    @Test
    public void backGoesPageByPageAndThenLeavesTheApp() throws Exception {
        App.setUp();
        App.go("purchases");
        App.waitForElement("#main .btn.primary.big");
        App.go("settings");
        App.waitForElement("#main a[href='#settings/backup']");
        App.click("#main a[href='#settings/backup']");
        App.waitForElement("#main .restore-offer, #main .btn.primary.big");
        Device.waitFor("the backup page", 20_000, () -> "#settings/backup".equals(App.text("location.hash")));
        SystemClock.sleep(500);

        back();
        waitForPlace("#settings", "settings");
        back();
        waitForPlace("#purchases", "purchases");
        back();
        Device.waitFor("Home", 20_000, () -> "home".equals(App.text("document.body.dataset.route")));
        SystemClock.sleep(500);

        MainActivity activity = App.resumed();
        back();
        assertTrue("Back on Home did not leave the app", device.wait(Until.gone(By.pkg(Device.APP)), 20_000));
        Device.waitFor("SpendVice to be off the screen", 20_000, () -> App.resumed() == null);
        Log.i("SVTEST", "left the app, activity finishing: " + activity.isFinishing());

        // The process lives on: the listener takes a payment in, and it is there on the way back.
        Device.bankPosts("Card payment", "You paid 45,00 DKK at Corner Deli");
        SystemClock.sleep(3_000);
        Device.startFromOutside();
        App.waitForPage();
        assertEquals("Corner Deli", App.waitForPurchases(1).getString("merchant"));
    }

    @Test
    public void backWithTheKeyboardOpenOnlyHidesTheKeyboard() throws Exception {
        App.setUp();
        // An emulator has a hardware keyboard, which would keep the on-screen one away.
        Device.change("secure", "show_ime_with_hard_keyboard", "1");
        openAddSheet();
        typeAmount("12");
        Device.waitFor("the keyboard", 30_000, App::keyboardShown);

        back();
        Device.waitFor("the keyboard to be hidden", 20_000, () -> !App.keyboardShown());
        SystemClock.sleep(1_000);
        assertEquals("the first Back went past the keyboard", 1, App.count("dialog[open]"));
        waitForAmount("12");

        back();
        waitForSheets(2);
    }
}
