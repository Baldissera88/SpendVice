package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.os.Process;
import android.os.SystemClock;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.Until;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/** The app starts on a real WebView and the first run works over the real bridge. */
@RunWith(AndroidJUnit4.class)
public class SetupTest {

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    @Test
    public void firstRunRendersTakesConsentAndPicksTheBank() throws Exception {
        Device.prepare();
        // An earlier test may have left the access on.
        Device.shell("cmd notification disallow_listener " + Device.LISTENER);
        App.open();
        App.waitForRoute("setup");
        App.waitForElement("select[name=home]");
        // Step 1: what the app does, one line about privacy, the home currency and Next.
        String purpose = App.text("document.querySelector('.onboarding .welcome-line').textContent");
        assertTrue(purpose, purpose.startsWith("Your payment notifications become a spending list"));
        String promise = App.text("document.querySelector('.onboarding .welcome-promise').textContent");
        assertTrue(promise, promise.startsWith("SpendVice sends your purchases nowhere")
            && promise.contains("unless you turn on sync"));
        assertEquals("Next", App.text("document.querySelector('" + App.PRIMARY + "').textContent"));

        // The bridge is the native one, not the browser stand-in.
        assertTrue("Capacitor is not native", App.is("window.Capacitor && window.Capacitor.isNativePlatform()"));
        assertTrue("no Spend plugin", App.is("window.Capacitor.Plugins.Spend"));
        assertTrue("no content security policy",
            App.is("document.querySelector('meta[http-equiv=Content-Security-Policy]')"));
        assertTrue("style sheets did not load", App.is("[...document.styleSheets].every(s => s.cssRules.length > 0)"));
        assertFalse("the access is on before it was given",
            App.plugin("Spend.status()").getBoolean("access"));

        App.chooseHome("DKK");
        App.click(App.PRIMARY);
        App.waitForElement(".disclosure");
        assertFalse("consent before it was given",
            App.state().getJSONObject("settings").optJSONObject("consent") != null);
        App.click(App.PRIMARY);

        // Step 3: the access is off and the made-up bank is found among the installed apps.
        App.waitForElement(App.BANK_BOX);
        App.waitForElement(".onboarding .state.off");
        assertTrue("an app named Bank is not ticked in advance",
            App.is("document.querySelector(\"" + App.BANK_BOX + "\").checked"));
        assertEquals("Eksempel Bank",
            App.text("document.querySelector(\"" + App.BANK_BOX + "\").getAttribute('aria-label')"));
        JSONObject consent = App.state().getJSONObject("settings").getJSONObject("consent");
        assertEquals(1, consent.getInt("version"));

        // While the access is missing, giving it is the thing to do and going on is the quiet choice.
        assertEquals("Open settings",
            App.text("document.querySelector('.onboarding section .btn.primary').textContent"));
        assertEquals(0, App.count(App.PRIMARY));
        assertEquals("Continue without automatic logging",
            App.text("document.querySelector('.onboarding > .btn.ux-finish.quiet').textContent"));

        // "Open settings" leads to Android's list of notification access.
        UiDevice device = UiDevice.getInstance(Device.instrumentation());
        App.click(".onboarding section .btn.primary");
        assertTrue("Android's settings did not open",
            device.wait(Until.hasObject(By.pkg("com.android.settings")), 30_000));
        Device.allowListener();
        // As a person who spends a moment there. Going back before Android has hidden SpendVice
        // may give the page no visibility change, which is what makes it look at the access again.
        Device.waitFor("SpendVice to be behind the settings", 20_000, () -> App.resumed() == null);
        SystemClock.sleep(3_000);
        device.pressBack();
        App.waitForPage();
        App.waitForElement(".onboarding .state.on");
        App.waitForText(".onboarding > .btn.ux-finish.primary", "Done");

        App.click(App.PRIMARY);
        App.waitForRoute("home");
        App.waitForElement("#today-total");
        JSONArray watched = App.plugin("Spend.getWatched()").getJSONArray("packages");
        assertEquals("[\"" + Device.BANK + "\"]", watched.toString().replace("\\/", "/"));
        App.waitForListener();

        String log = Device.shell("logcat -d --pid=" + Process.myPid());
        assertFalse("the content security policy blocked something", log.contains("Content Security Policy"));
        assertFalse("the page threw", log.contains("Uncaught"));
    }
}
