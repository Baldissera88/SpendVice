package dk.baldissera.spendvice;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Log;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps the renewal reminders the web app sent and posts them when they are due. There is never
 * more than one alarm: an inexact one for the earliest reminder still to come.
 */
public class ReminderReceiver extends BroadcastReceiver {

    static final String ACTION_DUE = "dk.baldissera.spendvice.REMINDERS_DUE";
    static final String ACTION_OPEN = "dk.baldissera.spendvice.OPEN_SUBSCRIPTIONS";
    static final String EXTRA_TAP = "tap";

    private static final String TAG = "SpendVice";
    private static final String PREFS = "spendvice_reminders";
    private static final String ITEMS = "items";
    private static final String SENT = "sent";
    private static final String CHANNEL_NAME = "channelName";
    private static final String LAST_TAP = "lastTap";
    private static final String CHANNEL = "reminders";
    private static final int NOTIFICATION_ID = 1;
    private static final int COLOUR = 0xFF0F6553;
    private static final int MAX_ITEMS = 200;
    private static final int MAX_ID = 160;
    private static final int TITLE_LENGTH = 120;
    private static final int TEXT_LENGTH = 200;
    private static final long DAY = 24L * 60 * 60 * 1000;
    // A reminder that could not be posted for this long is dropped.
    private static final long STALE = 3 * DAY;
    // What has been posted is remembered longer than a yearly charge is ahead.
    private static final long REMEMBER = 400 * DAY;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && ACTION_DUE.equals(intent.getAction())) run(context);
    }

    // ---------- The list ----------

    /**
     * A new list from the web app; it replaces the one before.
     *
     * @param on      the switch in the app (and Pro); off empties the list and cancels the alarm
     * @param channel the channel's name in the app's language
     * @param items   {id, at, until, title, text}; at and until are milliseconds
     * @param keep    ids whose planned time has passed: a stored reminder with one of them stays as it
     *                is, so that a late alarm does not lose it
     */
    static synchronized void replace(Context context, boolean on, String channel, JSONArray items,
            Set<String> keep) throws JSONException {
        Map<String, JSONObject> next = new HashMap<>();
        List<String> order = new ArrayList<>();
        for (int i = 0; on && items != null && i < items.length() && order.size() < MAX_ITEMS; i++) {
            JSONObject item = read(items.optJSONObject(i));
            if (item == null) continue;
            String id = item.getString("id");
            if (!next.containsKey(id)) order.add(id);
            next.put(id, item);
        }
        JSONArray old = stored(context);
        for (int i = 0; on && i < old.length(); i++) {
            JSONObject item = old.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id");
            if (!keep.contains(id)) continue;
            if (!next.containsKey(id)) order.add(id);
            next.put(id, item);
        }
        JSONArray list = new JSONArray();
        for (String id : order) list.put(next.get(id));
        prefs(context).edit().putString(ITEMS, list.toString()).putString(CHANNEL_NAME, clean(channel, 60)).apply();
        // Made at once, so that it can be found in Android's settings before the first reminder.
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null && list.length() > 0) createChannel(context, manager);
        run(context);
    }

    /** An item from the web app with its values checked, or null. */
    private static JSONObject read(JSONObject item) throws JSONException {
        if (item == null) return null;
        String id = item.optString("id");
        long at = item.optLong("at");
        long until = item.optLong("until");
        String title = clean(item.optString("title"), TITLE_LENGTH);
        if (id.isEmpty() || id.length() > MAX_ID || at <= 0 || until < at || title.isEmpty()) return null;
        return new JSONObject()
            .put("id", id)
            .put("at", at)
            .put("until", until)
            .put("title", title)
            .put("text", clean(item.optString("text"), TEXT_LENGTH));
    }

    /** A shop name comes from another app's notification: one line, no direction marks, not too long. */
    private static String clean(String value, int length) {
        String line = value.replaceAll("[\\p{Cc}\\p{Cf}\\u2028\\u2029]+", " ").trim();
        if (line.length() <= length) return line;
        int end = Character.isHighSurrogate(line.charAt(length - 1)) ? length - 1 : length;
        return line.substring(0, end);
    }

    // ---------- Posting and the alarm ----------

    /**
     * Posts what is due, forgets what is stale or already posted, and sets the alarm for the next.
     * A due reminder that may not be posted (notifications off) waits until it goes stale.
     */
    static synchronized void run(Context context) {
        long now = System.currentTimeMillis();
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        boolean allowed = manager != null && manager.areNotificationsEnabled();
        if (allowed && stored(context).length() > 0) {
            createChannel(context, manager);
            allowed = !channelBlocked(context);
        }
        JSONArray items = stored(context);
        JSONObject sent = sent(context);
        JSONArray keep = new JSONArray();
        long earliest = Long.MAX_VALUE;
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id");
            long at = item.optLong("at");
            if (sent.has(id) || now > item.optLong("until") || now - at > STALE) continue;
            if (at > now) {
                earliest = Math.min(earliest, at);
            } else if (allowed && post(context, manager, item)) {
                try {
                    sent.put(id, now);
                } catch (JSONException impossible) {
                    Log.w(TAG, "Could not note a reminder", impossible);
                }
                continue;
            }
            keep.put(item);
        }
        forget(sent, now);
        prefs(context).edit().putString(ITEMS, keep.toString()).putString(SENT, sent.toString()).apply();
        arm(context, earliest);
    }

    private static void forget(JSONObject sent, long now) {
        List<String> old = new ArrayList<>();
        for (Iterator<String> keys = sent.keys(); keys.hasNext();) {
            String key = keys.next();
            if (now - sent.optLong(key) > REMEMBER) old.add(key);
        }
        for (String key : old) sent.remove(key);
    }

    /** One inexact alarm, which needs no permission; Long.MAX_VALUE cancels it. */
    private static void arm(Context context, long at) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        Intent intent = new Intent(context, ReminderReceiver.class).setAction(ACTION_DUE);
        PendingIntent pending = PendingIntent.getBroadcast(context, 0, intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        if (at == Long.MAX_VALUE) {
            alarms.cancel(pending);
            return;
        }
        alarms.set(AlarmManager.RTC_WAKEUP, at, pending);
    }

    private static boolean post(Context context, NotificationManager manager, JSONObject item) {
        String id = item.optString("id");
        // What a locked screen may show when the phone hides private content.
        Notification hidden = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_receipt)
            .setColor(COLOUR)
            .setContentTitle(context.getString(R.string.reminder_hidden_title))
            .build();
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(ACTION_OPEN)
            // Extras do not tell two pending intents apart, the data does.
            .setData(Uri.fromParts("spendvice", "reminder/" + id, null))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra(EXTRA_TAP, System.currentTimeMillis());
        PendingIntent open = PendingIntent.getActivity(context, 0, intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_receipt)
            .setColor(COLOUR)
            .setContentTitle(item.optString("title"))
            .setContentText(item.optString("text"))
            .setStyle(new Notification.BigTextStyle().bigText(item.optString("text")))
            .setContentIntent(open)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden)
            .setAutoCancel(true)
            .build();
        try {
            manager.notify("reminder:" + id, NOTIFICATION_ID, notification);
            return true;
        } catch (SecurityException denied) {
            Log.w(TAG, "Notifications are not allowed", denied);
            return false;
        }
    }

    private static void createChannel(Context context, NotificationManager manager) {
        String name = prefs(context).getString(CHANNEL_NAME, "");
        if (name == null || name.isEmpty()) name = context.getString(R.string.reminder_channel);
        // Creating a channel that exists only updates its name.
        manager.createNotificationChannel(
            new NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_DEFAULT));
    }

    static boolean channelBlocked(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return false;
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    // ---------- Storage ----------

    private static JSONArray stored(Context context) {
        try {
            return new JSONArray(prefs(context).getString(ITEMS, "[]"));
        } catch (JSONException broken) {
            return new JSONArray();
        }
    }

    /** Ids of the posted reminders, with when each was posted. */
    static synchronized JSONObject sent(Context context) {
        try {
            return new JSONObject(prefs(context).getString(SENT, "{}"));
        } catch (JSONException broken) {
            return new JSONObject();
        }
    }

    /** False when this tap on a reminder has been handled before. */
    static synchronized boolean firstTime(Context context, String tap) {
        if (tap.equals(prefs(context).getString(LAST_TAP, null))) return false;
        prefs(context).edit().putString(LAST_TAP, tap).apply();
        return true;
    }

    /** Part of "delete all data". The posted reminders are removed by Inbox.clearAll. */
    static synchronized void clear(Context context) {
        prefs(context).edit().clear().apply();
        arm(context, Long.MAX_VALUE);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
