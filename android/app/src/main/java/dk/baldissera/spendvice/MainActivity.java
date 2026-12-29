package dk.baldissera.spendvice;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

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
        // A restored activity gets the intent that once started it: that is not a new tap on the
        // tile or a shortcut. Marked before the plugins are given it.
        if (savedInstanceState != null && getIntent() != null) getIntent().putExtra(QuickPlugin.EXTRA_HANDLED, true);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
