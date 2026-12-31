package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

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

    private static void openAddSheet() throws Exception {
        App.go("purchases");
        App.clickButton("+ Add purchase");
        App.waitForElement(AMOUNT);
        // The sheet focuses the amount and brings up the keyboard by itself, which moves the page
        // for a moment. A tap aimed during that time can land on another field.
        Device.waitFor("the amount field to have the focus", 20_000,
            () -> App.is("document.activeElement === document.querySelector('" + AMOUNT + "')"));
        SystemClock.sleep(2_000);
    }

    /**
     * Types into the amount field. Keys sent before the keyboard and the page are ready are lost, so
     * what arrived is checked, and typed again if it is not all there.
     */
    private static void typeAmount(String value) throws Exception {
        Device.waitFor("'" + value + "' typed into the amount", 30_000, () -> {
            App.is("(() => { const n = document.querySelector('" + AMOUNT + "'); n.value = ''; n.focus(); "
                + "return true; })()");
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
        // Should the sheet not have brought it up, a finger on the field does.
        if (!App.keyboardShown()) App.tap(AMOUNT);
        Device.waitFor("the keyboard", 30_000, App::keyboardShown);
        typeAmount("12");

        back();
        Device.waitFor("the keyboard to be hidden", 20_000, () -> !App.keyboardShown());
        SystemClock.sleep(1_000);
        assertEquals("the first Back went past the keyboard", 1, App.count("dialog[open]"));
        waitForAmount("12");

        back();
        waitForSheets(2);
    }
}
