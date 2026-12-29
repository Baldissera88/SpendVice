package dk.baldissera.spendvice;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The home-screen widget, 2x1 (this class) and 4x2 (SpendWidgetWideProvider). It draws what the
 * web app last sent; the listener adds new purchases and takes off refunds while the app is closed. The rules for a new
 * day are the same as viewAt() in www/js/receipts.js.
 */
public class SpendWidgetProvider extends AppWidgetProvider {

    private static final String TAG = "SpendVice";
    private static final String PREFS = "spendvice_widget";
    private static final String DATA = "data";
    private static final String ACTION_NEW_DAY = "dk.baldissera.spendvice.WIDGET_NEW_DAY";
    private static final String HIDDEN = "••••";
    // From this size on, in dp, the large layout fits.
    private static final int LARGE_WIDTH = 250;
    private static final int LARGE_HEIGHT = 110;

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent == null ? null : intent.getAction();
        if (ACTION_NEW_DAY.equals(action) || Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            refresh(context);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refresh(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        refresh(context);
    }

    @Override
    public void onDisabled(Context context) {
        refresh(context);
    }

    // ---------- Data ----------

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** What the web app last sent, with the purchases added since, or null before the first time. */
    static synchronized JSONObject data(Context context) {
        String stored = prefs(context).getString(DATA, null);
        if (stored == null) return null;
        try {
            return new JSONObject(stored);
        } catch (JSONException broken) {
            return null;
        }
    }

    /** New data from the web app. */
    static void store(Context context, JSONObject data) {
        String next = data.toString();
        synchronized (SpendWidgetProvider.class) {
            // The app sends after every sync, mostly the same thing.
            if (next.equals(prefs(context).getString(DATA, null))) return;
            prefs(context).edit().putString(DATA, next).apply();
        }
        refresh(context);
    }

    /** Adds a purchase recorded by the listener, when its amount in the home currency is known. */
    static synchronized void bump(Context context, JSONObject item) {
        add(context, item, 1);
    }

    /**
     * Takes a refund recorded by the listener off the same sums, never below zero. Which purchase it
     * pays back is for the web app to work out, so until it runs the refund counts on its own date.
     */
    static synchronized void takeBack(Context context, JSONObject item) {
        add(context, item, -1);
    }

    private static void add(Context context, JSONObject item, int sign) {
        JSONObject data = data(context);
        if (data == null) return;
        String home = Inbox.home(context);
        if (!home.equals(data.optString("home"))) return;
        double value = 0;
        if (home.equals(item.optString("currency"))) value = item.optDouble("amount", 0);
        else if (home.equals(item.optString("homeCurrency"))) value = item.optDouble("home", 0);
        if (!(value > 0)) return;
        value *= sign;
        try {
            LocalDate today = LocalDate.now();
            roll(data, today);
            String date = Instant.ofEpochMilli(item.optLong("postedAt")).atZone(ZoneId.systemDefault())
                .toLocalDate().toString();
            if (date.equals(today.toString())) {
                data.put("today", sum(data, "today", value));
                data.remove("todayText");
                data.remove("leftText");
            }
            if (date.startsWith(data.optString("month"))) {
                data.put("monthTotal", sum(data, "monthTotal", value));
                data.remove("monthText");
            }
            JSONArray trips = data.optJSONArray("trips");
            for (int i = 0; trips != null && i < trips.length(); i++) {
                JSONObject trip = trips.optJSONObject(i);
                if (trip == null || !covers(trip, date)) continue;
                trip.put("total", sum(trip, "total", value));
                data.remove("leftText");
            }
            prefs(context).edit().putString(DATA, data.toString()).apply();
        } catch (JSONException error) {
            Log.w(TAG, "Could not update the widget's sums", error);
        }
    }

    /** The stored sum with the value added; a refund does not take it below zero. */
    private static double sum(JSONObject from, String key, double value) {
        double next = from.optDouble(key, 0) + value;
        return cents(value < 0 ? Math.max(0, next) : next);
    }

    /** A new day starts at zero, and so does a new month. */
    private static void roll(JSONObject data, LocalDate today) throws JSONException {
        String day = today.toString();
        if (!day.equals(data.optString("day"))) {
            data.put("day", day);
            data.put("today", 0);
            data.remove("todayText");
            data.remove("leftText");
        }
        String month = day.substring(0, 7);
        if (!month.equals(data.optString("month"))) {
            data.put("month", month);
            data.put("monthTotal", 0);
            data.remove("monthText");
        }
    }

    // Dates written yyyy-mm-dd compare as text.
    private static boolean covers(JSONObject trip, String date) {
        return date.compareTo(trip.optString("from")) >= 0 && date.compareTo(trip.optString("to")) <= 0;
    }

    private static double cents(double value) {
        return Math.round(value * 100) / 100.0;
    }

    /** Part of "delete all data". */
    static void clear(Context context) {
        synchronized (SpendWidgetProvider.class) {
            prefs(context).edit().clear().apply();
        }
        refresh(context);
    }

    // ---------- Drawing ----------

    private static int[] ids(Context context, AppWidgetManager manager, Class<?> provider) {
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, provider));
        return ids == null ? new int[0] : ids;
    }

    static int count(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return 0;
        return ids(context, manager, SpendWidgetProvider.class).length
            + ids(context, manager, SpendWidgetWideProvider.class).length;
    }

    /** Draws every widget again from what is stored. */
    static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        int[] small = ids(context, manager, SpendWidgetProvider.class);
        int[] wide = ids(context, manager, SpendWidgetWideProvider.class);
        scheduleNewDay(context, small.length + wide.length > 0);
        if (small.length + wide.length == 0) return;
        JSONObject data = data(context);
        if (data != null) {
            try {
                roll(data, LocalDate.now());
            } catch (JSONException error) {
                Log.w(TAG, "Could not start a new day", error);
            }
        }
        for (int id : small) manager.updateAppWidget(id, views(context, data, large(manager, id, false)));
        for (int id : wide) manager.updateAppWidget(id, views(context, data, large(manager, id, true)));
    }

    /** By the size the widget has now; "wide" decides when the launcher does not say. */
    private static boolean large(AppWidgetManager manager, int id, boolean wide) {
        Bundle options = manager.getAppWidgetOptions(id);
        if (options == null) return wide;
        // Held upright, a widget is as narrow as its minimum and as tall as its maximum.
        int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        if (width <= 0 || height <= 0) return wide;
        return width >= LARGE_WIDTH && height >= LARGE_HEIGHT;
    }

    /** One inexact alarm just after midnight, so that yesterday is not shown as today. */
    private static void scheduleNewDay(Context context, boolean wanted) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        Intent intent = new Intent(context, SpendWidgetProvider.class).setAction(ACTION_NEW_DAY);
        PendingIntent pending = PendingIntent.getBroadcast(context, 0, intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        if (!wanted) {
            alarms.cancel(pending);
            return;
        }
        long midnight = LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();
        // Does not wake the phone: it arrives when the screen is next used.
        alarms.set(AlarmManager.RTC, midnight + 1000, pending);
    }

    private static RemoteViews views(Context context, JSONObject data, boolean large) {
        RemoteViews views = new RemoteViews(context.getPackageName(),
            large ? R.layout.widget_large : R.layout.widget_small);
        PendingIntent open = PendingIntent.getActivity(context, 0,
            new Intent(context, MainActivity.class).setData(Uri.fromParts("spendvice", "widget", null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        views.setOnClickPendingIntent(android.R.id.background, open);

        // Nothing to show yet, or the widget is not part of what the user has.
        String message = null;
        if (data == null) message = context.getString(R.string.widget_open);
        else if (!data.optBoolean("pro")) message = context.getString(R.string.widget_pro);
        views.setViewVisibility(R.id.widget_content, message == null ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_message, message == null ? View.GONE : View.VISIBLE);
        if (message != null) {
            views.setTextViewText(R.id.widget_message, message);
            views.setContentDescription(android.R.id.background, "SpendVice. " + message);
            return views;
        }

        boolean hide = data.optBoolean("hide");
        Locale locale = ReceiptNotifier.locale(data);
        String currency = data.optString("home");
        JSONObject labels = data.optJSONObject("labels");
        String todayLabel = label(context, labels, "today", R.string.widget_today);
        String monthLabel = label(context, labels, "month", R.string.widget_month);
        String today = shown(data, "todayText", data.optDouble("today", 0), currency, locale, hide);
        String month = shown(data, "monthText", data.optDouble("monthTotal", 0), currency, locale, hide);

        JSONObject trip = activeTrip(data);
        String tripName = trip == null ? "" : trip.optString("name");
        String left = null;
        String leftLabel = null;
        double remaining = trip == null ? Double.NaN : leftToday(data, trip);
        if (!Double.isNaN(remaining)) {
            boolean over = remaining < 0;
            leftLabel = over
                ? label(context, labels, "over", R.string.widget_over)
                : label(context, labels, "left", R.string.widget_left);
            left = shown(data, "leftText", Math.abs(remaining), currency, locale, hide);
        }

        StringBuilder spoken = new StringBuilder("SpendVice. ");
        if (!tripName.isEmpty()) spoken.append(tripName).append(". ");
        String hidden = label(context, labels, "hidden", R.string.widget_hidden);
        spoken.append(todayLabel).append(' ').append(hide ? hidden : today).append(". ");
        spoken.append(monthLabel).append(' ').append(hide ? hidden : month).append('.');
        if (left != null) spoken.append(' ').append(leftLabel).append(' ').append(hide ? hidden : left).append('.');
        views.setContentDescription(android.R.id.background, spoken.toString());

        String leftLine = left == null ? null : leftLabel + " " + left;
        if (large) {
            views.setTextViewText(R.id.widget_title, tripName.isEmpty() ? "SpendVice" : tripName);
            views.setTextViewText(R.id.widget_label, todayLabel);
            views.setTextViewText(R.id.widget_amount, today);
            views.setTextViewText(R.id.widget_month_label, monthLabel);
            views.setTextViewText(R.id.widget_month_amount, month);
            views.setViewVisibility(R.id.widget_sub, leftLine == null ? View.GONE : View.VISIBLE);
            views.setTextViewText(R.id.widget_sub, leftLine == null ? "" : leftLine);
        } else {
            views.setTextViewText(R.id.widget_label, todayLabel);
            views.setTextViewText(R.id.widget_amount, today);
            // One line under the amount: on a trip what is left today, otherwise the month.
            views.setTextViewText(R.id.widget_sub, leftLine != null ? leftLine : monthLabel + " " + month);
        }
        return views;
    }

    private static JSONObject activeTrip(JSONObject data) {
        JSONArray trips = data.optJSONArray("trips");
        String day = data.optString("day");
        for (int i = 0; trips != null && i < trips.length(); i++) {
            JSONObject trip = trips.optJSONObject(i);
            if (trip != null && covers(trip, day)) return trip;
        }
        return null;
    }

    /** As in tripStats() in www/js/travel.js; NaN when the trip has no budget. */
    private static double leftToday(JSONObject data, JSONObject trip) {
        double spent = data.optDouble("today", 0);
        double daily = trip.optDouble("daily", 0);
        if (daily > 0) return cents(daily - spent);
        double budget = trip.optDouble("budget", 0);
        if (!(budget > 0)) return Double.NaN;
        try {
            long days = ChronoUnit.DAYS.between(LocalDate.parse(data.optString("day")),
                LocalDate.parse(trip.optString("to"))) + 1;
            double before = trip.optDouble("total", 0) - spent;
            return cents(cents(Math.max(0, budget - before) / Math.max(1, days)) - spent);
        } catch (DateTimeParseException broken) {
            return Double.NaN;
        }
    }

    /** The web app's own formatting while it still fits the number. */
    private static String shown(JSONObject data, String textKey, double value, String currency, Locale locale,
            boolean hide) {
        if (hide) return HIDDEN;
        String text = data.optString(textKey);
        return text.isEmpty() ? ReceiptNotifier.money(value, currency, locale) : text;
    }

    private static String label(Context context, JSONObject labels, String key, int fallback) {
        String value = labels == null ? "" : labels.optString(key);
        return value.isEmpty() ? context.getString(fallback) : value;
    }
}
