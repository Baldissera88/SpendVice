package dk.baldissera.spendvice;

import android.content.Intent;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import java.util.HashSet;
import java.util.Set;

/** What the web app tells the widget and the receipt notification, and what a tapped receipt asks for. */
@CapacitorPlugin(name = "SpendWidget")
public class WidgetPlugin extends Plugin {

    private static WeakReference<WidgetPlugin> live = new WeakReference<>(null);

    // The purchase of the last tapped receipt, until the web app asks for it.
    private String link;

    @Override
    public void load() {
        live = new WeakReference<>(this);
    }

    @Override
    protected void handleOnDestroy() {
        if (live.get() == this) live.clear();
    }

    /** Capacitor calls this for the intent that started the app too, and for each one after it. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (intent == null || !ReceiptNotifier.ACTION_OPEN.equals(intent.getAction())) return;
        // Opened again from the list of recent apps: that is not a new tap.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String id = intent.getStringExtra(ReceiptNotifier.EXTRA_PURCHASE);
        if (!ReceiptNotifier.validId(id)) return;
        // Android hands the same intent over again when it restores the app.
        String tap = id + ":" + intent.getIntExtra(ReceiptNotifier.EXTRA_NONCE, 0);
        if (!ReceiptNotifier.firstTime(getContext(), tap)) return;
        synchronized (this) {
            link = id;
        }
        notifyListeners("link", new JSObject());
    }

    /** Tells an open web app that a category was chosen on a receipt. */
    static void corrected() {
        WidgetPlugin plugin = live.get();
        if (plugin != null) plugin.notifyListeners("correction", new JSObject());
    }

    @PluginMethod
    public void push(PluginCall call) {
        JSObject data = call.getObject("data");
        if (data == null) {
            call.reject("data is missing");
            return;
        }
        try {
            SpendWidgetProvider.store(getContext(), data);
            call.resolve(new JSObject());
        } catch (RuntimeException error) {
            call.reject("Could not update the widget", error);
        }
    }

    @PluginMethod
    public void takeLink(PluginCall call) {
        JSObject result = new JSObject();
        synchronized (this) {
            if (link != null) result.put("id", link);
            link = null;
        }
        call.resolve(result);
    }

    @PluginMethod
    public void corrections(PluginCall call) {
        JSObject result = new JSObject();
        result.put("items", ReceiptNotifier.corrections(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void ackCorrections(PluginCall call) {
        JSArray keys = call.getArray("keys");
        if (keys == null) {
            call.reject("keys is missing");
            return;
        }
        Set<String> set = new HashSet<>();
        for (int i = 0; i < keys.length(); i++) set.add(keys.optString(i, ""));
        ReceiptNotifier.ack(getContext(), set);
        call.resolve(new JSObject());
    }

    /** Whether the receipt channel is turned off in Android, and how many widgets are placed. */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        result.put("blocked", ReceiptNotifier.channelBlocked(getContext()));
        result.put("widgets", SpendWidgetProvider.count(getContext()));
        call.resolve(result);
    }
}
