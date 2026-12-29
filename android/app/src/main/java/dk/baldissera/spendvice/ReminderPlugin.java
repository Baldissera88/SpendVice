package dk.baldissera.spendvice;

import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONException;

/** Takes the list of renewal reminders from the web app, and says when one was tapped. */
@CapacitorPlugin(name = "SpendReminders")
public class ReminderPlugin extends Plugin {

    // The page of a tapped reminder, until the web app asks for it.
    private String route;

    /** Capacitor calls this for the intent that started the app too, and for each one after it. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (intent == null || !ReminderReceiver.ACTION_OPEN.equals(intent.getAction())) return;
        // Opened again from the list of recent apps: that is not a new tap.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        // Android hands the same intent over again when it restores the app.
        String tap = intent.getDataString() + ":" + intent.getLongExtra(ReminderReceiver.EXTRA_TAP, 0);
        if (!ReminderReceiver.firstTime(getContext(), tap)) return;
        synchronized (this) {
            route = "subscriptions";
        }
        notifyListeners("link", new JSObject());
    }

    @PluginMethod
    public void takeLink(PluginCall call) {
        JSObject result = new JSObject();
        synchronized (this) {
            if (route != null) result.put("route", route);
            route = null;
        }
        call.resolve(result);
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        JSArray items = call.getArray("items");
        if (items == null) {
            call.reject("items is missing");
            return;
        }
        Set<String> keep = new HashSet<>();
        JSArray ids = call.getArray("keep");
        for (int i = 0; ids != null && i < ids.length(); i++) keep.add(ids.optString(i, ""));
        try {
            ReminderReceiver.replace(getContext(), Boolean.TRUE.equals(call.getBoolean("on", false)),
                call.getString("channel", ""), items, keep);
            call.resolve(new JSObject());
        } catch (JSONException | RuntimeException error) {
            call.reject("Could not set the reminders", error);
        }
    }

    /** Whether the channel is turned off in Android, and which reminders have been posted. */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        result.put("blocked", ReminderReceiver.channelBlocked(getContext()));
        result.put("sent", ReminderReceiver.sent(getContext()));
        call.resolve(result);
    }

    /** Part of "delete all data": the stored list, what was sent and the alarm. */
    static void clear(Context context) {
        ReminderReceiver.clear(context);
    }
}
