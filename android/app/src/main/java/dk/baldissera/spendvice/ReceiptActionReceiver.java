package dk.baldissera.spendvice;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import org.json.JSONException;

/** A category button on a receipt. Not exported: only the app's own pending intents reach it. */
public class ReceiptActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ReceiptNotifier.ACTION_CATEGORY.equals(intent.getAction())) return;
        String id = intent.getStringExtra(ReceiptNotifier.EXTRA_PURCHASE);
        String category = intent.getStringExtra(ReceiptNotifier.EXTRA_CATEGORY);
        if (!ReceiptNotifier.validId(id) || !ReceiptNotifier.validCategory(category)) return;
        try {
            ReceiptNotifier.correct(context, id, category);
        } catch (JSONException error) {
            Log.e("SpendVice", "Could not keep the chosen category: " + error.getClass().getSimpleName());
            return;
        }
        ReceiptNotifier.chosen(context, id, intent.getStringExtra(ReceiptNotifier.EXTRA_TEXT),
            intent.getStringExtra(ReceiptNotifier.EXTRA_LABEL));
        WidgetPlugin.corrected();
    }
}
