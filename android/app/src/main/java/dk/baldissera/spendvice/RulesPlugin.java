package dk.baldissera.spendvice;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONException;

/** Hands the taught formats from the web app to the listener. */
@CapacitorPlugin(name = "SpendRules")
public class RulesPlugin extends Plugin {

    @PluginMethod
    public void setRules(PluginCall call) {
        JSArray rules = call.getArray("rules");
        if (rules == null) {
            call.reject("No rules given");
            return;
        }
        try {
            JSObject result = new JSObject();
            result.put("count", RuleStore.save(getContext(), rules));
            call.resolve(result);
        } catch (JSONException error) {
            call.reject("Could not store the rules", error);
        }
    }
}
