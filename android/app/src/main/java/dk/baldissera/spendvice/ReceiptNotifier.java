package dk.baldissera.spendvice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.util.Log;
import java.text.NumberFormat;
import java.util.Currency;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The quiet "Recorded: ..." notification after a purchase, and the categories chosen with its
 * buttons. The chosen category waits here until the web app has applied it to the purchase.
 */
final class ReceiptNotifier {

    static final String ACTION_OPEN = "dk.baldissera.spendvice.OPEN_PURCHASE";
    static final String ACTION_CATEGORY = "dk.baldissera.spendvice.SET_CATEGORY";
    static final String EXTRA_PURCHASE = "purchase";
    static final String EXTRA_NONCE = "nonce";
    static final String EXTRA_CATEGORY = "category";
    static final String EXTRA_LABEL = "label";
    static final String EXTRA_TEXT = "text";

    private static final String TAG = "SpendVice";
    private static final String PREFS = "spendvice_receipt";
    private static final String CHANNEL = "receipts";
    private static final String CORRECTIONS = "corrections";
    private static final String NEXT_CODE = "nextCode";
    private static final String LAST_TAP = "lastTap";
    private static final int NOTIFICATION_ID = 1;
    private static final int COLOUR = 0xFF0F6553;
    private static final int MAX_ACTIONS = 3;
    private static final int MAX_CORRECTIONS = 100;
    private static final int SHOP_LENGTH = 60;

    private ReceiptNotifier() {}

    /**
     * Called by the listener after a purchase was recorded from a new notification.
     *
     * @param item the inbox item: id, pkg, appLabel, title, text, postedAt, amount, currency,
     *             merchant, twin (another app already reported it), and when known home with
     *             homeCurrency, and rule
     */
    static void purchase(Context context, JSONObject item) {
        // A second report of one payment gets no receipt, and money back is not a purchase.
        if (item == null || item.optBoolean("twin") || "refund".equals(item.optString("kind"))) return;
        // The widget counts the purchase also when receipts are off.
        SpendWidgetProvider.bump(context, item);

        JSONObject data = SpendWidgetProvider.data(context);
        if (data != null && !data.optBoolean("receipts", true)) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled()) return;
        String id = item.optString("id");
        double amount = item.optDouble("amount", 0);
        if (!validId(id) || !(amount > 0)) return;

        // Creating a channel that exists only updates its name.
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,
            text(context, data, "channel", R.string.receipt_channel), NotificationManager.IMPORTANCE_LOW));

        String home = Inbox.home(context);
        String currency = item.optString("currency");
        double charged = item.optDouble("home", 0);
        if (charged > 0 && home.equals(item.optString("homeCurrency"))) {
            amount = charged;
            currency = home;
        }
        String shop = clean(item.optString("merchant"));
        String template = shop.isEmpty()
            ? text(context, data, "textNoShop", R.string.receipt_text_no_shop)
            : text(context, data, "text", R.string.receipt_text);
        // The amount first: a shop name is put in last, so that it is never read as a placeholder.
        String message = template
            .replace("{amount}", money(amount, currency, locale(data)))
            .replace("{shop}", shop);

        int code = nextCode(context);
        Notification.Builder builder = builder(context, message, open(context, id, code));
        JSONArray categories = data == null ? null : data.optJSONArray("categories");
        int actions = 0;
        for (int i = 0; categories != null && i < categories.length() && actions < MAX_ACTIONS; i++) {
            JSONObject category = categories.optJSONObject(i);
            if (category == null) continue;
            String key = category.optString("id");
            String label = category.optString("label");
            if (!validCategory(key) || label.isEmpty()) continue;
            actions++;
            builder.addAction(new Notification.Action.Builder((Icon) null, label,
                choose(context, id, key, label, message, code + actions)).build());
        }
        post(manager, id, builder.build());
    }

    /** The receipt again, without buttons, saying which category was chosen. It goes away by itself. */
    static void chosen(Context context, String id, String message, String label) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        if (message == null || label == null || !manager.areNotificationsEnabled()) {
            manager.cancel(tag(id), NOTIFICATION_ID);
            return;
        }
        Notification notification = builder(context, message, open(context, id, nextCode(context)))
            .setContentText(label)
            .setTimeoutAfter(4000)
            .build();
        post(manager, id, notification);
    }

    private static Notification.Builder builder(Context context, String message, PendingIntent open) {
        // What a locked screen may show when the phone hides private content.
        Notification hidden = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_receipt)
            .setColor(COLOUR)
            .setContentTitle("SpendVice")
            .build();
        return new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_receipt)
            .setColor(COLOUR)
            .setContentTitle(message)
            .setContentIntent(open)
            .setCategory(Notification.CATEGORY_STATUS)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true);
    }

    private static void post(NotificationManager manager, String id, Notification notification) {
        try {
            manager.notify(tag(id), NOTIFICATION_ID, notification);
        } catch (SecurityException denied) {
            Log.w(TAG, "Notifications are not allowed: " + denied.getClass().getSimpleName());
        }
    }

    private static String tag(String id) {
        return "receipt:" + id;
    }

    private static PendingIntent open(Context context, String id, int code) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(ACTION_OPEN)
            // Extras do not tell two pending intents apart, the data does.
            .setData(Uri.fromParts("spendvice", "open/" + id, null))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra(EXTRA_PURCHASE, id)
            .putExtra(EXTRA_NONCE, code);
        return PendingIntent.getActivity(context, code, intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static PendingIntent choose(Context context, String id, String category, String label, String message,
            int code) {
        Intent intent = new Intent(context, ReceiptActionReceiver.class)
            .setAction(ACTION_CATEGORY)
            .setData(Uri.fromParts("spendvice", "category/" + id + "/" + category, null))
            .putExtra(EXTRA_PURCHASE, id)
            .putExtra(EXTRA_CATEGORY, category)
            .putExtra(EXTRA_LABEL, label)
            .putExtra(EXTRA_TEXT, message);
        return PendingIntent.getBroadcast(context, code, intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** A block of request codes for one receipt: one to open it and one per button. */
    private static synchronized int nextCode(Context context) {
        SharedPreferences prefs = prefs(context);
        int code = prefs.getInt(NEXT_CODE, 1);
        int next = code > Integer.MAX_VALUE - 100 ? 1 : code + MAX_ACTIONS + 1;
        prefs.edit().putInt(NEXT_CODE, next).apply();
        return code;
    }

    // ---------- Corrections waiting for the web app ----------

    static boolean validId(String id) {
        return id != null && id.matches("[A-Za-z0-9._:-]{1,100}");
    }

    static boolean validCategory(String category) {
        return category != null && category.matches("[a-z]{1,20}");
    }

    static synchronized void correct(Context context, String id, String category) throws JSONException {
        JSONArray old = corrections(context);
        JSONArray keep = new JSONArray();
        for (int i = Math.max(0, old.length() - MAX_CORRECTIONS + 1); i < old.length(); i++) {
            JSONObject entry = old.optJSONObject(i);
            // The latest choice for a purchase wins.
            if (entry != null && !id.equals(entry.optString("id"))) keep.put(entry);
        }
        long now = System.currentTimeMillis();
        keep.put(new JSONObject()
            .put("key", id + ":" + category + ":" + now)
            .put("id", id)
            .put("category", category)
            .put("at", now));
        prefs(context).edit().putString(CORRECTIONS, keep.toString()).apply();
    }

    static synchronized JSONArray corrections(Context context) {
        try {
            return new JSONArray(prefs(context).getString(CORRECTIONS, "[]"));
        } catch (JSONException broken) {
            return new JSONArray();
        }
    }

    /** Removes the corrections the web app has saved. */
    static synchronized void ack(Context context, Set<String> keys) {
        JSONArray old = corrections(context);
        JSONArray keep = new JSONArray();
        Set<String> done = new HashSet<>(keys);
        for (int i = 0; i < old.length(); i++) {
            JSONObject entry = old.optJSONObject(i);
            if (entry != null && !done.contains(entry.optString("key"))) keep.put(entry);
        }
        prefs(context).edit().putString(CORRECTIONS, keep.toString()).apply();
    }

    /** False when this tap on a receipt has been handled before. */
    static synchronized boolean firstTime(Context context, String tap) {
        if (tap.equals(prefs(context).getString(LAST_TAP, null))) return false;
        prefs(context).edit().putString(LAST_TAP, tap).apply();
        return true;
    }

    static boolean channelBlocked(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return false;
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    /** Part of "delete all data". The posted receipts are removed by Inbox.clearAll. */
    static synchronized void clear(Context context) {
        prefs(context).edit().remove(CORRECTIONS).remove(LAST_TAP).apply();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ---------- Texts ----------

    /** The text the web app sent in the user's language, or the one of the phone's language. */
    private static String text(Context context, JSONObject data, String key, int fallback) {
        String value = data == null ? "" : data.optString(key);
        return value.isEmpty() ? context.getString(fallback) : value;
    }

    static Locale locale(JSONObject data) {
        String tag = data == null ? "" : data.optString("locale");
        return tag.isEmpty() ? Locale.getDefault() : Locale.forLanguageTag(tag);
    }

    /** Close to the web app's own format; the web app is not running when this is needed. */
    static String money(double amount, String code, Locale locale) {
        try {
            Currency currency = Currency.getInstance(code);
            NumberFormat format = NumberFormat.getCurrencyInstance(locale);
            format.setCurrency(currency);
            int digits = currency.getDefaultFractionDigits();
            if (digits >= 0) {
                // The order matters: the maximum must never be below the minimum.
                format.setMaximumFractionDigits(digits);
                format.setMinimumFractionDigits(digits);
            }
            return format.format(amount);
        } catch (IllegalArgumentException unknown) {
            return String.format(locale, "%.2f %s", amount, code);
        }
    }

    /** A shop name comes from another app's notification: one line, no direction marks, not too long. */
    private static String clean(String name) {
        String line = name.replaceAll("[\\p{Cc}\\p{Cf}\\u2028\\u2029]+", " ").trim();
        if (line.length() <= SHOP_LENGTH) return line;
        int end = Character.isHighSurrogate(line.charAt(SHOP_LENGTH - 1)) ? SHOP_LENGTH - 1 : SHOP_LENGTH;
        return line.substring(0, end) + "…";
    }
}
