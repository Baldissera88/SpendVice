package dk.baldissera.spendvice;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Sets the reminder alarm again after a restart of the phone or an update of the app. */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            ReminderReceiver.run(context);
        }
    }
}
