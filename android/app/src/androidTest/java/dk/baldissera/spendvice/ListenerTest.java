package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.app.NotificationManager;
import android.os.Build;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Notifications of other apps, read by the real listener service, end up as purchases. */
@RunWith(AndroidJUnit4.class)
public class ListenerTest {

    private static final String HOTEL = "You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel";

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    private static void assertHotel(JSONObject p) throws Exception {
        assertEquals("Hotel Eksempel", p.getString("merchant"));
        assertEquals("SEK", p.getString("currency"));
        assertEquals(790.00, p.getDouble("amount"), 0.001);
        assertEquals(530.75, p.getDouble("home"), 0.001);
        assertEquals("bank", p.getString("homeSource"));
        assertFalse(p.getBoolean("pending"));
    }

    private static JSONObject logged(String text) throws Exception {
        JSONArray items = App.plugin("Spend.rawLog()").getJSONArray("items");
        for (int i = 0; i < items.length(); i++) {
            if (text.equals(items.getJSONObject(i).optString("text"))) return items.getJSONObject(i);
        }
        return null;
    }

    private static void waitForLog(String text) throws Exception {
        Device.waitFor("the listener to log '" + text + "'", 45_000, () -> logged(text) != null);
    }

    @Test
    public void paymentFromAnotherAppBecomesAPurchase() throws Exception {
        App.setUp();
        Device.bankPosts("Card payment", HOTEL);

        assertHotel(App.waitForPurchases(1));
        assertEquals(Device.BANK, App.purchases().getJSONObject(0).getJSONObject("source").getString("pkg"));
        assertEquals("Eksempel Bank", App.purchases().getJSONObject(0).getJSONObject("source").getString("label"));
        App.waitForText("#main .purchases", "Hotel Eksempel");
        App.waitForText("#today-total", "530.75");
        // The inbox is emptied once the purchase is saved.
        Device.waitFor("an empty inbox", 20_000, () -> App.plugin("Spend.drain()").getJSONArray("items").length() == 0);
    }

    /** `nf` is how sync knows that two phones read the same notification. */
    @Test
    public void aPurchaseKeepsAFingerprintAndARepeatedNotificationIsStoredOnce() throws Exception {
        App.setUp();
        Device.bankPosts("Card payment", HOTEL);
        JSONArray prints = App.waitForPurchases(1).getJSONArray("nf");
        assertEquals(1, prints.length());
        String print = prints.getString(0);
        assertTrue(print, print.matches("[0-9a-f]{16}\\.[0-9a-z]+"));

        Device.bankPosts("Card payment", HOTEL);
        SystemClock.sleep(8_000);
        assertEquals(1, App.purchases().length());
        JSONArray after = App.purchases().getJSONObject(0).getJSONArray("nf");
        for (int i = 0; i < after.length(); i++) {
            // The same words; only the minute after the dot may differ.
            assertEquals(print.split("\\.")[0], after.getString(i).split("\\.")[0]);
        }
    }

    @Test
    public void theSamePaymentFromAWalletIsStoredOnce() throws Exception {
        assumeTrue("posting as a second app needs API 31", Build.VERSION.SDK_INT >= 31);
        App.setUp();
        App.plugin("Spend.setWatched({ packages: ['" + Device.BANK + "', '" + Device.SHELL + "'] })");

        Device.bankPosts("Card payment", HOTEL);
        assertHotel(App.waitForPurchases(1));
        Device.shellPosts("Hotel Eksempel", "790,00 SEK with Visa 1234");
        waitForLog("790,00 SEK with Visa 1234");
        Device.waitFor("the two reports to be joined", 30_000,
            () -> App.purchases().length() == 1 && App.purchases().getJSONObject(0).getJSONArray("pkgs").length() == 2);
        assertHotel(App.purchases().getJSONObject(0));
        App.waitForText("#today-total", "530.75");
    }

    @Test
    public void refundAndCashWithdrawalAreRecognised() throws Exception {
        App.setUp();
        Device.bankPosts("Card payment", "You paid 45,00 DKK at Corner Deli");
        App.waitForPurchases(1);

        Device.bankPosts("Eksempel Bank", "Refund of 45,00 kr. from Corner Deli");
        Device.waitFor("the refund on the purchase", 45_000, () -> {
            JSONArray refunds = App.purchaseAt("Corner Deli").optJSONArray("refunds");
            return refunds != null && refunds.length() == 1 && refunds.getJSONObject(0).getDouble("amount") == 45;
        });
        assertEquals("a refund is no purchase", 1, App.purchases().length());

        Device.bankPosts("Eksempel Bank", "Cash withdrawal of 500 kr.");
        Device.waitFor("the withdrawal in the wallet", 45_000, () -> {
            JSONArray entries = App.state().getJSONObject("cash").getJSONArray("entries");
            return entries.length() == 1 && entries.getJSONObject(0).getDouble("amount") == 500;
        });
        assertEquals("a withdrawal is no purchase", 1, App.purchases().length());
    }

    @Test
    public void unrecognisedTextIsListedUnderLatestNotifications() throws Exception {
        App.setUp();
        String text = "Your monthly statement is ready";
        Device.bankPosts("Eksempel Bank", text);
        waitForLog(text);
        assertFalse(logged(text).getBoolean("parsed"));
        assertEquals(0, App.purchases().length());

        App.go("settings");
        App.waitForText("#main ul.log", text);
        App.waitForText("#main ul.log li .state.off", "Not recognised");
    }

    @Test
    public void aSpendingSummaryIsNotAPurchase() throws Exception {
        App.setUp();
        String summary = "Du har brugt 450,00 kr. i dag";
        // The title is a bank's name, so no shop is named anywhere.
        Device.bankPosts("Lunar", summary);
        waitForLog(summary);
        assertFalse(logged(summary).getBoolean("parsed"));
        assertEquals(0, App.purchases().length());

        // The same words around a shop's name are a purchase.
        Device.bankPosts("Eksempel Bank", "You paid 45,00 kr. at Eksempel Butik today");
        JSONObject p = App.waitForPurchases(1);
        assertEquals("Eksempel Butik", p.getString("merchant"));
        assertEquals(45.00, p.getDouble("amount"), 0.001);
        assertEquals("DKK", p.getString("currency"));

        App.go("settings");
        App.waitForText("#main ul.log", summary);
        App.waitForText("#main ul.log", "Eksempel Butik today");
        assertEquals("Not recognised", App.text("[...document.querySelectorAll('#main ul.log li')]"
            + ".find(li => li.textContent.includes('" + summary + "')).querySelector('.state.off').textContent"));
    }

    @Test
    public void aShopInTheTitleMakesAPurchaseOfADaysSpending() throws Exception {
        App.setUp();
        Device.bankPosts("Eksempel Marked", "Du har brugt 45 kr. i dag");
        JSONObject p = App.waitForPurchases(1);
        assertEquals("Eksempel Marked", p.getString("merchant"));
        assertEquals(45.00, p.getDouble("amount"), 0.001);
        assertEquals("DKK", p.getString("currency"));
    }

    @Test
    public void paymentFromAnAppThatIsNotPickedIsIgnored() throws Exception {
        App.setUp();
        App.plugin("Spend.setWatched({ packages: ['com.example.other'] })");
        Device.bankPosts("Card payment", HOTEL);
        SystemClock.sleep(5_000);
        assertEquals(0, App.plugin("Spend.rawLog()").getJSONArray("items").length());
        assertEquals(0, App.purchases().length());
    }

    @Test
    public void paymentWhileTheAppIsClosedIsThereOnTheNextStart() throws Exception {
        App.setUp();
        App.close();
        Device.bankPosts("Card payment", HOTEL);
        // Nothing on screen: only the listener service can take this in.
        SystemClock.sleep(5_000);
        App.open();
        assertHotel(App.waitForPurchases(1));
        App.waitForText("#main .purchases", "Hotel Eksempel");
        assertTrue(logged(HOTEL).getBoolean("parsed"));
    }

    private static int receipts() {
        int found = 0;
        NotificationManager manager = Device.app().getSystemService(NotificationManager.class);
        for (StatusBarNotification sbn : manager.getActiveNotifications()) {
            if (sbn.getTag() != null && sbn.getTag().startsWith("receipt:")) found++;
        }
        return found;
    }

    /** The inbox is added to line by line; each line must survive as it is, whatever is in the text. */
    @Test
    public void threePaymentsWhileTheAppIsClosedAreThereOnceEach() throws Exception {
        App.setUp();
        App.close();
        // The full stop keeps the second line out of the shop's name.
        String broken = "You paid 45,00 DKK at Corner Deli.\nThank you for \"shopping\"";
        Device.bankPosts("Card payment", broken);
        Device.bankPosts("Card payment", "You paid 30,00 DKK at Kiosk Eksempel");
        Device.bankPosts("Card payment", "You paid 62,00 DKK at Bakery Eksempel");
        // A receipt each says the listener has stored all three, without opening the app.
        Device.waitFor("three receipts", 45_000, () -> receipts() == 3);
        Log.i("SVTEST", "inbox: three receipts while closed");

        App.open();
        App.waitForPurchases(3);
        Device.waitFor("an empty inbox", 20_000, () -> App.plugin("Spend.drain()").getJSONArray("items").length() == 0);
        SystemClock.sleep(3_000);
        Log.i("SVTEST", "inbox: purchases " + App.purchases());
        assertEquals(3, App.purchases().length());
        assertEquals(45.00, App.purchaseAt("Corner Deli").getDouble("amount"), 0.001);
        assertEquals(30.00, App.purchaseAt("Kiosk Eksempel").getDouble("amount"), 0.001);
        assertEquals(62.00, App.purchaseAt("Bakery Eksempel").getDouble("amount"), 0.001);
        assertNotNull("the line break or the quotes were changed", logged(broken));
    }

    /** The listener holds the picked apps in memory: each change in settings must reach it. */
    @Test
    public void anAppUnpickedInSettingsIsIgnoredUntilPickedAgain() throws Exception {
        App.setUp();
        // The first payment makes the listener read the picked apps.
        Device.bankPosts("Card payment", "You paid 45,00 DKK at Corner Deli");
        App.waitForPurchases(1);

        App.go("settings");
        App.click("#main " + App.BANK_BOX);
        Device.waitFor("no app picked", 20_000,
            () -> App.plugin("Spend.getWatched()").getJSONArray("packages").length() == 0);
        String ignored = "You paid 30,00 DKK at Kiosk Eksempel";
        Device.bankPosts("Card payment", ignored);
        SystemClock.sleep(8_000);
        Log.i("SVTEST", "unpicked: log " + App.plugin("Spend.rawLog()"));
        assertNull("read from an app that is not picked", logged(ignored));
        assertEquals(1, App.purchases().length());

        App.click("#main " + App.BANK_BOX);
        Device.waitFor("the bank picked again", 20_000,
            () -> App.plugin("Spend.getWatched()").getJSONArray("packages").length() == 1);
        Device.bankPosts("Card payment", "You paid 62,00 DKK at Bakery Eksempel");
        App.waitForPurchases(2);
        assertEquals(62.00, App.purchaseAt("Bakery Eksempel").getDouble("amount"), 0.001);
    }
}
