package dk.baldissera.spendvice;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.util.Log;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;
import java.text.Collator;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** The bridge between the web app and the notification listener. */
@CapacitorPlugin(
    name = "Spend",
    permissions = {@Permission(alias = "alerts", strings = {Manifest.permission.POST_NOTIFICATIONS})}
)
public class SpendPlugin extends Plugin {

    private static final String TAG = "SpendVice";
    private static WeakReference<SpendPlugin> live = new WeakReference<>(null);

    @Override
    public void load() {
        live = new WeakReference<>(this);
        // Android sometimes leaves a listener unbound after an app update. Asked for off the main
        // thread: both calls go to the system, and the first screen need not wait for them.
        Context context = getContext().getApplicationContext();
        new Thread(() -> {
            try {
                if (NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.getPackageName())) {
                    NotificationListenerService.requestRebind(new ComponentName(context, PurchaseListener.class));
                }
            } catch (Exception error) {
                Log.w(TAG, "Could not rebind the listener: " + error.getClass().getSimpleName());
            }
        }, "spendvice-rebind").start();
    }

    @Override
    protected void handleOnDestroy() {
        if (live.get() == this) live.clear();
    }

    /** Tells an open web app that there is something to drain. */
    static void purchaseRecorded(JSONObject item) {
        SpendPlugin plugin = live.get();
        if (plugin == null) return;
        try {
            plugin.notifyListeners("purchase", JSObject.fromJSONObject(item));
        } catch (Exception error) {
            Log.w(TAG, "Could not notify the web app: " + error.getClass().getSimpleName());
        }
    }

    private boolean hasAccess() {
        return NotificationManagerCompat.getEnabledListenerPackages(getContext()).contains(getContext().getPackageName());
    }

    private boolean alertsAllowed() {
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    private JSObject alerts() {
        JSObject result = new JSObject();
        result.put("alerts", alertsAllowed());
        return result;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = alerts();
        result.put("access", hasAccess());
        call.resolve(result);
    }

    @PluginMethod
    public void openAccessSettings(PluginCall call) {
        open(call, new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
    }

    /** The app's info page, where Android 13 and later hides "Allow restricted settings". */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        open(call, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", getContext().getPackageName(), null)));
    }

    private void open(PluginCall call, Intent intent) {
        try {
            getActivity().startActivity(intent);
            call.resolve(new JSObject());
        } catch (Exception error) {
            call.reject("Could not open settings", error);
        }
    }

    @PluginMethod
    public void requestAlerts(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("alerts") != PermissionState.GRANTED) {
            requestPermissionForAlias("alerts", call, "alertsCallback");
        } else {
            call.resolve(alerts());
        }
    }

    @PermissionCallback
    private void alertsCallback(PluginCall call) {
        call.resolve(alerts());
    }

    @PluginMethod
    public void listApps(PluginCall call) {
        try {
            Context context = getContext();
            PackageManager pm = context.getPackageManager();
            Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            Map<String, String> found = new LinkedHashMap<>();
            for (ResolveInfo info : pm.queryIntentActivities(launcher, 0)) {
                String pkg = info.activityInfo.packageName;
                if (pkg.equals(context.getPackageName())) continue;
                found.put(pkg, info.loadLabel(pm).toString());
            }
            List<Map.Entry<String, String>> sorted = new ArrayList<>(found.entrySet());
            Collator collator = Collator.getInstance(Locale.getDefault());
            sorted.sort((a, b) -> collator.compare(a.getValue(), b.getValue()));
            JSArray apps = new JSArray();
            for (Map.Entry<String, String> app : sorted) {
                JSObject entry = new JSObject();
                entry.put("pkg", app.getKey());
                entry.put("label", app.getValue());
                apps.put(entry);
            }
            JSObject result = new JSObject();
            result.put("apps", apps);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not list apps", error);
        }
    }

    @PluginMethod
    public void getWatched(PluginCall call) {
        JSArray packages = new JSArray();
        for (String pkg : Inbox.watched(getContext())) packages.put(pkg);
        JSObject result = new JSObject();
        result.put("packages", packages);
        call.resolve(result);
    }

    @PluginMethod
    public void setWatched(PluginCall call) {
        JSArray packages = call.getArray("packages");
        if (packages == null) {
            call.reject("packages is missing");
            return;
        }
        Set<String> set = new HashSet<>();
        for (int i = 0; i < packages.length(); i++) {
            String pkg = packages.optString(i, "");
            if (!pkg.isEmpty()) set.add(pkg);
        }
        Inbox.setWatched(getContext(), set);
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void drain(PluginCall call) {
        try {
            resolveItems(call, Inbox.drain(getContext()));
        } catch (Exception error) {
            call.reject("Could not read the inbox", error);
        }
    }

    /** Removes the purchases from the inbox that the web app has saved. */
    @PluginMethod
    public void ack(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids == null) {
            call.reject("ids is missing");
            return;
        }
        Set<String> set = new HashSet<>();
        for (int i = 0; i < ids.length(); i++) set.add(ids.optString(i, ""));
        try {
            Inbox.ack(getContext(), set);
            call.resolve(new JSObject());
        } catch (Exception error) {
            call.reject("Could not empty the inbox", error);
        }
    }

    /** Records payments from the notifications still showing on the phone. */
    @PluginMethod
    public void scan(PluginCall call) {
        int found = PurchaseListener.scanActive();
        JSObject result = new JSObject();
        result.put("connected", found >= 0);
        result.put("found", Math.max(found, 0));
        call.resolve(result);
    }

    @PluginMethod
    public void rawLog(PluginCall call) {
        try {
            resolveItems(call, Inbox.raw(getContext()));
        } catch (Exception error) {
            call.reject("Could not read the log", error);
        }
    }

    private void resolveItems(PluginCall call, JSONArray items) {
        JSObject result = new JSObject();
        result.put("items", items);
        call.resolve(result);
    }

    @PluginMethod
    public void clearRawLog(PluginCall call) {
        try {
            Inbox.clearRaw(getContext());
            call.resolve(new JSObject());
        } catch (Exception error) {
            call.reject("Could not clear the log", error);
        }
    }

    /** Deletes everything the native side has stored. Android's notification access is not touched. */
    @PluginMethod
    public void clearAll(PluginCall call) {
        try {
            // First the inbox: with no watched apps the listener records nothing more.
            Inbox.clearAll(getContext());
            RuleStore.clear(getContext());
            BackupPlugin.clear(getContext());
            ReceiptNotifier.clear(getContext());
            SpendWidgetProvider.clear(getContext());
            BillingPlugin.clear(getContext());
            ReminderPlugin.clear(getContext());
            QuickPlugin.clear(getContext());
            LockPlugin.clear(getContext());
            call.resolve(new JSObject());
        } catch (Exception error) {
            call.reject("Could not delete the data", error);
        }
    }

    /** The currency the listener reads amounts in, chosen in the web app. */
    @PluginMethod
    public void setHome(PluginCall call) {
        String currency = call.getString("currency");
        if (currency == null || !currency.matches("[A-Z]{3}")) {
            call.reject("currency is missing");
            return;
        }
        Inbox.setHome(getContext(), currency);
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void setBudget(PluginCall call) {
        JSObject budget = call.getObject("budget");
        if (budget == null) {
            call.reject("budget is missing");
            return;
        }
        try {
            Inbox.setBudget(getContext(), budget);
            call.resolve(new JSObject());
        } catch (Exception error) {
            call.reject("Could not save the budget", error);
        }
    }
}
