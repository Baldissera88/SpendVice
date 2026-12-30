package dk.baldissera.spendvice.fakebank;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Posts or removes the notifications of the made-up bank. Framework classes only: this runs in the
 * test APK's process, which does not carry the libraries it shares with the app.
 */
public class FakeBankReceiver extends BroadcastReceiver {

    private static final String CHANNEL = "payments";

    @Override
    public void onReceive(Context context, Intent intent) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (intent.getBooleanExtra("cancel", false)) {
            manager.cancelAll();
            return;
        }
        manager.createNotificationChannel(
            new NotificationChannel(CHANNEL, "Payments", NotificationManager.IMPORTANCE_DEFAULT));
        Notification notification = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(intent.getStringExtra("title"))
            .setContentText(intent.getStringExtra("text"))
            .build();
        manager.notify(intent.getIntExtra("id", 1), notification);
    }
}
