package dk.baldissera.spendvice;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Keeps the taught formats for the listener. RulesPlugin writes them, UserRules matches them. */
final class RuleStore {

    private static final String TAG = "SpendVice";
    private static final String PREFS = "spendvice_rules";
    private static final String RULES = "rules";

    private RuleStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static List<UserRules.Rule> load(Context context) {
        try {
            return read(new JSONArray(prefs(context).getString(RULES, "[]")));
        } catch (JSONException broken) {
            Log.w(TAG, "Could not read the taught formats");
            return new ArrayList<>();
        }
    }

    private static List<UserRules.Rule> read(JSONArray array) {
        List<UserRules.Rule> rules = new ArrayList<>();
        for (int i = 0; i < array.length() && rules.size() < UserRules.MAX_RULES; i++) {
            JSONObject o = array.optJSONObject(i);
            if (o == null) continue;
            UserRules.Rule rule = new UserRules.Rule(o.optString("id"), o.optString("pkg"), o.optString("kind"),
                o.optString("title"), o.optString("text"), o.optString("currency"),
                // Anything not marked as taught here is held to the stricter rule.
                o.optBoolean("own", false));
            if (UserRules.valid(rule)) rules.add(rule);
        }
        return rules;
    }

    /** Replaces the stored formats. Only usable ones are kept; returns how many. */
    static int save(Context context, JSONArray array) throws JSONException {
        JSONArray kept = new JSONArray();
        for (UserRules.Rule rule : read(array)) {
            JSONObject o = new JSONObject();
            o.put("id", rule.id);
            o.put("pkg", rule.pkg);
            o.put("kind", rule.kind);
            o.put("title", rule.title);
            o.put("text", rule.text);
            o.put("currency", rule.currency);
            o.put("own", rule.own);
            kept.put(o);
        }
        prefs(context).edit().putString(RULES, kept.toString()).apply();
        return kept.length();
    }

    /** What the listener calls before it asks the parser. */
    static UserRules.Match parse(Context context, String pkg, String title, String text, String home) {
        return UserRules.match(load(context), pkg, title, text, home);
    }

    /** Part of "delete all data". */
    static void clear(Context context) {
        prefs(context).edit().clear().commit();
    }
}
