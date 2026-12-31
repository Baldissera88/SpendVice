package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.os.SystemClock;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Sync as it is before anyone signs in: off. The emulator has no Google account, and nothing here
 * taps "Sign in with Google".
 */
@RunWith(AndroidJUnit4.class)
public class SyncTest {

    private static final String SIGN_IN = "[data-key=sync-signin]";
    private static final String JOIN_LINK = ".onboarding .sync-join-link";

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    /** Whether the app can offer sign-in on this image. The answer goes to the log. */
    private static boolean playServices() throws Exception {
        boolean available = App.plugin("SpendSync.available()").getBoolean("available");
        Matcher version = Pattern.compile("versionName=(\\S+)")
            .matcher(Device.shell("dumpsys package com.google.android.gms"));
        Log.i("SVTEST", "Play services: " + (available ? "usable" : "not usable") + " for sign-in, version "
            + (version.find() ? version.group(1) : "none"));
        return available;
    }

    @Test
    public void settingsShowsSyncAsOff() throws Exception {
        App.setUp();
        boolean available = playServices();
        App.go("settings");
        App.click("#main a[href='#settings/sync']");
        if (available) {
            App.waitForElement(".sync-page " + SIGN_IN);
            assertEquals("Sign in with Google", App.text("document.querySelector('" + SIGN_IN + "').textContent"));
            App.waitForText(".sync-intro", "SpendVice has no server");
        } else {
            App.waitForText(".sync-page", "Sync needs Google Play services");
            assertEquals(0, App.count(SIGN_IN));
        }
        assertEquals("sync is not on", 0, App.count(".sync-status"));
    }

    @Test
    public void theFirstRunLinkOpensSignInAndBackChangesNothing() throws Exception {
        Device.prepare();
        App.open();
        App.waitForRoute("setup");
        App.chooseHome("DKK");
        if (!playServices()) {
            // Nothing to offer: the link is left out.
            assertEquals(0, App.count(JOIN_LINK));
            return;
        }
        App.waitForElement(JOIN_LINK);
        assertEquals("I already use SpendVice on another device",
            App.text("document.querySelector('" + JOIN_LINK + "').textContent"));
        String before = App.state().getJSONObject("settings").toString();

        // Android's Back, then the page's own button.
        for (int way = 0; way < 2; way++) {
            App.click(JOIN_LINK);
            App.waitForElement(".sync-join " + SIGN_IN);
            if (way == 0) Device.shell("input keyevent KEYCODE_BACK");
            else App.click(".sync-join > [data-key=sync-back]");
            App.waitForText(".onboarding .eyebrow", "1");
            App.waitForElement(JOIN_LINK);
            assertEquals(0, App.count(".sync-join"));
        }

        JSONObject settings = App.state().getJSONObject("settings");
        assertEquals(before, settings.toString());
        assertEquals(0, App.purchases().length());
        assertEquals("DKK", App.text("document.querySelector('select[name=home]').value"));
        assertEquals(0, App.plugin("Spend.getWatched()").getJSONArray("packages").length());
    }

    /** Looks at what the page asks for. What Google Play services does by itself is out of sight. */
    @Test
    public void aFirstRunAndAPurchaseAskGoogleForNothing() throws Exception {
        Device.prepare();
        Device.allowListener();
        App.open();
        // Keeps every address: what was loaded already is in the timing entries.
        assertTrue(App.is("(() => { performance.setResourceTimingBufferSize(5000); window.__asked = [];"
            + " const ask = window.fetch.bind(window); window.fetch = (...a) => {"
            + " window.__asked.push(String((a[0] && a[0].url) || a[0])); return ask(...a); }; return true; })()"));
        App.finishSetup();
        App.waitForListener();
        Device.bankPosts("Card payment", "You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel");
        App.waitForPurchases(1);
        // Whatever follows a new purchase has had time to start.
        SystemClock.sleep(8_000);

        String asked = App.text("performance.getEntriesByType('resource').map(e => e.name)"
            + ".concat(window.__asked).join(' ')");
        Log.i("SVTEST", "addresses outside the app: "
            + App.text("window.__asked.filter(a => /^https?:/.test(a)).join(' ')"));
        assertTrue("the list of requests is empty, so it proves nothing", asked.contains("/js/app.js"));
        assertFalse("asked Google: " + asked, asked.contains("googleapis.com"));
        assertFalse("asked Google: " + asked, asked.contains("accounts.google.com"));
    }
}
