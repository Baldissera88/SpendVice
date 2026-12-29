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
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
