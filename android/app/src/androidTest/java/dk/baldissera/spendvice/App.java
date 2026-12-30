package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;

import android.app.Activity;
import android.content.Intent;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/**
 * SpendVice on screen. The web page is driven with scripts the host injects into the real WebView:
 * clicks run the app's own handlers, and the plugin calls go over the real Capacitor bridge.
 */
final class App {

    private static int slot;

    private App() {}

    /** The MainActivity in front, or null. */
    static MainActivity resumed() {
        AtomicReference<MainActivity> found = new AtomicReference<>();
        Device.instrumentation().runOnMainSync(() -> {
            for (Activity activity : ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED)) {
                if (activity instanceof MainActivity) found.set((MainActivity) activity);
            }
        });
        return found.get();
    }

    static Intent launcherIntent() {
        return new Intent(Device.app(), MainActivity.class)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    static void open() throws Exception {
        open(launcherIntent());
    }

    static void open(Intent intent) throws Exception {
        Device.app().startActivity(intent);
        waitForPage();
    }

    static void waitForPage() throws Exception {
        Device.waitFor("MainActivity in front", 60_000, () -> resumed() != null);
        Device.waitFor("the web app to have booted", 60_000, () -> is("document.body && document.body.dataset.route"));
    }

    /** Back button until the activity is gone; the process and the listener stay. */
    static void close() throws Exception {
        MainActivity activity = resumed();
        if (activity == null) return;
        Device.instrumentation().runOnMainSync(activity::finish);
        Device.waitFor("the activity to be destroyed", 20_000, activity::isDestroyed);
    }

    private static String raw(String script) throws Exception {
        MainActivity activity = resumed();
        if (activity == null) throw new AssertionError("SpendVice is not on screen");
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        Device.instrumentation().runOnMainSync(() -> activity.getBridge().getWebView()
            .evaluateJavascript(script, value -> {
                result.set(value);
                latch.countDown();
            }));
        if (!latch.await(20, TimeUnit.SECONDS)) throw new AssertionError("The page did not answer");
        return result.get();
    }

    static boolean is(String expression) throws Exception {
        return "true".equals(raw("!!(" + expression + ")"));
    }

    static String text(String expression) throws Exception {
        Object value = new JSONTokener(raw("String(" + expression + ")")).nextValue();
        return String.valueOf(value);
    }

    /** Waits for a promise of the page and gives back what it resolved to. */
    static Object await(String expression) throws Exception {
        String name = "window.__test" + slot++;
        raw(name + " = null; Promise.resolve().then(() => (" + expression + "))"
            + ".then(v => { " + name + " = JSON.stringify({ ok: v === undefined ? null : v }); })"
            + ".catch(e => { " + name + " = JSON.stringify({ err: String(e && e.message || e) }); }); true");
        AtomicReference<JSONObject> answer = new AtomicReference<>();
        Device.waitFor("the promise " + expression, 30_000, () -> {
            Object value = new JSONTokener(raw(name)).nextValue();
            if (!(value instanceof String)) return false;
            answer.set(new JSONObject((String) value));
            return true;
        });
        if (answer.get().has("err")) throw new AssertionError(expression + " failed: " + answer.get().get("err"));
        return answer.get().opt("ok");
    }

    static JSONObject plugin(String call) throws Exception {
        return (JSONObject) await("window.Capacitor.Plugins." + call);
    }

    /** The state document the web app has saved. Only call once the app has booted. */
    static JSONObject state() throws Exception {
        return (JSONObject) await("new Promise((resolve, reject) => { const r = indexedDB.open('spendvice');"
            + " r.onerror = () => reject(r.error); r.onsuccess = () => { const db = r.result;"
            + " const g = db.transaction('kv').objectStore('kv').get('state');"
            + " g.onsuccess = () => { resolve(g.result || {}); db.close(); }; }; })");
    }

    static JSONArray purchases() throws Exception {
        JSONArray found = state().optJSONArray("purchases");
        return found == null ? new JSONArray() : found;
    }

    static JSONObject waitForPurchases(int count) throws Exception {
        Device.waitFor(count + " purchase(s) in the app", 45_000, () -> purchases().length() == count);
        return count == 0 ? null : purchases().getJSONObject(count - 1);
    }

    static JSONObject purchaseAt(String merchant) throws Exception {
        JSONArray all = purchases();
        for (int i = 0; i < all.length(); i++) {
            if (merchant.equals(all.getJSONObject(i).optString("merchant"))) return all.getJSONObject(i);
        }
        throw new JSONException("No purchase at " + merchant + " in " + all);
    }

    /** The button that says exactly this, the last one if there are several. */
    static void clickButton(String text) throws Exception {
        String find = "[...document.querySelectorAll('button')].filter(b => b.textContent.trim() === "
            + quote(text) + ").pop()";
        Device.waitFor("a button '" + text + "'", 30_000, () -> is(find));
        assertEquals("true", raw(find + ".click(), true"));
    }

    static int count(String selector) throws Exception {
        return Integer.parseInt(text("document.querySelectorAll(" + quote(selector) + ").length"));
    }

    static boolean keyboardShown() {
        MainActivity activity = resumed();
        if (activity == null) return false;
        AtomicReference<Boolean> shown = new AtomicReference<>(false);
        Device.instrumentation().runOnMainSync(() -> {
            WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(activity.getWindow().getDecorView());
            shown.set(insets != null && insets.isVisible(WindowInsetsCompat.Type.ime()));
        });
        return shown.get();
    }

    /** A sheet may bring up the keyboard by itself, and the first Back would then only hide it. */
    static void hideKeyboard() throws Exception {
        // It may still be on its way up.
        SystemClock.sleep(1_500);
        if (!keyboardShown()) return;
        Device.shell("input keyevent KEYCODE_BACK");
        Device.waitFor("the keyboard to be hidden", 20_000, () -> !keyboardShown());
    }

    /** A finger on an element of the page, which unlike a scripted click brings up the keyboard. */
    static void tap(String selector) throws Exception {
        waitForElement(selector);
        raw("document.querySelector(" + quote(selector) + ").scrollIntoView({ block: 'center' }), true");
        SystemClock.sleep(500);
        String[] point = text("(() => { const r = document.querySelector(" + quote(selector)
            + ").getBoundingClientRect(); return Math.round((r.left + r.width / 2) * devicePixelRatio) + ',' "
            + "+ Math.round((r.top + r.height / 2) * devicePixelRatio); })()").split(",");
        MainActivity activity = resumed();
        int[] origin = new int[2];
        Device.instrumentation().runOnMainSync(() -> activity.getBridge().getWebView().getLocationOnScreen(origin));
        Device.shell("input tap " + (origin[0] + Integer.parseInt(point[0])) + " " + (origin[1] + Integer.parseInt(point[1])));
    }

    /** Types into the field that has the focus, as keys of the phone. No spaces. */
    static void type(String text) throws Exception {
        MainActivity activity = resumed();
        Device.instrumentation().runOnMainSync(() -> activity.getBridge().getWebView().requestFocus());
        Device.shell("input text " + text);
    }

    /** Keeps the page's thread busy, as a large render would. Returns before it starts. */
    static void keepBusy(int millis) throws Exception {
        raw("setTimeout(() => { const end = Date.now() + " + millis + "; while (Date.now() < end); }, 100), true");
    }

    private static String quote(String value) {
        return JSONObject.quote(value);
    }

    static void waitForElement(String selector) throws Exception {
        Device.waitFor("element " + selector, 30_000, () -> is("document.querySelector(" + quote(selector) + ")"));
    }

    static void click(String selector) throws Exception {
        waitForElement(selector);
        assertEquals("true", raw("document.querySelector(" + quote(selector) + ").click(), true"));
    }

    /** Puts a value in a field and fires the event the app listens for. */
    static void fill(String selector, String value, String event) throws Exception {
        waitForElement(selector);
        raw("(() => { const n = document.querySelector(" + quote(selector) + "); n.value = " + quote(value)
            + "; n.dispatchEvent(new Event(" + quote(event) + ", { bubbles: true })); return true; })()");
    }

    static void go(String route) throws Exception {
        raw("location.hash = " + quote(route) + "; true");
        String name = route.split("/")[0];
        Device.waitFor("route " + name, 20_000, () -> name.equals(text("document.body.dataset.route")));
    }

    static void waitForRoute(String route) throws Exception {
        Device.waitFor("route " + route, 30_000, () -> route.equals(text("document.body.dataset.route")));
    }

    static void waitForText(String selector, String part) throws Exception {
        Device.waitFor("'" + part + "' in " + selector, 30_000,
            () -> text("(document.querySelector(" + quote(selector) + ") || {}).textContent").contains(part));
    }

    static void waitForListener() throws Exception {
        Device.waitFor("the notification listener to be connected", 60_000,
            () -> plugin("Spend.scan()").getBoolean("connected"));
    }

    private static void step(int number) throws Exception {
        waitForText(".onboarding .eyebrow", String.valueOf(number));
    }

    static final String PRIMARY = ".onboarding > .btn.primary";
    static final String BANK_BOX = "input[type=checkbox][value='" + Device.BANK + "']";

    /** The three steps of the first run, with DKK as home currency and the made-up bank picked. */
    static void finishSetup() throws Exception {
        waitForRoute("setup");
        step(1);
        chooseHome("DKK");
        click(PRIMARY);
        step(2);
        waitForElement(".disclosure");
        click(PRIMARY);
        step(3);
        waitForElement(BANK_BOX);
        if (!is("document.querySelector(\"" + BANK_BOX + "\").checked")) click(BANK_BOX);
        click(PRIMARY);
        waitForRoute("home");
    }

    static void chooseHome(String currency) throws Exception {
        fill("select[name=home]", currency, "change");
        Device.waitFor("home currency " + currency, 30_000,
            () -> currency.equals(state().getJSONObject("settings").getString("home")));
        waitForElement(PRIMARY);
    }

    /** Set up with notification access, on the home page, with the listener connected. */
    static void setUp() throws Exception {
        Device.prepare();
        Device.allowListener();
        open();
        finishSetup();
        waitForListener();
    }

    /** What a failed test leaves in the log, to be read without the emulator. */
    static void describe() {
        try {
            if (resumed() == null) {
                Log.e("SVTEST", "SpendVice is not on screen");
                return;
            }
            log("webview", text("navigator.userAgent"));
            log("route", text("document.body.dataset.route"));
            log("page", text("document.body.innerText"));
            // Opening the database before the app has made its store would break it.
            if (is("document.body.dataset.route")) log("state", state().toString());
            log("raw log", String.valueOf(plugin("Spend.rawLog()")));
            log("watched", String.valueOf(plugin("Spend.getWatched()")));
            log("status", String.valueOf(plugin("Spend.status()")));
        } catch (Throwable error) {
            Log.e("SVTEST", "Could not describe the app: " + error);
        }
    }

    private static void log(String name, String value) {
        Log.e("SVTEST", name + ": " + (value.length() > 1500 ? value.substring(0, 1500) : value).replace('\n', '|'));
    }
}
