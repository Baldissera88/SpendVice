package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetHostView;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Receipts, widgets, the Quick Settings tile, shortcuts and reminders as Android runs them. */
@RunWith(AndroidJUnit4.class)
public class SystemSurfacesTest {

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    private static Notification posted(String tagStart) {
        NotificationManager manager = Device.app().getSystemService(NotificationManager.class);
        for (StatusBarNotification sbn : manager.getActiveNotifications()) {
            if (sbn.getTag() != null && sbn.getTag().startsWith(tagStart)) return sbn.getNotification();
        }
        return null;
    }

    @Test
    public void receiptIsPostedAndOpensThePurchase() throws Exception {
        App.setUp();
        Device.bankPosts("Card payment", "You paid 45,00 DKK at Corner Deli");
        App.waitForPurchases(1);
        Device.waitFor("the receipt notification", 30_000, () -> posted("receipt:") != null);
        Notification receipt = posted("receipt:");
        String title = String.valueOf(receipt.extras.getCharSequence(Notification.EXTRA_TITLE));
        assertTrue(title, title.contains("Corner Deli") && title.contains("45"));
        assertNotNull(receipt.actions);
        assertEquals(3, receipt.actions.length);

        // A category button reaches the purchase.
        String label = String.valueOf(receipt.actions[1].title);
        receipt.actions[1].actionIntent.send();
        Device.waitFor("the category " + label + " on the purchase", 30_000,
            () -> App.purchaseAt("Corner Deli").getBoolean("catManual"));

        // Tapping a receipt opens the sheet of its purchase.
        App.go("home");
        receipt.contentIntent.send();
        App.waitForRoute("purchases");
        App.waitForElement("dialog[open]");
        Device.waitFor("the sheet of Corner Deli", 20_000,
            () -> App.is("[...document.querySelectorAll('dialog[open] input')].some(i => i.value === 'Corner Deli')"));
    }

    private static boolean shows(View view, String part) {
        if (view.getVisibility() != View.VISIBLE) return false;
        if (view instanceof TextView && ((TextView) view).getText().toString().contains(part)) return true;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                if (shows(group.getChildAt(i), part)) return true;
            }
        }
        return false;
    }

    private static String words(View view) {
        if (view.getVisibility() != View.VISIBLE) return "";
        if (view instanceof TextView) return "[" + ((TextView) view).getText() + "]";
        StringBuilder out = new StringBuilder();
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) out.append(words(group.getChildAt(i)));
        }
        return out.toString();
    }

    private static boolean onMain(AtomicReference<AppWidgetHostView> view, String part) {
        AtomicReference<Boolean> found = new AtomicReference<>(false);
        Device.instrumentation().runOnMainSync(() -> {
            found.set(shows(view.get(), part));
            if (!found.get()) Log.i("SVTEST", "widget shows " + words(view.get()));
        });
        return found.get();
    }

    @Test
    public void bothWidgetsBindAndShowTheTotals() throws Exception {
        App.setUp();
        Device.bankPosts("Card payment", "You paid 45,00 DKK at Corner Deli");
        App.waitForPurchases(1);
        Device.shell("appwidget grantbind --package " + Device.APP + " --user 0");

        AppWidgetHost host = new AppWidgetHost(Device.app(), 77);
        AppWidgetManager manager = AppWidgetManager.getInstance(Device.app());
        Class<?>[] providers = {SpendWidgetProvider.class, SpendWidgetWideProvider.class};
        AtomicReference<AppWidgetHostView> small = new AtomicReference<>();
        AtomicReference<AppWidgetHostView> wide = new AtomicReference<>();
        try {
            Device.instrumentation().runOnMainSync(host::startListening);
            for (int i = 0; i < providers.length; i++) {
                AtomicReference<AppWidgetHostView> view = i == 0 ? small : wide;
                int id = host.allocateAppWidgetId();
                ComponentName provider = new ComponentName(Device.app(), providers[i]);
                assertTrue("could not bind " + provider, manager.bindAppWidgetIdIfAllowed(id, provider));
                AppWidgetProviderInfo info = manager.getAppWidgetInfo(id);
                Device.instrumentation().runOnMainSync(() -> view.set(host.createView(Device.app(), id, info)));
                Device.waitFor(providers[i].getSimpleName() + " to show today's 45", 30_000, () -> onMain(view, "45.00"));
            }
            // With the app closed the listener updates the widget by itself.
            App.close();
            Device.bankPosts("Card payment", "You paid 30,00 DKK at Kiosk Eksempel");
            Device.waitFor("the small widget to show 75", 30_000, () -> onMain(small, "75.00"));
            Device.waitFor("the wide widget to show 75", 30_000, () -> onMain(wide, "75.00"));
        } finally {
            host.deleteHost();
            Device.shell("appwidget revokebind --package " + Device.APP + " --user 0");
        }
    }

    private static void assertQuickSheet(boolean cash) throws Exception {
        App.waitForPage();
        App.waitForElement("dialog[open] input[name=amount]");
        assertEquals("home", App.text("document.body.dataset.route"));
        App.waitForElement("dialog[open] button[data-category]");
        Device.waitFor("the amount field to have the focus", 20_000,
            () -> App.is("document.activeElement && document.activeElement.name === 'amount'"));
        Log.i("SVTEST", "quick sheet (cash " + cash + "): " + App.text("document.querySelector('dialog[open]').innerText").replace('\n', '|'));
    }

    @Test
    public void quickSettingsTileOpensTheAddSheet() throws Exception {
        assumeTrue("clicking a tile from the shell needs API 29", Build.VERSION.SDK_INT >= 29);
        App.setUp();
        App.close();
        String tile = Device.APP + "/" + Device.APP + ".AddTileService";
        try {
            Device.shell("cmd statusbar add-tile " + tile);
            Device.shell("cmd statusbar expand-settings");
            SystemClock.sleep(2_000);
            Device.shell("cmd statusbar click-tile " + tile);
            Device.waitFor("the tile to open SpendVice", 30_000, () -> App.resumed() != null);
            assertQuickSheet(false);
        } finally {
            Device.shell("cmd statusbar collapse");
            Device.shell("cmd statusbar remove-tile " + tile);
        }
    }

    @Test
    public void cashShortcutOpensTheCashSheet() throws Exception {
        App.setUp();
        App.close();
        App.open(new Intent(Intent.ACTION_VIEW, Uri.parse("spendvice://quick/add/cash"))
            .setClass(Device.app(), MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        assertQuickSheet(true);

        // A mistake is said under the field, not in a toast.
        App.click("dialog[open] .quick-save");
        App.waitForText("dialog[open] .ux-error", "Type an amount");
        assertEquals("", App.text("document.getElementById('toast').textContent.trim()"));
    }

    /** Only the web edition fills the sheet in from a link; the phone takes no such thing from outside. */
    @Test
    public void aLinkFromOutsideCannotFillInAPurchase() throws Exception {
        App.setUp();
        App.close();
        Uri link = Uri.parse("spendvice://quick/add?amount=45&shop=Example");
        Intent view = new Intent(Intent.ACTION_VIEW, link).setPackage(Device.APP);
        assertEquals("another app can reach the address", 0,
            Device.app().getPackageManager().queryIntentActivities(view, 0).size());

        // Even when the activity is named, what follows the '?' is dropped.
        App.open(new Intent(Intent.ACTION_VIEW, link)
            .setClass(Device.app(), MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        assertQuickSheet(false);
        assertEquals("", App.text("document.querySelector('dialog[open] input[name=amount]').value"));
        assertEquals("", App.text("document.querySelector('dialog[open] input[name=merchant]').value"));
        assertEquals(0, App.purchases().length());
    }

    private static void schedule(String id, long inMillis) throws Exception {
        App.plugin("SpendReminders.schedule({ on: true, channel: 'Reminders', keep: [], items: [{ id: '" + id
            + "', at: Date.now() + " + inMillis + ", until: Date.now() + " + (inMillis + 86_400_000L)
            + ", title: 'Streaming Eksempel', text: 'Charged again soon' }] })");
    }

    private static PendingIntent alarm(int flags) {
        Intent due = new Intent(Device.app(), ReminderReceiver.class).setAction(ReminderReceiver.ACTION_DUE);
        return PendingIntent.getBroadcast(Device.app(), 0, due, flags | PendingIntent.FLAG_IMMUTABLE);
    }

    @Test
    public void dueReminderIsPostedAndOpensSubscriptions() throws Exception {
        App.setUp();
        schedule("soon", 5_000);
        assertNotNull("no alarm was set", alarm(PendingIntent.FLAG_NO_CREATE));
        SystemClock.sleep(6_000);
        // The alarm is inexact; the broadcast it would send is sent here if it has not fired yet.
        alarm(0).send();
        Device.waitFor("the reminder notification", 30_000, () -> posted("reminder:soon") != null);
        Notification reminder = posted("reminder:soon");
        assertEquals("Streaming Eksempel", String.valueOf(reminder.extras.getCharSequence(Notification.EXTRA_TITLE)));
        reminder.contentIntent.send();
        App.waitForRoute("subscriptions");
    }

    @Test
    public void bootReceiverSetsTheAlarmAgain() throws Exception {
        App.setUp();
        schedule("later", 86_400_000L);
        alarm(0).cancel();
        assertNull(alarm(PendingIntent.FLAG_NO_CREATE));
        // Only the system may send the broadcast, so the receiver is called directly.
        new BootReceiver().onReceive(Device.app(), new Intent(Intent.ACTION_BOOT_COMPLETED));
        assertNotNull("the alarm was not set again", alarm(PendingIntent.FLAG_NO_CREATE));
    }
}
