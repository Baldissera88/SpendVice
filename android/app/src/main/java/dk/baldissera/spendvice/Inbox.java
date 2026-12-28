package dk.baldissera.spendvice;

import android.content.Context;
import android.content.SharedPreferences;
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
 * Everything the listener and the plugin share: the purchases waiting for the web app,
 * a short log of seen notifications, the watched apps and the budget.
 * All access goes through synchronized static methods.
 */
final class Inbox {

    private static final String INBOX = "inbox.jsonl";
    private static final String RAW = "raw.jsonl";
    private static final String PREFS = "spendvice";
    private static final String WATCHED = "watched";
    private static final String BUDGET = "budget";
    private static final String RECENT = "recent";
    private static final String FLAG = "flag:";
    private static final int RAW_LIMIT = 100;
    private static final int RECENT_LIMIT = 80;
    private static final long DUPLICATE_MS = 60_000;

    private Inbox() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ---------- Watched apps ----------

    static synchronized Set<String> watched(Context context) {
        // The set returned by getStringSet must not be changed, so hand out a copy.
        return new HashSet<>(prefs(context).getStringSet(WATCHED, new HashSet<>()));
    }

    static synchronized void setWatched(Context context, Set<String> packages) {
        prefs(context).edit().putStringSet(WATCHED, new HashSet<>(packages)).apply();
    }

    // ---------- Raw log and inbox ----------

    /**
     * Adds a notification to the raw log. Returns false, and stores nothing, when it repeats one
     * already logged: apps often post the same notification again when they update it.
     */
    static synchronized boolean logRaw(Context context, JSONObject entry) throws IOException, JSONException {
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
            if (recent || reposted) return false;
        }
        entry.put("seenAt", now);
        log.add(entry);
        write(context, RAW, log.subList(Math.max(0, log.size() - RAW_LIMIT), log.size()));
        return true;
    }

    /** All waiting purchases. The inbox is empty afterwards. */
    static synchronized JSONArray drain(Context context) throws IOException {
        List<JSONObject> items = read(context, INBOX);
        File file = new File(context.getFilesDir(), INBOX);
        if (file.exists() && !file.delete()) throw new IOException("Could not empty the inbox");
        return new JSONArray(items);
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
        // Purchases the web app has not collected yet are not part of its sums.
        for (JSONObject item : read(context, INBOX)) {
            if (item.optBoolean("twin")) continue;
            addSpend(budget, item.optDouble("amount"), item.optString("currency"), item.optLong("postedAt"));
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

    /** NaN when there is no rate for the currency. */
    private static double kroner(JSONObject budget, double amount, String currency) {
        if ("DKK".equals(currency)) return amount;
        JSONObject rates = budget.optJSONObject("rates");
        double rate = rates == null ? 0 : rates.optDouble(currency, 0);
        return rate > 0 ? amount / rate * (1 + budget.optDouble("feePct", 0) / 100) : Double.NaN;
    }

    /**
     * Remembers the payments of the last minutes. Returns TWIN when another app has already
     * reported this one, for example the bank after Google Wallet, and REPEAT when the same
     * app has.
     */
    private static final int NEW = 0;
    private static final int TWIN = 1;
    private static final int REPEAT = 2;

    private static int seenBefore(Context context, JSONObject budget, JSONObject item)
            throws JSONException {
        String pkg = item.optString("pkg");
        String currency = item.optString("currency");
        double amount = item.optDouble("amount");
        double charged = item.optDouble("dkk", 0);
        double dkk = charged > 0 ? charged : kroner(budget, amount, currency);
        long at = item.optLong("postedAt");
        String merchant = item.optString("merchant");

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
                    seen.optDouble("dkk", Double.NaN), seen.optLong("at"), pkg, currency, amount, dkk, at)) {
                pkgs.put(pkg);
                twin = true;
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
            if (!Double.isNaN(dkk)) seen.put("dkk", dkk);
            seen.put("at", at);
            keep.put(seen);
        }
        prefs(context).edit().putString(RECENT, keep.toString()).apply();
        return twin ? TWIN : NEW;
    }

    /** Adds a purchase to every period it falls in and returns those periods. */
    private static List<JSONObject> addSpend(JSONObject budget, double amount, String currency, long at)
            throws JSONException {
        List<JSONObject> hit = new ArrayList<>();
        double dkk = kroner(budget, amount, currency);
        if (Double.isNaN(dkk)) return hit;
        JSONArray periods = budget.optJSONArray("periods");
        for (int i = 0; periods != null && i < periods.length(); i++) {
            JSONObject period = periods.getJSONObject(i);
            if (at < period.optLong("from") || at > period.optLong("to")) continue;
            period.put("spent", period.optDouble("spent", 0) + dkk);
            hit.add(period);
        }
        return hit;
    }

    /**
     * Puts a new purchase in the inbox, counts it against the budget and returns the warnings
     * to show. Each period warns once at 80 % and once at 100 %. Returns null, and stores
     * nothing, when the same app has already reported this payment.
     */
    static synchronized List<String> addPurchase(Context context, JSONObject item, boolean canAlert)
            throws IOException, JSONException {
        JSONObject budget = budget(context);
        int before = seenBefore(context, budget, item);
        if (before == REPEAT) return null;
        boolean twin = before == TWIN;
        // The web app still gets both notifications and joins them.
        item.put("twin", twin);
        List<JSONObject> items = read(context, INBOX);
        items.add(item);
        write(context, INBOX, items);

        List<String> alerts = new ArrayList<>();
        if (twin) return alerts;
        double charged = item.optDouble("dkk", 0);
        List<JSONObject> periods = charged > 0
            ? addSpend(budget, charged, "DKK", item.optLong("postedAt"))
            : addSpend(budget, item.optDouble("amount"), item.optString("currency"), item.optLong("postedAt"));
        if (periods.isEmpty()) return alerts;
        SharedPreferences prefs = prefs(context);
        SharedPreferences.Editor editor = prefs.edit();
        for (Iterator<JSONObject> it = periods.iterator(); it.hasNext() && canAlert; ) {
            JSONObject period = it.next();
            double limit = period.optDouble("limit", 0);
            if (!(limit > 0)) continue;
            double pct = period.optDouble("spent") / limit * 100;
            String key = FLAG + period.optString("key");
            String label = period.optString("label");
            if (pct >= 100) {
                if (!prefs.getBoolean(key + ":100", false)) alerts.add("Budgettet for " + label + " er overskredet");
                editor.putBoolean(key + ":100", true).putBoolean(key + ":80", true);
            } else if (pct >= 80 && !prefs.getBoolean(key + ":80", false)) {
                alerts.add("Budget: " + (int) Math.floor(pct) + " % brugt i " + label);
                editor.putBoolean(key + ":80", true);
            }
        }
        editor.putString(BUDGET, budget.toString()).apply();
        return alerts;
    }
}
