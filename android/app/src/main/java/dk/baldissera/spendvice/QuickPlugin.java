package dk.baldissera.spendvice;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Hands the web app what the tile or a launcher shortcut asked for: {route: "add"} or "add/cash". */
@CapacitorPlugin(name = "SpendQuick")
public class QuickPlugin extends Plugin {

    /** Set on an intent that has been followed, or that Android hands over again after a restore. */
    static final String EXTRA_HANDLED = "dk.baldissera.spendvice.quick.HANDLED";
    private static final int KEYBOARD_DELAY_MS = 150;
    private static final int KEYBOARD_TRIES = 10;

    // The last tap, until the web app asks for it.
    private String link;
    /** Capacitor calls this for the intent that started the app too, and for each one after it. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (intent == null) return;
        String route = route(intent.getData());
        if (route == null) return;
        // Opened again from the list of recent apps: that is not a new tap.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        // One intent is one tap. MainActivity marks the starting intent when Android restores the app.
        if (intent.getBooleanExtra(EXTRA_HANDLED, false)) return;
        intent.putExtra(EXTRA_HANDLED, true);
        synchronized (this) {
            link = route;
        }
        notifyListeners("link", new JSObject());
    }

    /** The two addresses of the tile and the shortcuts; anything else is null. */
    private static String route(Uri data) {
        if (data == null || !"spendvice".equals(data.getScheme()) || !"quick".equals(data.getHost())) return null;
        String path = data.getPath();
        if ("/add".equals(path)) return "add";
        if ("/add/cash".equals(path)) return "add/cash";
        return null;
    }

    @PluginMethod
    public void takeLink(PluginCall call) {
        JSObject result = new JSObject();
        synchronized (this) {
            if (link != null) result.put("route", link);
            link = null;
        }
        call.resolve(result);
    }

    /** A field focused by the page alone does not bring up the keyboard, so it is asked for here. */
    @PluginMethod
    public void showKeyboard(PluginCall call) {
        View view = getBridge().getWebView();
        view.post(() -> keyboard(view, KEYBOARD_TRIES));
        call.resolve(new JSObject());
    }

    /** Right after a start the window may not have focus yet, so this waits a moment for it. */
    private void keyboard(View view, int tries) {
        if (view.hasWindowFocus() && view.requestFocus()) {
            InputMethodManager input = (InputMethodManager) view.getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
            if (input != null && input.showSoftInput(view, InputMethodManager.SHOW_IMPLICIT)) return;
        }
        if (tries > 1) view.postDelayed(() -> keyboard(view, tries - 1), KEYBOARD_DELAY_MS);
    }

    /** Part of "delete all data". Nothing is stored: a waiting tap only lives in memory. */
    static void clear(Context context) {}
}
