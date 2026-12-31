package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.app.Activity;
import android.content.Context;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.runner.lifecycle.ActivityLifecycleCallback;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * The app lock and screen privacy. The tests that need the phone to have a PIN set one themselves
 * and remove it again; they run on API 34 and 36.
 */
@RunWith(AndroidJUnit4.class)
public class LockTest {

    private static final String SHOP = "Corner Deli";
    private static final String AMOUNT = "dialog[open] input[name=amount]";
    /** The field of the system's own question for the PIN. */
    private static final BySelector PIN_FIELD = By.pkg(Pattern.compile("com\\.android\\.(systemui|settings)"))
        .clazz("android.widget.EditText");

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    private final UiDevice device = UiDevice.getInstance(Device.instrumentation());

    private static void assumePinTest() {
        assumeTrue("run on API 34 and 36", Build.VERSION.SDK_INT == 34 || Build.VERSION.SDK_INT == 36);
        assumeTrue("the emulator already has a screen lock", !Device.hasScreenLock());
    }

    /** Text of SpendVice's own window that Android can read, as a screen reader would. */
    private boolean onScreen(String part) {
        return device.hasObject(By.pkg(Device.APP).textContains(part))
            || device.hasObject(By.pkg(Device.APP).descContains(part));
    }

    /** Set up, with one purchase on Home, and then a PIN on the phone. */
    private void setUpWithPurchaseAndPin() throws Exception {
        App.setUp();
        Device.bankPosts("Card payment", "You paid 45,00 DKK at " + SHOP);
        App.waitForPurchases(1);
        // Without this, not finding the shop while locked would prove nothing.
        Device.waitFor("the shop to be readable while unlocked", 30_000, () -> onScreen(SHOP));
        Device.setPin();
    }

    private void enterPin() throws Exception {
        UiObject2 field = device.wait(Until.findObject(PIN_FIELD), 20_000);
        assertTrue("the phone did not ask for the PIN", field != null);
        field.click();
        SystemClock.sleep(500);
        Device.shell("input text " + Device.PIN);
        Device.shell("input keyevent KEYCODE_ENTER");
        assertTrue("the question for the PIN did not close", device.wait(Until.gone(PIN_FIELD), 20_000));
    }

    /** The prompt comes by itself; this sends it away without answering. */
    private void dismissPrompt() {
        assertTrue("the phone did not ask by itself", device.wait(Until.hasObject(PIN_FIELD), 20_000));
        // The first Back may only hide the keyboard.
        for (int i = 0; i < 3 && device.hasObject(PIN_FIELD); i++) {
            device.pressBack();
            device.wait(Until.gone(PIN_FIELD), 3_000);
        }
        assertFalse("the question for the PIN is still there", device.hasObject(PIN_FIELD));
    }

    private void turnLockOn() throws Exception {
        App.go("settings/lock");
        App.click("input[name=appLock]");
        enterPin();
        App.waitForPage();
        Device.waitFor("the lock to be on", 30_000, () -> App.plugin("SpendLock.status()").getBoolean("enabled"));
        App.waitForElement("select[name=lockTimeout]");
    }

    private static void lockImmediately() throws Exception {
        App.fill("select[name=lockTimeout]", "0", "change");
        Device.waitFor("the timeout", 30_000, () -> App.plugin("SpendLock.status()").getInt("timeout") == 0);
    }

    private static void leaveWithHome() throws Exception {
        Device.shell("input keyevent KEYCODE_HOME");
        Device.waitFor("SpendVice to be off the screen", 20_000, () -> App.resumed() == null);
        // Going back before Android has stopped the app would not count as leaving it.
        SystemClock.sleep(3_000);
    }

    private static boolean secure(Activity activity) {
        AtomicReference<Integer> flags = new AtomicReference<>();
        Device.instrumentation().runOnMainSync(() -> flags.set(activity.getWindow().getAttributes().flags));
        return (flags.get() & WindowManager.LayoutParams.FLAG_SECURE) != 0;
    }

    private static int webVisibility(MainActivity activity) {
        AtomicReference<Integer> visibility = new AtomicReference<>();
        Device.instrumentation().runOnMainSync(
            () -> visibility.set(activity.getBridge().getWebView().getVisibility()));
        return visibility.get();
    }

    private void assertLocked() throws Exception {
        Device.waitFor("SpendVice in front", 30_000, () -> App.resumed() != null);
        assertNotEquals("the web view is visible", View.VISIBLE, webVisibility(App.resumed()));
        assertTrue("no lock screen", device.wait(Until.hasObject(By.pkg(Device.APP).text("SpendVice is locked")), 20_000));
        assertFalse("a purchase can be read through the lock", onScreen(SHOP));
    }

    private void unlock() throws Exception {
        UiObject2 button = device.wait(
            Until.findObject(By.pkg(Device.APP).text(Pattern.compile("(?i)unlock"))), 20_000);
        assertTrue("no Unlock button", button != null);
        button.click();
        enterPin();
        Device.waitFor("the web view to be back", 30_000,
            () -> App.resumed() != null && webVisibility(App.resumed()) == View.VISIBLE);
    }

    @Test
    public void lockedAfterLeavingUntilThePinIsEntered() throws Exception {
        assumePinTest();
        setUpWithPurchaseAndPin();
        turnLockOn();
        lockImmediately();
        App.go("home");

        MainActivity activity = App.resumed();
        leaveWithHome();
        assertTrue("the paused window may be pictured in the list of recent apps", secure(activity));
        Device.startFromOutside();
        dismissPrompt();
        assertLocked();

        unlock();
        Device.waitFor("the purchase to be readable again", 30_000, () -> onScreen(SHOP));
    }

    @Test
    public void backWhileLockedLeavesTheAppAndDoesNotUnlock() throws Exception {
        assumePinTest();
        setUpWithPurchaseAndPin();
        turnLockOn();
        lockImmediately();
        App.go("home");
        leaveWithHome();
        Device.startFromOutside();
        dismissPrompt();
        assertLocked();

        device.pressBack();
        Device.waitFor("Back to leave the app", 20_000, () -> App.resumed() == null);
        SystemClock.sleep(3_000);
        Device.startFromOutside();
        dismissPrompt();
        assertLocked();
    }

    /**
     * The test runs inside the app's process, so the app cannot be force-stopped. Instead the lock is
     * switched on in its stored settings, without this process ever having been unlocked, and a new
     * activity is started: what a cold start finds.
     */
    @Test
    public void aNewStartIsLockedBeforeTheFirstFrame() throws Exception {
        assumePinTest();
        setUpWithPurchaseAndPin();
        App.close();
        assertTrue(Device.app().getSharedPreferences("spendvice_lock", Context.MODE_PRIVATE).edit()
            .putBoolean("enabled", true).putInt("timeout", 0).commit());

        // Called when onCreate has returned, which is before anything has been drawn.
        AtomicReference<Integer> atCreation = new AtomicReference<>();
        ActivityLifecycleCallback watch = (activity, stage) -> {
            if (stage == Stage.CREATED && activity instanceof MainActivity) {
                atCreation.compareAndSet(null, ((MainActivity) activity).getBridge().getWebView().getVisibility());
            }
        };
        Device.instrumentation().runOnMainSync(
            () -> ActivityLifecycleMonitorRegistry.getInstance().addLifecycleCallback(watch));
        try {
            Device.startFromOutside();
            Device.waitFor("the activity to be created", 30_000, () -> atCreation.get() != null);
        } finally {
            Device.instrumentation().runOnMainSync(
                () -> ActivityLifecycleMonitorRegistry.getInstance().removeLifecycleCallback(watch));
        }
        assertNotEquals("the web view was visible from the start", View.VISIBLE, atCreation.get().intValue());
        dismissPrompt();
        assertLocked();
        unlock();
        // unlock() has seen the web view visible again. Right after a start the web view does not
        // always hand its content to the accessibility service the screen is read through, so the
        // page's own text counts too.
        Device.waitFor("the purchase after unlocking", 30_000,
            () -> onScreen(SHOP) || App.is("document.body.innerText.includes('" + SHOP + "')"));
    }

    @Test
    public void aShortcutWhileLockedOpensTheAddSheetOnlyAfterUnlock() throws Exception {
        assumePinTest();
        setUpWithPurchaseAndPin();
        turnLockOn();
        lockImmediately();
        App.go("home");
        MainActivity before = App.resumed();
        leaveWithHome();

        Device.shell("am start -a android.intent.action.VIEW -d spendvice://quick/add -n "
            + Device.APP + "/.MainActivity");
        dismissPrompt();
        assertLocked();
        SystemClock.sleep(3_000);
        assertEquals("the add sheet opened behind the lock", 0, App.count(AMOUNT));

        unlock();
        App.waitForElement(AMOUNT);
        assertTrue("not a warm start: the activity was made anew", before == App.resumed());
    }

    /** No option of a list and no purchase, in any window of SpendVice. */
    private void assertNothingToRead(String... more) {
        assertFalse("a purchase can be read through the lock", onScreen(SHOP));
        for (String text : more) assertFalse("'" + text + "' can be read through the lock", onScreen(text));
    }

    @Test
    public void anOpenDropDownDoesNotShowOverTheLock() throws Exception {
        assumePinTest();
        setUpWithPurchaseAndPin();
        turnLockOn();
        lockImmediately();
        App.go("purchases");
        App.tap("#main select");
        BySelector option = By.pkg(Device.APP).clazz("android.widget.CheckedTextView");
        assertTrue("the drop-down did not open", device.wait(Until.hasObject(option), 20_000));

        leaveWithHome();
        Device.startFromOutside();
        dismissPrompt();
        assertLocked();
        assertNothingToRead("All months");
        assertFalse("the drop-down is above the lock", device.hasObject(option));
    }

    @Test
    public void anOpenDatePickerDoesNotShowOverTheLock() throws Exception {
        assumePinTest();
        setUpWithPurchaseAndPin();
        turnLockOn();
        lockImmediately();
        App.go("home");
        App.is("location.hash = 'add'");
        App.waitForElement("dialog[open] input[name=day]");
        App.hideKeyboard();
        App.tap("dialog[open] input[name=day]");
        BySelector picker = By.pkg(Device.APP).clazz("android.widget.DatePicker");
        assertTrue("the date picker did not open", device.wait(Until.hasObject(picker), 20_000));

        leaveWithHome();
        Device.startFromOutside();
        dismissPrompt();
        assertLocked();
        assertNothingToRead();
        assertFalse("the date picker is above the lock", device.hasObject(picker));
    }

    /** Cancelling is an answer: the question must not come straight back, only when asked for. */
    @Test
    public void cancellingThePromptDoesNotBringItStraightBack() throws Exception {
        assumePinTest();
        setUpWithPurchaseAndPin();
        turnLockOn();
        lockImmediately();
        App.go("home");
        leaveWithHome();
        Device.startFromOutside();

        BySelector button = By.pkg(Device.APP).text(Pattern.compile("(?i)unlock"));
        for (int i = 0; i < 3; i++) {
            dismissPrompt();
            SystemClock.sleep(3_000);
            assertFalse("the prompt came back after being cancelled", device.hasObject(PIN_FIELD));
            assertLocked();
            UiObject2 unlock = device.wait(Until.findObject(button), 10_000);
            assertTrue("no Unlock button", unlock != null);
            if (i < 2) unlock.click();
        }

        leaveWithHome();
        Device.startFromOutside();
        dismissPrompt();
        SystemClock.sleep(3_000);
        assertFalse("a second prompt after reopening", device.hasObject(PIN_FIELD));
        assertLocked();
    }

    @Test
    public void removingTheScreenLockTurnsTheAppLockOff() throws Exception {
        assumePinTest();
        setUpWithPurchaseAndPin();
        turnLockOn();
        App.go("home");
        leaveWithHome();
        Device.removeOurPin();
        Device.startFromOutside();
        App.waitForPage();

        App.waitForText("body", "The app lock has been turned off");
        assertEquals(View.VISIBLE, webVisibility(App.resumed()));
        App.clickButton("OK");
        assertFalse(App.plugin("SpendLock.status()").getBoolean("enabled"));
        App.go("settings/lock");
        App.waitForElement("input[name=appLock]:disabled");
        App.waitForElement(".lock-unavailable");
    }

    /** The native lock screen gets its words from the web app, in the app's language. */
    @Test
    public void theLockScreenIsInTheLanguageChosenInTheApp() throws Exception {
        assumePinTest();
        setUpWithPurchaseAndPin();
        App.go("settings");
        App.fill("select[name=language]", "de", "change");
        App.waitForText("#region h2", "Währung und Sprache");
        turnLockOn();
        lockImmediately();
        App.go("home");
        leaveWithHome();
        Device.startFromOutside();
        dismissPrompt();

        Device.waitFor("SpendVice in front", 30_000, () -> App.resumed() != null);
        assertNotEquals("the web view is visible", View.VISIBLE, webVisibility(App.resumed()));
        assertTrue("the lock screen is not in German",
            device.wait(Until.hasObject(By.pkg(Device.APP).text("SpendVice ist gesperrt")), 20_000));
        assertFalse("English on the lock screen", onScreen("SpendVice is locked"));
        UiObject2 button = device.wait(
            Until.findObject(By.pkg(Device.APP).text(Pattern.compile("(?i)entsperren"))), 20_000);
        assertTrue("no Entsperren button", button != null);
        Log.i("SVTEST", "lock screen in German, button " + button.getText());
        button.click();
        enterPin();
        Device.waitFor("the web view to be back", 30_000,
            () -> App.resumed() != null && webVisibility(App.resumed()) == View.VISIBLE);
    }

    /** Needs no PIN, so it runs on every level. */
    @Test
    public void screenPrivacyKeepsTheWindowSecureWhilePaused() throws Exception {
        App.setUp();
        MainActivity activity = App.resumed();
        assertFalse("secure without being asked to", secure(activity));
        App.go("settings/lock");
        App.click("input[name=secureScreen]");
        Device.waitFor("the secure flag", 30_000, () -> secure(activity));

        leaveWithHome();
        assertTrue("not secure while paused", secure(activity));
        Device.startFromOutside();
        App.waitForPage();
        assertTrue("not secure after coming back", secure(App.resumed()));
    }
}
