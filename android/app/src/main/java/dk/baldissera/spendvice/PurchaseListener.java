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
            Log.w(TAG, "Could not read the active notifications", error);
            return -1;
        }
        int recorded = 0;
        if (active == null) return 0;
        for (StatusBarNotification sbn : active) {
            try {
                if (listener.handle(sbn, false)) recorded++;
            } catch (Exception error) {
                Log.e(TAG, "Could not handle a notification", error);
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
            Log.e(TAG, "Could not handle a notification", error);
        }
    }

    /** Returns true when a new purchase was recorded. Old notifications (live = false) raise no budget warning. */
    private boolean handle(StatusBarNotification sbn, boolean live) throws Exception {
        if (sbn == null) return false;
        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.equals(getPackageName()) || !Inbox.watched(this).contains(pkg)) return false;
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

        PurchaseParser.Parsed parsed = PurchaseParser.parse(title, text);
        JSONObject entry = new JSONObject();
        entry.put("pkg", pkg);
        entry.put("appLabel", label(pkg));
        entry.put("title", title);
        entry.put("text", text);
        entry.put("postedAt", sbn.getPostTime());
        entry.put("when", notification.when);
        entry.put("parsed", parsed != null);
        if (!Inbox.logRaw(this, entry) || parsed == null) return false;

        JSONObject item = new JSONObject();
        item.put("id", UUID.randomUUID().toString());
        item.put("pkg", pkg);
        item.put("appLabel", entry.getString("appLabel"));
        item.put("title", title);
        item.put("text", text);
        // An app that posts a notification again keeps the time of the payment in "when".
        long when = notification.when;
        item.put("postedAt", when > 0 && when < sbn.getPostTime() ? when : sbn.getPostTime());
        item.put("amount", parsed.amount);
        item.put("currency", parsed.currency);
        item.put("merchant", parsed.merchant);
        if (parsed.dkk > 0) item.put("dkk", parsed.dkk);
        boolean canAlert = live && NotificationManagerCompat.from(this).areNotificationsEnabled();
        List<String> alerts = Inbox.addPurchase(this, item, canAlert);
        // The app has already told about this payment.
        if (alerts == null) return false;
        try {
            for (String message : alerts) alert(message);
        } finally {
            if (live) SpendPlugin.purchaseRecorded(item);
        }
        return true;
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
        manager.createNotificationChannel(
            new NotificationChannel(CHANNEL, "Budgetadvarsler", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_receipt)
            .setContentTitle("SpendVice")
            .setContentText(message)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(message))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build();
        try {
            NotificationManagerCompat.from(this).notify(message.hashCode(), notification);
        } catch (SecurityException denied) {
            Log.w(TAG, "Notifications are not allowed", denied);
        }
    }
}
