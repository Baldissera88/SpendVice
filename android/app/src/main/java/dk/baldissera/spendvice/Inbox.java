package dk.baldissera.spendvice;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import androidx.core.app.NotificationManagerCompat;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Everything the listener and the plugin share: the purchases and refunds waiting for the web app,
 * a short log of seen notifications, the watched apps and the budget.
 * All access goes through synchronized static methods.
 */
final class Inbox {

    private static final String TAG = "SpendVice";
    private static final String INBOX = "inbox.jsonl";
    private static final String RAW = "raw.jsonl";
    // Keys of the notifications that became purchases. Unlike the log, only clearAll empties it.
    private static final String RECORDED = "recorded.jsonl";
    private static final String PREFS = "spendvice";
    private static final String WATCHED = "watched";
    private static final String BUDGET = "budget";
    private static final String HOME = "home";
    // What every amount was in before the home currency could be chosen.
    private static final String FIRST_HOME = "DKK";
    private static final String RECENT = "recent";
    private static final String FLAG = "flag:";
    private static final int RAW_LIMIT = 100;
    private static final int RECENT_LIMIT = 80;
    private static final int RECORDED_LIMIT = 500;
    private static final long DUPLICATE_MS = 60_000;
    // A delivered item that was never acknowledged is dropped after this long.
    private static final long DELIVERED_KEEP_MS = 30L * 24 * 60 * 60 * 1000;
    private static final String DELIVERED = "deliveredAt";

    private static final WatchedSet PICKED = new WatchedSet();

    private Inbox() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ---------- Watched apps ----------

    static synchronized Set<String> watched(Context context) {
        // The set returned by getStringSet must not be changed, so hand out a copy.
        return new HashSet<>(prefs(context).getStringSet(WATCHED, new HashSet<>()));
    }

    /** Whether the app is picked. From memory, without the lock of this class: see WatchedSet. */
    static boolean watches(Context context, String pkg) {
        return PICKED.contains(pkg, () -> prefs(context).getStringSet(WATCHED, new HashSet<>()));
    }

    static synchronized void setWatched(Context context, Set<String> packages) {
        prefs(context).edit().putStringSet(WATCHED, new HashSet<>(packages)).apply();
        PICKED.forget();
    }

    // ---------- Delete everything ----------

    /**
     * Removes all that this class has stored (watched apps, home currency, budget, warning flags,
     * recent payments, inbox, log and recorded keys), the exported files in the cache and posted warnings.
     * The preferences go first: with no watched apps the listener records nothing more.
     */
    static synchronized void clearAll(Context context) throws IOException {
        boolean cleared = prefs(context).edit().clear().commit();
        // Also after a failure: what is in memory now is what counts.
        PICKED.forget();
        if (!cleared) throw new IOException("Could not clear the settings");
        for (String name : new String[] {INBOX, RAW, RECORDED, INBOX + ".tmp", RAW + ".tmp", RECORDED + ".tmp"}) {
            delete(new File(context.getFilesDir(), name));
        }
        // Exports are written to the top of the cache; the folders there belong to the WebView.
        File[] cached = context.getCacheDir().listFiles();
        if (cached != null) {
            for (File file : cached) {
                if (file.isFile()) delete(file);
            }
        }
        NotificationManagerCompat.from(context).cancelAll();
    }

    private static void delete(File file) throws IOException {
        if (file.exists() && !file.delete()) throw new IOException("Could not delete " + file.getName());
    }

    // ---------- Home currency ----------

    static synchronized String home(Context context) {
        return prefs(context).getString(HOME, FIRST_HOME);
    }

    /** Values remembered in the old currency cannot be compared with new ones, so they are dropped. */
    static synchronized void setHome(Context context, String currency) {
        if (currency.equals(home(context))) return;
        prefs(context).edit().putString(HOME, currency).remove(RECENT).apply();
    }

    // ---------- Raw log and inbox ----------

    /**
     * Takes in one notification: stores the purchase in it, if there is one, and notes it in the
     * log. All in one step, because the listener and a scan can meet. It only counts as seen once
     * the purchase is stored, so that one that could not be saved is tried again.
     *
     * @param item the purchase, or null when the text holds none
     * @param key  SamePayment.key of the notification
     * @return the budget warnings to show for a newly recorded purchase, or null when none was recorded
     */
    static synchronized List<String> record(Context context, JSONObject entry, JSONObject item, String key,
            boolean canAlert) throws IOException, JSONException {
        // Checked under the lock: the app may have been unticked or all data deleted meanwhile.
        if (!watched(context).contains(entry.optString("pkg"))) return null;
        List<JSONObject> log = read(context, RAW);
        long now = System.currentTimeMillis();
        for (JSONObject old : log) {
            boolean same = Objects.equals(old.optString("pkg"), entry.optString("pkg"))
                && Objects.equals(old.optString("title"), entry.optString("title"))
                && Objects.equals(old.optString("text"), entry.optString("text"));
            if (!same) continue;
            boolean recent = Math.abs(now - old.optLong("seenAt")) < DUPLICATE_MS;
            // A notification posted again later, for example after a restart, keeps its own "when".
            boolean reposted = entry.optLong("when") > 0 && entry.optLong("when") == old.optLong("when");
            if (recent || reposted) return null;
        }
        List<String> alerts = item == null || recorded(context, key) ? null : addPurchase(context, item, key, canAlert);
        entry.put("seenAt", now);
        log.add(entry);
        try {
            write(context, RAW, log.subList(Math.max(0, log.size() - RAW_LIMIT), log.size()));
        } catch (IOException error) {
            // The purchase is stored; its warnings must still be shown.
            Log.w(TAG, "Could not write the log: " + error.getClass().getSimpleName());
        }
        return alerts;
    }

    private static boolean recorded(Context context, String key) throws IOException {
        for (JSONObject line : read(context, RECORDED)) {
            if (key.equals(line.optString("key"))) return true;
        }
        return false;
    }

    private static void remember(Context context, String key) throws IOException, JSONException {
        List<JSONObject> keys = read(context, RECORDED);
        keys.add(new JSONObject().put("key", key));
        write(context, RECORDED, keys.subList(Math.max(0, keys.size() - RECORDED_LIMIT), keys.size()));
    }

    /**
     * All waiting purchases. They stay until the web app has saved them and calls ack; one that
     * was delivered and not acknowledged for 30 days is dropped.
     */
    static synchronized JSONArray drain(Context context) throws IOException, JSONException {
        long now = System.currentTimeMillis();
        List<JSONObject> keep = new ArrayList<>();
        boolean changed = false;
        for (JSONObject item : read(context, INBOX)) {
            if (!item.has(DELIVERED)) {
                item.put(DELIVERED, now);
                changed = true;
            } else if (now - item.optLong(DELIVERED) > DELIVERED_KEEP_MS) {
                changed = true;
                continue;
            }
            keep.add(item);
        }
        if (changed) write(context, INBOX, keep);
        return new JSONArray(keep);
    }

    /** Removes the purchases the web app has saved. */
    static synchronized void ack(Context context, Set<String> ids) throws IOException {
        List<JSONObject> keep = new ArrayList<>();
        for (JSONObject item : read(context, INBOX)) {
            if (!ids.contains(item.optString("id"))) keep.add(item);
        }
        write(context, INBOX, keep);
    }

    /** Newest first. */
    static synchronized JSONArray raw(Context context) throws IOException {
        List<JSONObject> log = read(context, RAW);
        JSONArray out = new JSONArray();
        for (int i = log.size() - 1; i >= 0; i--) out.put(log.get(i));
        return out;
    }

    static synchronized void clearRaw(Context context) throws IOException {
        write(context, RAW, new ArrayList<>());
    }

    private static List<JSONObject> read(Context context, String name) throws IOException {
        List<JSONObject> out = new ArrayList<>();
        File file = new File(context.getFilesDir(), name);
        if (!file.exists()) return out;
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                try {
                    out.add(new JSONObject(line));
                } catch (JSONException broken) {
                    // Skip a damaged line and keep the rest.
                }
            }
        }
        return out;
    }

    /** Writes a new file and renames it over the old one, so a crash never leaves half a file. */
    private static void write(Context context, String name, List<JSONObject> lines) throws IOException {
        File target = new File(context.getFilesDir(), name);
        File temp = new File(context.getFilesDir(), name + ".tmp");
        try (FileOutputStream stream = new FileOutputStream(temp);
             Writer writer = new OutputStreamWriter(stream, StandardCharsets.UTF_8)) {
            for (JSONObject line : lines) {
                writer.write(line.toString());
                writer.write('\n');
            }
            writer.flush();
            stream.getFD().sync();
        }
        if (!temp.renameTo(target)) throw new IOException("Could not save " + name);
    }

    // ---------- Budget ----------

    /** Stores the budget from the web app. A period whose limit changed can warn again. */
    static synchronized void setBudget(Context context, JSONObject budget) throws JSONException, IOException {
        SharedPreferences prefs = prefs(context);
        SharedPreferences.Editor editor = prefs.edit();
        JSONObject old = budget(context);
        JSONArray periods = budget.optJSONArray("periods");
        for (int i = 0; periods != null && i < periods.length(); i++) {
            JSONObject period = periods.getJSONObject(i);
            JSONObject before = find(old, period.optString("key"));
            if (before != null && before.optDouble("limit") != period.optDouble("limit")) {
                editor.remove(FLAG + period.optString("key") + ":80");
                editor.remove(FLAG + period.optString("key") + ":100");
            }
        }
        // Purchases the web app has not collected yet are not part of its sums. It collects
        // before it sends a budget, so those already delivered are counted by it.
        for (JSONObject item : read(context, INBOX)) {
            if (item.optBoolean("twin") || item.has(DELIVERED) || isNotSpending(item)) continue;
            addSpend(budget, valueInHome(budget, item), item.optLong("postedAt"));
        }
        editor.putString(BUDGET, budget.toString()).apply();
    }

    private static JSONObject budget(Context context) {
        try {
            return new JSONObject(prefs(context).getString(BUDGET, "{}"));
        } catch (JSONException broken) {
            return new JSONObject();
        }
    }

    private static JSONObject find(JSONObject budget, String key) {
        JSONArray periods = budget.optJSONArray("periods");
        for (int i = 0; periods != null && i < periods.length(); i++) {
            JSONObject period = periods.optJSONObject(i);
            if (period != null && key.equals(period.optString("key"))) return period;
        }
        return null;
    }

    /** The estimate in the budget's home currency; NaN when there is no rate. */
    private static double inHome(JSONObject budget, double amount, String currency) {
        if (budget.optString("home", FIRST_HOME).equals(currency)) return amount;
        JSONObject rates = budget.optJSONObject("rates");
        double rate = rates == null ? 0 : rates.optDouble(currency, 0);
        return rate > 0 ? amount / rate * (1 + budget.optDouble("feePct", 0) / 100) : Double.NaN;
    }

    /** What the notification said was charged in the home currency for a foreign purchase, or 0. */
    private static double charged(JSONObject budget, JSONObject item) {
        String home = budget.optString("home", FIRST_HOME);
        // Items queued by version 1 have "dkk" and no "homeCurrency".
        double charged = item.optDouble("home", item.optDouble("dkk", 0));
        boolean counts = !home.equals(item.optString("currency")) && charged > 0
            && home.equals(item.optString("homeCurrency", FIRST_HOME));
        return counts ? charged : 0;
    }

    /** What a purchase cost in the home currency: the charged amount when the text said it, else the estimate. */
    private static double valueInHome(JSONObject budget, JSONObject item) {
        double charged = charged(budget, item);
        return charged > 0 ? charged : inHome(budget, item.optDouble("amount"), item.optString("currency"));
    }

    /**
     * Remembers the payments of the last minutes. Returns TWIN when another app has already
     * reported this one, for example the bank after Google Wallet, and REPEAT when the same
     * app has. The list to store once the purchase is saved is left in "recent[0]".
     */
    private static final int NEW = 0;
    private static final int TWIN = 1;
    private static final int REPEAT = 2;

    private static int seenBefore(Context context, JSONObject budget, JSONObject item, String[] recent)
            throws JSONException {
        String pkg = item.optString("pkg");
        String currency = item.optString("currency");
        double amount = item.optDouble("amount");
        double value = valueInHome(budget, item);
        long at = item.optLong("postedAt");
        String merchant = item.optString("merchant");
        boolean stated = charged(budget, item) > 0;
        boolean wallet = SamePayment.isWalletApp(item.optString("appLabel"), pkg);
        String home = budget.optString("home", FIRST_HOME);

        JSONArray old;
        try {
            old = new JSONArray(prefs(context).getString(RECENT, "[]"));
        } catch (JSONException broken) {
            old = new JSONArray();
        }
        JSONArray keep = new JSONArray();
        boolean twin = false;
        for (int i = 0; i < old.length(); i++) {
            JSONObject seen = old.getJSONObject(i);
            // Old notifications are read in any order, so the list is cut by length and not by time.
            if (old.length() - i > RECENT_LIMIT) continue;
            JSONArray pkgs = seen.getJSONArray("pkgs");
            Set<String> from = new HashSet<>();
            for (int k = 0; k < pkgs.length(); k++) from.add(pkgs.getString(k));
            if (SamePayment.repeats(from, seen.optString("currency"), seen.optDouble("amount"),
                    seen.optString("merchant"), seen.optLong("at"), pkg, currency, amount, merchant, at)) {
                return REPEAT;
            }
            if (!twin && SamePayment.matches(from, seen.optString("currency"), seen.optDouble("amount"),
                    seen.optDouble("home", seen.optDouble("dkk", Double.NaN)), seen.optBoolean("stated"), seen.optLong("at"),
                    pkg, currency, amount, value, stated, at, wallet || seen.optBoolean("wallet"))) {
                pkgs.put(pkg);
                twin = true;
                // From now on this payment has a charged amount, as the bank gave it.
                String seenCurrency = seen.optString("currency");
                if (stated && seenCurrency.equals(currency)) {
                    seen.put("home", value).put("stated", true);
                } else if (home.equals(currency) && !home.equals(seenCurrency)) {
                    seen.put("home", amount).put("stated", true);
                }
            }
            keep.put(seen);
        }
        if (!twin) {
            JSONObject seen = new JSONObject();
            seen.put("pkgs", new JSONArray().put(pkg));
            seen.put("currency", currency);
            seen.put("amount", amount);
            seen.put("merchant", merchant);
            // JSON cannot hold NaN.
            if (!Double.isNaN(value)) seen.put("home", value);
            seen.put("stated", stated);
            seen.put("wallet", wallet);
            seen.put("at", at);
            keep.put(seen);
        }
        recent[0] = keep.toString();
        return twin ? TWIN : NEW;
    }

    /** Adds a home-currency value to every period it falls in and returns those periods. */
    private static List<JSONObject> addSpend(JSONObject budget, double value, long at) throws JSONException {
        List<JSONObject> hit = new ArrayList<>();
        if (Double.isNaN(value)) return hit;
        JSONArray periods = budget.optJSONArray("periods");
        for (int i = 0; periods != null && i < periods.length(); i++) {
            JSONObject period = periods.getJSONObject(i);
            if (at < period.optLong("from") || at > period.optLong("to")) continue;
            period.put("spent", period.optDouble("spent", 0) + value);
            hit.add(period);
        }
        return hit;
    }

    /** The translated name of the budget warning channel, or null before the web app has sent one. */
    static synchronized String channelName(Context context) {
        String name = budget(context).optString("channel");
        return name.isEmpty() ? null : name;
    }

    /** The web app's translated text with the percentage filled in. */
    private static String warning(JSONObject period, String key, double pct) {
        String text = period.optString(key);
        // A budget stored by version 1 has no texts until the app has been opened once.
        if (text.isEmpty()) text = period.optString("label") + ": {pct} %";
        return text.replace("{pct}", String.valueOf((int) Math.floor(pct)));
    }

    /** A refund or a cash withdrawal: passed on to the web app, never counted as a purchase. */
    private static boolean isNotSpending(JSONObject item) {
        String kind = item.optString("kind");
        return "refund".equals(kind) || "cash".equals(kind);
    }

    // Added at the end: the inbox grows for as long as the app is not opened, and nothing may be
    // trimmed from it.
    private static void queue(Context context, JSONObject item) throws IOException {
        LineFile.append(new File(context.getFilesDir(), INBOX), item.toString());
    }

    /**
     * Puts a new purchase in the inbox, counts it against the budget and returns the warnings
     * to show. Each period warns once at 80 % and once at 100 %. Returns null, and stores
     * nothing, when the same app has already reported this payment.
     */
    private static List<String> addPurchase(Context context, JSONObject item, String notificationKey, boolean canAlert)
            throws IOException, JSONException {
        // Money back and cash are only passed on: no pairing with other apps and nothing added to the budget.
        if (isNotSpending(item)) {
            queue(context, item);
            try {
                remember(context, notificationKey);
            } catch (IOException error) {
                Log.w(TAG, "Could not note the notification: " + error.getClass().getSimpleName());
            }
            return new ArrayList<>();
        }
        JSONObject budget = budget(context);
        String[] recent = new String[1];
        int before = seenBefore(context, budget, item, recent);
        if (before == REPEAT) {
            remember(context, notificationKey);
            return null;
        }
        boolean twin = before == TWIN;
        // The web app still gets both notifications and joins them.
        item.put("twin", twin);
        queue(context, item);
        // Only now that the purchase is stored does it count as seen.
        prefs(context).edit().putString(RECENT, recent[0]).apply();
        try {
            remember(context, notificationKey);
        } catch (IOException error) {
            Log.w(TAG, "Could not note the notification: " + error.getClass().getSimpleName());
        }

        List<String> alerts = new ArrayList<>();
        if (twin) return alerts;
        List<JSONObject> periods = addSpend(budget, valueInHome(budget, item), item.optLong("postedAt"));
        if (periods.isEmpty()) return alerts;
        SharedPreferences prefs = prefs(context);
        SharedPreferences.Editor editor = prefs.edit();
        for (Iterator<JSONObject> it = periods.iterator(); it.hasNext() && canAlert; ) {
            JSONObject period = it.next();
            double limit = period.optDouble("limit", 0);
            if (!(limit > 0)) continue;
            double pct = period.optDouble("spent") / limit * 100;
            String key = FLAG + period.optString("key");
            if (pct >= 100) {
                if (!prefs.getBoolean(key + ":100", false)) alerts.add(warning(period, "warn100", pct));
                editor.putBoolean(key + ":100", true).putBoolean(key + ":80", true);
            } else if (pct >= 80 && !prefs.getBoolean(key + ":80", false)) {
                alerts.add(warning(period, "warn80", pct));
                editor.putBoolean(key + ":80", true);
            }
        }
        editor.putString(BUDGET, budget.toString()).apply();
        return alerts;
    }
}
