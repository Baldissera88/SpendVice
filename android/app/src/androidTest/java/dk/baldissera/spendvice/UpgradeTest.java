package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.content.pm.PackageInfo;
import android.os.SystemClock;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Data survives an update. Run in two parts by the workflow, with the old app installed and then
 * with the new build installed over it: "seed" and "verify" from 2.0.0, "seed24" and "verify24"
 * from 2.4.0. Each pair uses nothing that its old version lacks. The phase is the method's name.
 */
@RunWith(AndroidJUnit4.class)
public class UpgradeTest {

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    private static boolean phase(String name) {
        return name.equals(InstrumentationRegistry.getArguments().getString("upgradePhase"));
    }

    @Test
    public void seed() throws Exception {
        assumeTrue(phase("seed"));
        App.setUp();
        Device.bankPosts("Card payment", "You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel");
        App.waitForPurchases(1);
        assertEquals("2.0.0", version());
    }

    @Test
    public void verify() throws Exception {
        assumeTrue(phase("verify"));
        Device.prepare();
        App.open();
        App.waitForRoute("home");
        assertEquals("Hotel Eksempel", App.waitForPurchases(1).getString("merchant"));
        assertEquals(530.75, App.purchases().getJSONObject(0).getDouble("home"), 0.001);
        assertEquals(1, App.plugin("Spend.getWatched()").getJSONArray("packages").length());
        // Notification access and the listener carry over.
        App.waitForListener();
        Device.bankPosts("Card payment", "You paid 30,00 DKK at Kiosk Eksempel");
        App.waitForPurchases(2);
    }

    private static final String FORMAT = "{\"spendvice\":\"format\",\"version\":1,\"app\":\"Eksempel Bank\",\"pkg\":\""
        + Device.BANK + "\",\"kind\":\"purchase\",\"title\":\"Member club\","
        + "\"text\":\"Tab of {amount} {currency} signed at {shop}\",\"currency\":\"\"}";

    /** The class came after 2.4.0, so it tells which build is installed: both say version 2.4.0. */
    private static boolean newBuild() {
        try {
            Class.forName("dk.baldissera.spendvice.LineFile");
            return true;
        } catch (ClassNotFoundException old) {
            return false;
        }
    }

    /** How many lines of the listener's inbox file name the shop. */
    private static int inbox(String shop) throws Exception {
        File file = new File(Device.app().getFilesDir(), "inbox.jsonl");
        if (!file.exists()) return 0;
        int found = 0;
        for (String line : Files.readAllLines(file.toPath(), StandardCharsets.UTF_8)) {
            if (line.contains(shop)) found++;
        }
        return found;
    }

    private static void waitForInbox(String... shops) throws Exception {
        for (String shop : shops) {
            Device.waitFor(shop + " once in the inbox file", 45_000, () -> inbox(shop) == 1);
        }
    }

    private static int cashEntries() throws Exception {
        JSONObject cash = App.state().optJSONObject("cash");
        return cash == null ? 0 : cash.getJSONArray("entries").length();
    }

    @Test
    public void seed24() throws Exception {
        assumeTrue(phase("seed24"));
        assertEquals("2.4.0", version());
        assertFalse("this is not the released 2.4.0", newBuild());
        App.setUp();

        // Read from a notification, so with a fingerprint.
        Device.bankPosts("Card payment", "You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel");
        App.waitForPurchases(1);
        Device.bankPosts("Card payment", "You paid 45,00 DKK at Corner Deli");
        App.waitForPurchases(2);
        Device.bankPosts("Eksempel Bank", "Refund of 45,00 kr. from Corner Deli");
        Device.waitFor("the refund", 45_000, () -> App.purchaseAt("Corner Deli").has("refunds"));
        Device.bankPosts("Eksempel Bank", "Cash withdrawal of 500 kr.");
        Device.waitFor("the cash", 45_000, () -> cashEntries() == 1);

        // Typed by hand.
        App.go("home");
        App.click("#main .btn.primary.big");
        App.fill("dialog[open] input[name=merchant]", "Bakery Eksempel", "input");
        App.fill("dialog[open] input[name=amount]", "62", "input");
        App.click("dialog[open] .quick-save");
        App.waitForPurchases(3);

        App.go("settings");
        App.fill("input[name=monthBudget]", "5000", "input");
        App.is("(document.querySelector('input[name=monthBudget]').form.requestSubmit(), true)");
        Device.waitFor("the budget", 20_000,
            () -> App.state().getJSONObject("settings").optInt("monthBudget") == 5000);

        // A taught message type, added as a shared one.
        App.go("settings/teach");
        App.clickButton("Add a shared message type");
        App.fill("dialog[open] textarea[name=format]", FORMAT, "input");
        App.clickButton("Continue");
        App.clickButton("Add message type");
        Device.waitFor("the taught rule", 20_000, () -> App.state().getJSONArray("rules").length() == 1);
        Device.bankPosts("Member club", "Tab of 99,00 DKK signed at Clubhouse Eksempel");
        App.waitForPurchases(4);
        assertFalse("not read by the rule", App.purchaseAt("Clubhouse Eksempel").optString("rule").isEmpty());

        App.go("settings");
        App.fill("select[name=language]", "de", "change");
        App.waitForText("#region h2", "Währung und Sprache");
        assertFalse("the app lock is on", App.plugin("SpendLock.status()").getBoolean("enabled"));
        App.go("settings/sync");
        App.waitForText("#main h1", "Synchronisierung");
        assertEquals("sync is on", 0, App.count(".sync-status"));

        // Closed, and not opened again before the upgrade: these stay in the old inbox file.
        App.close();
        Device.bankPosts("Card payment", "You paid 71,00 DKK at Florist Eksempel");
        Device.bankPosts("Card payment", "You paid 83,00 DKK at Museum Eksempel");
        waitForInbox("Florist Eksempel", "Museum Eksempel");
        // What Android has not written to the disk yet is lost when the run ends and the app is stopped.
        SystemClock.sleep(5_000);
        Log.i("SVTEST", "seed24: two payments wait in the inbox file");
    }

    @Test
    public void verify24() throws Exception {
        assumeTrue(phase("verify24"));
        assertTrue("the new build is not installed", newBuild());
        PackageInfo info = Device.app().getPackageManager().getPackageInfo(Device.APP, 0);
        assertTrue("not installed over the old app", info.lastUpdateTime > info.firstInstallTime);
        Device.prepare();
        assertTrue("notification access did not carry over",
            Device.shell("settings get secure enabled_notification_listeners").contains(Device.LISTENER));
        assertEquals("the waiting payment is gone", 1, inbox("Florist Eksempel"));
        assertEquals("the waiting payment is gone", 1, inbox("Museum Eksempel"));

        // Before the app is opened, so that the new listener adds to the file 2.4.0 wrote.
        Device.allowListener();
        SystemClock.sleep(10_000);
        Device.bankPosts("Card payment", "You paid 30,00 DKK at Kiosk Eksempel");
        waitForInbox("Kiosk Eksempel", "Florist Eksempel", "Museum Eksempel");
        Log.i("SVTEST", "verify24: three payments in the inbox file");

        LanguageTest.openReadingEverything("Heute");
        App.waitForText("nav.tabs", "Käufe");
        App.waitForPurchases(7);
        App.waitForListener();
        Device.waitFor("an empty inbox", 20_000, () -> App.plugin("Spend.drain()").getJSONArray("items").length() == 0);
        SystemClock.sleep(3_000);
        Log.i("SVTEST", "verify24: purchases " + App.purchases());
        assertEquals(7, App.purchases().length());
        String[] shops = {"Hotel Eksempel", "Corner Deli", "Bakery Eksempel", "Clubhouse Eksempel",
            "Florist Eksempel", "Museum Eksempel", "Kiosk Eksempel"};
        double[] amounts = {790, 45, 62, 99, 71, 83, 30};
        for (int i = 0; i < shops.length; i++) {
            assertEquals(shops[i], amounts[i], App.purchaseAt(shops[i]).getDouble("amount"), 0.001);
        }
        assertEquals(530.75, App.purchaseAt("Hotel Eksempel").getDouble("home"), 0.001);
        assertTrue("the fingerprint is gone", App.purchaseAt("Hotel Eksempel").getJSONArray("nf").length() > 0);
        assertEquals(45, App.purchaseAt("Corner Deli").getJSONArray("refunds").getJSONObject(0).getDouble("amount"), 0.001);
        assertEquals(1, cashEntries());
        JSONObject state = App.state();
        assertEquals(5000, state.getJSONObject("settings").getInt("monthBudget"));
        assertEquals("de", state.getJSONObject("settings").getString("language"));
        assertEquals(1, state.getJSONArray("rules").length());
        assertEquals(1, App.plugin("Spend.getWatched()").getJSONArray("packages").length());
        assertFalse("the app lock is on", App.plugin("SpendLock.status()").getBoolean("enabled"));

        // The taught message type still reaches the listener.
        Device.bankPosts("Member club", "Tab of 88,00 DKK signed at Lounge Eksempel");
        App.waitForPurchases(8);
        assertFalse("not read by the rule", App.purchaseAt("Lounge Eksempel").optString("rule").isEmpty());

        App.go("settings/sync");
        App.waitForText("#main h1", "Synchronisierung");
        assertEquals("sync is on", 0, App.count(".sync-status"));
    }

    private static String version() throws Exception {
        return Device.app().getPackageManager().getPackageInfo(Device.APP, 0).versionName;
    }
}
