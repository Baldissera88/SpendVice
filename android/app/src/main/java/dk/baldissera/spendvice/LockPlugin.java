package dk.baldissera.spendvice;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.SystemClock;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import java.util.concurrent.Executor;

/**
 * The app lock (the phone's own screen lock) and screen privacy.
 *
 * The lock is enforced here: while locked the web view is invisible under an opaque view, from
 * before the first frame. The settings live in this class's own preferences, so that they apply
 * before the web app has loaded and a restored backup cannot change them.
 */
@CapacitorPlugin(name = "SpendLock", requestCodes = { LockPlugin.REQUEST_CREDENTIAL })
public class LockPlugin extends Plugin {

    static final int REQUEST_CREDENTIAL = 0x4C0C;

    private static final String PREFS = "spendvice_lock";
    private static final String ENABLED = "enabled";
    private static final String TIMEOUT = "timeout";
    private static final String SECURE_SCREEN = "secureScreen";
    private static final String TURNED_OFF = "turnedOff";
    private static final String TEXT_TITLE = "title";
    private static final String TEXT_PROMPT = "prompt";
    private static final String TEXT_BUTTON = "button";
    private static final String TEXT_OTHER = "other";
    private static final int DEFAULT_TIMEOUT = 60;
    private static final String TAG = "SpendViceLock";
    /** A cancel this soon after asking is the system's: nobody has seen the question yet. */
    private static final long INSTANT_MS = 500;
    private static final long RETRY_MS = 500;
    /** How long to wait for window focus before asking without it. */
    private static final long FOCUS_WAIT_MS = 1500;

    // BiometricPrompt error codes that mean "not now"; any other error falls back to the screen lock.
    private static final int ERROR_TIMEOUT = 3;
    private static final int ERROR_CANCELED = 5;
    private static final int ERROR_USER_CANCELED = 10;

    // For the life of the process, not of the activity: a new process starts locked.
    private static boolean unlocked;
    private static long stoppedAt = -1;
    private static WeakReference<LockPlugin> live = new WeakReference<>(null);

    private View cover;
    private CancellationSignal signal;
    private boolean authenticating;
    /** The prompt has been shown by itself once since the app came to the front. */
    private boolean prompted;
    private boolean resumed;
    private int attempt;
    private long askedAt;
    /** An instant cancel has been answered by asking again, once until the app is next left. */
    private boolean retried;
    private final Runnable askAnyway = () -> askByItself(false);
    /** A call that needs the phone to confirm, and what it changes then (null: not asked for). */
    private PluginCall pending;
    private Boolean pendingEnabled;
    private Integer pendingTimeout;
    private Boolean pendingSecure;

    /** Runs while the bridge is created, before the web view has loaded anything. */
    @Override
    public void load() {
        live = new WeakReference<>(this);
        checkScreenLock();
        expire();
        applyWindow();
        if (locked()) cover();
        // The window gets its focus after onResume: the question is asked then.
        Activity activity = getActivity();
        if (activity != null) {
            activity.getWindow().getDecorView().getViewTreeObserver().addOnWindowFocusChangeListener(focused -> {
                note(focused ? "focus" : "blur");
                if (focused) askByItself(true);
            });
        }
        note("load");
    }

    @Override
    protected void handleOnStart() {
        checkScreenLock();
        expire();
        stoppedAt = -1;
        refresh();
        note("start");
    }

    @Override
    protected void handleOnResume() {
        resumed = true;
        checkScreenLock();
        applyWindow();
        refresh();
        note("resume");
        askByItself(true);
        // Should something else keep the focus, ask all the same.
        later(FOCUS_WAIT_MS);
    }

    @Override
    protected void handleOnPause() {
        resumed = false;
        note("pause");
        // The picture Android keeps for the list of recent apps is taken around now.
        Activity activity = getActivity();
        if (activity != null && enabled()) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    @Override
    protected void handleOnStop() {
        if (unlocked) stoppedAt = SystemClock.elapsedRealtime();
        // A prompt that is a screen of its own also stops the app; it must not be asked for twice.
        if (!authenticating) prompted = false;
        retried = false;
        if (enabled() && unlocked && timeout() == 0) {
            unlocked = false;
            refresh();
        }
        note("stop");
    }

    /** A new tap on the icon, the tile or a notification asks again. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (!authenticating) prompted = false;
        retried = false;
        note("newIntent");
        // Asks here too, should the intent arrive after onResume.
        if (resumed) later(FOCUS_WAIT_MS);
    }

    @Override
    protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQUEST_CREDENTIAL) return;
        note("credential result=" + resultCode);
        if (resultCode == Activity.RESULT_OK) succeeded();
        else failed();
    }

    @Override
    protected void handleOnDestroy() {
        attempt++;
        cancelPrompt();
        pending = null;
        if (live.get() == this) live.clear();
    }

    @PluginMethod
    public void status(PluginCall call) {
        onUi(() -> {
            checkScreenLock();
            refresh();
            call.resolve(snapshot());
            // The notice that the lock turned itself off is given once.
            prefs().edit().remove(TURNED_OFF).apply();
        });
    }

    /**
     * Any of: enabled, timeout (0, 60, 300 or 900 seconds), secureScreen, and the texts title,
     * prompt, button and other. Turning the lock on or off asks the phone to confirm first, and so
     * does weakening it while it is on: a longer timeout, or screen privacy off.
     */
    @PluginMethod
    public void configure(PluginCall call) {
        onUi(() -> {
            SharedPreferences.Editor editor = prefs().edit();
            for (String key : new String[] { TEXT_TITLE, TEXT_PROMPT, TEXT_BUTTON, TEXT_OTHER }) {
                String text = call.getString(key);
                if (text != null && !text.isEmpty() && text.length() <= 200) editor.putString(key, text);
            }
            editor.apply();
            // Nothing but the texts can be changed while the app is locked.
            if (locked()) {
                call.resolve(snapshot());
                return;
            }
            Integer seconds = call.getInt("timeout");
            if (seconds != null && !(seconds == 0 || seconds == 60 || seconds == 300 || seconds == 900)) seconds = null;
            Boolean secure = call.getBoolean("secureScreen");
            Boolean on = call.getBoolean("enabled");
            if (on != null && (on == enabled() || !deviceSecure())) on = null;
            boolean weakens = enabled() && deviceSecure()
                && ((seconds != null && seconds > timeout())
                    || (secure != null && !secure && secureScreen()));
            if (on == null && !weakens) {
                apply(null, seconds, secure);
                applyWindow();
                call.resolve(snapshot());
                return;
            }
            settle(false);
            pending = call;
            pendingEnabled = on;
            pendingTimeout = seconds;
            pendingSecure = secure;
            authenticate();
        });
    }

    /** The Unlock button of the web app's own cover. */
    @PluginMethod
    public void unlock(PluginCall call) {
        onUi(() -> {
            if (locked()) askToUnlock();
            call.resolve(snapshot());
        });
    }

    /** Part of "delete all data": the lock and screen privacy go back to off. */
    static void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        LockPlugin plugin = live.get();
        if (plugin != null) {
            plugin.onUi(() -> {
                plugin.applyWindow();
                plugin.refresh();
            });
        }
    }

    // ---------- State ----------

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private boolean enabled() {
        return prefs().getBoolean(ENABLED, false);
    }

    private int timeout() {
        return prefs().getInt(TIMEOUT, DEFAULT_TIMEOUT);
    }

    private boolean secureScreen() {
        return prefs().getBoolean(SECURE_SCREEN, false);
    }

    private boolean locked() {
        return enabled() && !unlocked;
    }

    private void expire() {
        if (unlocked && stoppedAt >= 0 && SystemClock.elapsedRealtime() - stoppedAt >= timeout() * 1000L) {
            unlocked = false;
        }
    }

    private boolean deviceSecure() {
        KeyguardManager keyguard = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        return keyguard != null && keyguard.isDeviceSecure();
    }

    /** Without a screen lock there is nothing to ask for: nobody is locked out of their own data. */
    private void checkScreenLock() {
        if (!enabled() || deviceSecure()) return;
        prefs().edit().putBoolean(ENABLED, false).putBoolean(TURNED_OFF, true).apply();
    }

    /** What the web app is told. */
    private JSObject snapshot() {
        JSObject result = new JSObject();
        result.put("supported", deviceSecure());
        result.put("enabled", enabled());
        result.put("timeout", timeout());
        result.put("secureScreen", secureScreen());
        result.put("locked", locked());
        result.put("turnedOff", prefs().getBoolean(TURNED_OFF, false));
        return result;
    }

    private void onUi(Runnable action) {
        Activity activity = getActivity();
        if (activity != null) activity.runOnUiThread(action);
    }

    // ---------- What is on screen ----------

    /** Covers or uncovers to match the state, and tells the web app. */
    private void refresh() {
        boolean locked = locked();
        boolean changed = locked != (cover != null);
        if (locked) cover();
        else uncover();
        if (changed) {
            JSObject event = new JSObject();
            event.put("locked", locked);
            notifyListeners("state", event);
        }
    }

    private void applyWindow() {
        Activity activity = getActivity();
        if (activity == null) return;
        boolean secure = secureScreen();
        Window window = activity.getWindow();
        if (secure) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (Build.VERSION.SDK_INT >= 33) Api33.recents(activity, !(secure || enabled()));
    }

    private void cover() {
        Activity activity = getActivity();
        if (activity == null) return;
        WebView web = getBridge().getWebView();
        if (cover == null) {
            // Closes an open drop-down, which is a window of its own.
            web.evaluateJavascript("document.activeElement&&document.activeElement.blur()", null);
            InputMethodManager input = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (input != null && web.getWindowToken() != null) input.hideSoftInputFromWindow(web.getWindowToken(), 0);
            cover = lockScreen(activity);
            activity.addContentView(cover, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        web.setVisibility(View.INVISIBLE);
    }

    private void uncover() {
        if (cover == null) return;
        ViewGroup parent = (ViewGroup) cover.getParent();
        if (parent != null) parent.removeView(cover);
        cover = null;
        getBridge().getWebView().setVisibility(View.VISIBLE);
    }

    private View lockScreen(Activity activity) {
        float density = activity.getResources().getDisplayMetrics().density;
        int space = Math.round(24 * density);

        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(space, space, space, space);
        box.setBackgroundColor(0xFF0F4238);
        box.setClickable(true);

        TextView title = new TextView(activity);
        title.setText(text(TEXT_TITLE, activity.getString(R.string.app_name)));
        title.setTextColor(0xFFF7F5EC);
        title.setTextSize(22);
        title.setGravity(Gravity.CENTER);
        title.setPadding(0, 0, 0, space);
        box.addView(title);

        Button button = new Button(activity);
        button.setText(text(TEXT_BUTTON, "Unlock"));
        button.setMinHeight(Math.round(48 * density));
        button.setMinWidth(Math.round(160 * density));
        button.setOnClickListener(view -> askToUnlock());
        box.addView(button, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        return box;
    }

    private String text(String key, String fallback) {
        return prefs().getString(key, fallback);
    }

    // ---------- Asking the phone ----------

    /** Asks without being told to: once each time the app comes to the front (see prompted). */
    private void askByItself(boolean needsFocus) {
        Activity activity = getActivity();
        if (activity == null || !resumed || (needsFocus && !activity.hasWindowFocus())) return;
        if (locked() && !authenticating && !prompted) authenticate();
    }

    private void later(long delay) {
        Activity activity = getActivity();
        if (activity == null) return;
        View view = activity.getWindow().getDecorView();
        view.removeCallbacks(askAnyway);
        view.postDelayed(askAnyway, delay);
    }

    private void note(String event) {
        Log.i(TAG, event + " locked=" + locked() + " prompted=" + prompted
            + " authenticating=" + authenticating + " resumed=" + resumed);
    }

    /** Unlocking confirms only that: a change still waiting from before is dropped. */
    private void askToUnlock() {
        settle(false);
        authenticate();
    }

    private void authenticate() {
        Activity activity = getActivity();
        if (activity == null) return;
        if (!deviceSecure()) {
            checkScreenLock();
            settle(false);
            refresh();
            return;
        }
        int current = ++attempt;
        cancelPrompt();
        authenticating = true;
        prompted = true;
        askedAt = SystemClock.elapsedRealtime();
        note("ask");
        if (Build.VERSION.SDK_INT >= 28) {
            try {
                signal = new CancellationSignal();
                Api28.prompt(this, activity, signal, current, activity.getString(R.string.app_name),
                    text(TEXT_PROMPT, "Unlock to see your purchases"), text(TEXT_OTHER, "Use screen lock"));
                return;
            } catch (RuntimeException error) {
                // Some phones fail here; the screen lock below still works.
            }
        }
        confirmCredential();
    }

    /** The system's own screen for the PIN, pattern or password (and fingerprint where it offers it). */
    @SuppressWarnings("deprecation")
    private void confirmCredential() {
        Activity activity = getActivity();
        KeyguardManager keyguard = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        Intent intent = keyguard == null ? null : keyguard.createConfirmDeviceCredentialIntent(
            activity == null ? null : activity.getString(R.string.app_name),
            text(TEXT_PROMPT, "Unlock to see your purchases"));
        if (activity == null || intent == null) {
            failed();
            return;
        }
        try {
            activity.startActivityForResult(intent, REQUEST_CREDENTIAL);
        } catch (ActivityNotFoundException error) {
            failed();
        }
    }

    private void cancelPrompt() {
        if (signal != null && !signal.isCanceled()) signal.cancel();
        signal = null;
    }

    private void succeeded() {
        authenticating = false;
        unlocked = true;
        stoppedAt = -1;
        settle(true);
        applyWindow();
        refresh();
        note("success");
    }

    private void failed() {
        authenticating = false;
        settle(false);
    }

    /** Stores the settings that are given; null leaves one as it is. */
    private void apply(Boolean on, Integer seconds, Boolean secure) {
        SharedPreferences.Editor editor = prefs().edit();
        if (on != null) editor.putBoolean(ENABLED, on);
        if (seconds != null) editor.putInt(TIMEOUT, seconds);
        if (secure != null) editor.putBoolean(SECURE_SCREEN, secure);
        editor.apply();
    }

    /** Answers a call that was waiting for the phone to confirm. */
    private void settle(boolean confirmed) {
        PluginCall call = pending;
        if (call == null) return;
        pending = null;
        if (confirmed) apply(pendingEnabled, pendingTimeout, pendingSecure);
        applyWindow();
        call.resolve(snapshot());
    }

    private void promptError(int from, int code) {
        if (from != attempt) return;
        note("error code=" + code);
        // Cancelled before anyone could answer, as while the app is still on its way to the front.
        if (!retried && (code == ERROR_CANCELED || code == ERROR_USER_CANCELED)
                && SystemClock.elapsedRealtime() - askedAt < INSTANT_MS) {
            retried = true;
            prompted = false;
            failed();
            later(RETRY_MS);
        } else if (!resumed) {
            // Ask again on return only if the system took the prompt away because the app was left.
            // A cancel by the person can arrive this early too (the PIN screen is a screen of its
            // own on some phones): asking again then would bring it back after every Back.
            if (code == ERROR_CANCELED) prompted = false;
            failed();
        } else if (code == ERROR_CANCELED || code == ERROR_USER_CANCELED || code == ERROR_TIMEOUT) {
            failed();
        } else {
            // No fingerprint enrolled, sensor unavailable, too many attempts and the like.
            attempt++;
            confirmCredential();
        }
    }

    // ---------- Classes that only exist on newer versions ----------

    @RequiresApi(28)
    private static final class Api28 {

        static void prompt(LockPlugin plugin, Activity activity, CancellationSignal signal, int attempt,
                           String title, String subtitle, String other) {
            Executor main = activity.getMainExecutor();
            BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity)
                .setTitle(title)
                .setSubtitle(subtitle);
            if (Build.VERSION.SDK_INT >= 30) {
                Api30.allowCredential(builder);
            } else if (Build.VERSION.SDK_INT >= 29) {
                Api29.allowCredential(builder);
            } else {
                builder.setNegativeButton(other, main, (dialog, which) -> {
                    if (attempt != plugin.attempt) return;
                    plugin.attempt++;
                    plugin.confirmCredential();
                });
            }
            builder.build().authenticate(signal, main, new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    if (attempt == plugin.attempt) plugin.succeeded();
                }

                @Override
                public void onAuthenticationError(int code, CharSequence message) {
                    plugin.promptError(attempt, code);
                }
            });
        }
    }

    @RequiresApi(29)
    private static final class Api29 {

        @SuppressWarnings("deprecation")
        static void allowCredential(BiometricPrompt.Builder builder) {
            builder.setDeviceCredentialAllowed(true);
        }
    }

    @RequiresApi(30)
    private static final class Api30 {

        static void allowCredential(BiometricPrompt.Builder builder) {
            builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK
                | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        }
    }

    @RequiresApi(33)
    private static final class Api33 {

        static void recents(Activity activity, boolean allowed) {
            activity.setRecentsScreenshotEnabled(allowed);
        }
    }
}
