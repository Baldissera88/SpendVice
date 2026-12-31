package dk.baldissera.spendvice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.List;
import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;

/** Reads notifications from the apps the owner picked and records the payments among them. */
public class PurchaseListener extends NotificationListenerService {

    private static final String TAG = "SpendVice";
    private static final String CHANNEL = "budget";

    // Set while Android has the listener connected, so the plugin can ask for a scan.
    private static volatile PurchaseListener connected;

    @Override
    public void onListenerConnected() {
        connected = this;
    }

    @Override
    public void onListenerDisconnected() {
        if (connected == this) connected = null;
    }

    /**
     * Goes through the notifications that are still showing on the phone and records the
     * payments not seen before. Returns how many were recorded, or -1 when the listener
     * is not connected. Android does not hand out notifications that were dismissed.
     */
    static int scanActive() {
        PurchaseListener listener = connected;
        if (listener == null) return -1;
        StatusBarNotification[] active;
        try {
            active = listener.getActiveNotifications();
        } catch (Exception error) {
            Log.w(TAG, "Could not read the active notifications: " + error.getClass().getSimpleName());
            return -1;
        }
        int recorded = 0;
        if (active == null) return 0;
        for (StatusBarNotification sbn : active) {
            try {
                if (listener.handle(sbn, false)) recorded++;
            } catch (Exception error) {
                Log.e(TAG, "Could not handle a notification: " + error.getClass().getSimpleName());
            }
        }
        return recorded;
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            handle(sbn, true);
        } catch (Exception error) {
            // The service must survive anything another app puts in a notification.
            Log.e(TAG, "Could not handle a notification: " + error.getClass().getSimpleName());
        }
    }

    /**
     * Returns true when a new purchase was recorded (a refund or a cash withdrawal is not one). Old notifications
     * (live = false) raise no budget warning and no receipt.
     */
    private boolean handle(StatusBarNotification sbn, boolean live) throws Exception {
        if (sbn == null) return false;
        String pkg = sbn.getPackageName();
        // Every app's notifications come through here: an app that is not picked ends at this line.
        if (pkg == null || pkg.equals(getPackageName()) || !Inbox.watches(this, pkg)) return false;
        Notification notification = sbn.getNotification();
        if (notification == null || sbn.isOngoing()) return false;
        if ((notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return false;
        Bundle extras = notification.extras;
        if (extras == null) return false;

        String title = string(extras, Notification.EXTRA_TITLE);
        String text = string(extras, Notification.EXTRA_TEXT);
        String big = string(extras, Notification.EXTRA_BIG_TEXT);
        if (big.length() > text.length()) text = big;
        if (title.isEmpty() && text.isEmpty()) return false;

        String home = Inbox.home(this);
        String app = label(pkg);
        // A format the user has taught the app comes first: they have looked at this app's
        // notifications themselves, also when the rule says "this is not a purchase".
        PurchaseParser.Parsed parsed = null;
        Refunds.Refund refund = null;
        Withdrawals.Withdrawal cash = null;
        String rule = null;
        UserRules.Match match = taught(pkg, title, text, home);
        if (match != null) {
            parsed = match.parsed;
            rule = match.ruleId;
        } else {
            // Before the purchases: cash out of a machine reads like one.
            cash = withdrawal(title, text, home);
            if (cash == null) {
                parsed = PurchaseParser.parse(title, text, home, app);
                if (parsed == null) refund = refund(title, text, home);
            }
        }
        JSONObject entry = new JSONObject();
        entry.put("pkg", pkg);
        entry.put("appLabel", app);
        entry.put("title", title);
        entry.put("text", text);
        entry.put("postedAt", sbn.getPostTime());
        entry.put("when", notification.when);
        entry.put("parsed", parsed != null || refund != null || cash != null);
        // The log says which of them it was.
        if (refund != null) entry.put("kind", "refund");
        if (cash != null) entry.put("kind", "cash");
        String key = SamePayment.key(pkg, notification.when > 0 ? notification.when : sbn.getPostTime(), title, text);
        // Names the entry in the log, for example for teaching its format.
        entry.put("id", key);
        if (parsed == null && refund == null && cash == null) {
            Inbox.record(this, entry, null, key, false);
            return false;
        }

        JSONObject item = new JSONObject();
        item.put("id", UUID.randomUUID().toString());
        item.put("pkg", pkg);
        item.put("appLabel", entry.getString("appLabel"));
        item.put("title", title);
        item.put("text", text);
        // An app that posts a notification again keeps the time of the payment in "when".
        long when = notification.when;
        item.put("postedAt", when > 0 && when < sbn.getPostTime() ? when : sbn.getPostTime());
        if (cash != null) {
            item.put("kind", "cash");
            putMoney(item, cash.amount, cash.currency, "", cash.home, home);
            item.put("fee", cash.fee);
            item.put("place", cash.place);
            // No budget, receipt or widget: nothing has been spent yet.
            if (Inbox.record(this, entry, item, "cash:" + key, false) != null && live) {
                SpendPlugin.purchaseRecorded(item);
            }
            return false;
        }
        if (refund != null) {
            item.put("kind", "refund");
            putMoney(item, refund.amount, refund.currency, refund.merchant, refund.home, home);
            // Its own key, so that it is never taken for the purchase it pays back.
            if (Inbox.record(this, entry, item, "refund:" + key, false) != null && live) {
                SpendPlugin.purchaseRecorded(item);
                takeOffWidget(item);
            }
            return false;
        }
        putMoney(item, parsed.amount, parsed.currency, parsed.merchant, parsed.home, home);
        if (rule != null) item.put("rule", rule);
        boolean canAlert = live && NotificationManagerCompat.from(this).areNotificationsEnabled();
        List<String> alerts = Inbox.record(this, entry, item, key, canAlert);
        // Seen before, or the app has already told about this payment.
        if (alerts == null) return false;
        try {
            for (String message : alerts) alert(message);
        } finally {
            if (live) {
                SpendPlugin.purchaseRecorded(item);
                announce(item);
            }
        }
        return true;
    }

    private static void putMoney(JSONObject item, double amount, String currency, String merchant, double charged,
            String home) throws JSONException {
        item.put("amount", amount);
        item.put("currency", currency);
        item.put("merchant", merchant);
        if (charged > 0) {
            item.put("home", charged);
            // The web app ignores the amount if the home currency has changed in the meantime.
            item.put("homeCurrency", home);
        }
    }

    // The features are kept apart: a fault in one of them must not cost a purchase.

    private static Refunds.Refund refund(String title, String text, String home) {
        try {
            return Refunds.parse(title, text, home);
        } catch (RuntimeException error) {
            Log.e(TAG, "Could not look for a refund: " + error.getClass().getSimpleName());
            return null;
        }
    }

    private static Withdrawals.Withdrawal withdrawal(String title, String text, String home) {
        try {
            return Withdrawals.parse(title, text, home);
        } catch (RuntimeException error) {
            Log.e(TAG, "Could not look for a cash withdrawal: " + error.getClass().getSimpleName());
            return null;
        }
    }

    private UserRules.Match taught(String pkg, String title, String text, String home) {
        try {
            return RuleStore.parse(this, pkg, title, text, home);
        } catch (RuntimeException error) {
            Log.e(TAG, "Could not use the taught formats: " + error.getClass().getSimpleName());
            return null;
        }
    }

    /** The receipt first, then the widget, which may show what the receipt step stored. */
    private void announce(JSONObject item) {
        try {
            ReceiptNotifier.purchase(this, item);
        } catch (RuntimeException error) {
            Log.e(TAG, "Could not post the receipt: " + error.getClass().getSimpleName());
        }
        try {
            SpendWidgetProvider.refresh(this);
        } catch (RuntimeException error) {
            Log.e(TAG, "Could not refresh the widget: " + error.getClass().getSimpleName());
        }
    }

    private void takeOffWidget(JSONObject item) {
        try {
            SpendWidgetProvider.takeBack(this, item);
            SpendWidgetProvider.refresh(this);
        } catch (RuntimeException error) {
            Log.e(TAG, "Could not refresh the widget: " + error.getClass().getSimpleName());
        }
    }

    private static String string(Bundle extras, String key) {
        CharSequence value = extras.getCharSequence(key);
        return value == null ? "" : value.toString().trim();
    }

    private String label(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            return pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
        } catch (PackageManager.NameNotFoundException hidden) {
            return pkg;
        }
    }

    private void alert(String message) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        String name = Inbox.channelName(this);
        if (name == null) name = getString(R.string.budget_channel);
        // Creating a channel that exists only updates its name.
        manager.createNotificationChannel(
            new NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_receipt)
            .setColor(0xFF0F6553)
            .setContentTitle("SpendVice")
            .setContentText(message)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(message))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build();
        try {
            NotificationManagerCompat.from(this).notify(message.hashCode(), notification);
        } catch (SecurityException denied) {
            Log.w(TAG, "Notifications are not allowed: " + denied.getClass().getSimpleName());
        }
    }
}
