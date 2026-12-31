package dk.baldissera.spendvice;

import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** How long the web app has to answer a Back before the app is put in the background. */
    private static final long BACK_TIMEOUT_MS = 1000;
    /** True when the page has dealt with Back (www/js/back.js). False too before it has loaded. */
    private static final String BACK_SCRIPT = "!!window.spendviceBack && window.spendviceBack() === true";

    private final Handler backHandler = new Handler(Looper.getMainLooper());
    private OnBackPressedCallback backCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Plugins must be registered before the bridge is created.
        registerPlugin(SpendPlugin.class);
        registerPlugin(RulesPlugin.class);
        registerPlugin(BackupPlugin.class);
        registerPlugin(WidgetPlugin.class);
        registerPlugin(BillingPlugin.class);
        registerPlugin(ReminderPlugin.class);
        registerPlugin(QuickPlugin.class);
        registerPlugin(LockPlugin.class);
        registerPlugin(SyncPlugin.class);
        // A restored activity gets the intent that once started it: that is not a new tap on the
        // tile or a shortcut. Marked before the plugins are given it.
        if (savedInstanceState != null && getIntent() != null) getIntent().putExtra(QuickPlugin.EXTRA_HANDLED, true);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // The passphrase fields (sync and backup) are password fields here: no password manager is
        // to offer to keep what is typed in the app.
        WebView page = getBridge() == null ? null : getBridge().getWebView();
        if (page != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            page.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        }
        // Added after the bridge and its plugins, so it is asked first.
        backCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                askWebApp();
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);
    }

    private void askWebApp() {
        WebView web = getBridge() == null ? null : getBridge().getWebView();
        // The app lock hides the web view: nothing in it may move then. Posted, because the
        // dispatcher is still in the middle of this Back.
        if (web == null || web.getVisibility() != View.VISIBLE) {
            backHandler.post(this::defaultBack);
            return;
        }
        // Whichever comes first decides, the answer or the timeout; the other does nothing.
        final boolean[] answered = { false };
        final Runnable timeout = () -> {
            if (answered[0]) return;
            answered[0] = true;
            // A busy page may have something half typed open. Android's default would finish the
            // activity up to Android 11; in the background everything stays as it is.
            moveTaskToBack(true);
        };
        backHandler.postDelayed(timeout, BACK_TIMEOUT_MS);
        web.evaluateJavascript(BACK_SCRIPT, value -> {
            if (answered[0]) return;
            answered[0] = true;
            backHandler.removeCallbacks(timeout);
            // Anything else, an error ("null") included, is not handled.
            if (!"true".equals(value)) defaultBack();
        });
    }

    /** What Android would have done without the callback above. */
    private void defaultBack() {
        if (isFinishing() || isDestroyed()) return;
        backCallback.setEnabled(false);
        getOnBackPressedDispatcher().onBackPressed();
        backCallback.setEnabled(true);
    }
}
