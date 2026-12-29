package dk.baldissera.spendvice;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Buying Pro with Google Play Billing. Nothing is created until the web app asks, and every
 * failure is answered with "unavailable", which the web app treats as early access.
 *
 * No billing type appears in the signature of a public method, so that Capacitor's
 * reflection over this class never depends on the library.
 */
@CapacitorPlugin(name = "SpendBilling")
public class BillingPlugin extends Plugin {

    private static final String PREFS = "spendvice_billing";
    private static final String CONFIRMED_AT = "confirmedAt";

    private interface Task {
        void run(BillingClient client) throws Exception;
    }

    private static final class Waiting {
        final PluginCall call;
        final Task task;

        Waiting(PluginCall call, Task task) {
            this.call = call;
            this.task = task;
        }
    }

    // Object rather than the library's types: see the class comment.
    private Object billingClient;
    private Object productDetails;
    private final List<Waiting> waiting = new ArrayList<>();
    private boolean connecting;

    /** Part of "delete all data": forgets everything this feature has stored. */
    static void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
    }

    @PluginMethod
    public void connect(PluginCall call) {
        withClient(call, client -> {
            JSObject reply = new JSObject();
            reply.put("available", true);
            call.resolve(reply);
        });
    }

    /** When Play last confirmed a purchase on this phone. Does not touch the billing library. */
    @PluginMethod
    public void cached(PluginCall call) {
        JSObject reply = new JSObject();
        reply.put(CONFIRMED_AT, prefs().getLong(CONFIRMED_AT, 0L));
        call.resolve(reply);
    }

    @PluginMethod
    public void product(PluginCall call) {
        final String id = call.getString("id");
        final boolean subscription = Boolean.TRUE.equals(call.getBoolean("subscription", false));
        if (id == null) {
            unavailable(call);
            return;
        }
        withClient(call, client -> {
            String type = subscription ? BillingClient.ProductType.SUBS : BillingClient.ProductType.INAPP;
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                .setProductList(Collections.singletonList(QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(id)
                    .setProductType(type)
                    .build()))
                .build();
            client.queryProductDetailsAsync(params, (result, queried) -> {
                try {
                    if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                        unavailable(call);
                        return;
                    }
                    JSObject reply = new JSObject();
                    reply.put("available", true);
                    reply.put("found", false);
                    for (ProductDetails details : queried.getProductDetailsList()) {
                        String price = price(details);
                        if (id.equals(details.getProductId()) && price != null) {
                            productDetails = details;
                            reply.put("found", true);
                            reply.put("id", id);
                            reply.put("price", price);
                        }
                    }
                    call.resolve(reply);
                } catch (Throwable error) {
                    unavailable(call);
                }
            });
        });
    }

    @PluginMethod
    public void purchases(PluginCall call) {
        final String id = call.getString("id");
        final String subscriptionId = call.getString("subscriptionId");
        withClient(call, client -> query(client, BillingClient.ProductType.INAPP, call, inApp -> {
            if (subscriptionId == null) {
                answerPurchases(call, inApp, id, null);
                return;
            }
            query(client, BillingClient.ProductType.SUBS, call, subscriptions -> {
                List<Purchase> all = new ArrayList<>(inApp);
                all.addAll(subscriptions);
                answerPurchases(call, all, id, subscriptionId);
            });
        }));
    }

    @PluginMethod
    public void buy(PluginCall call) {
        final String id = call.getString("id");
        final Activity activity = getActivity();
        if (id == null || activity == null) {
            code(call, "unavailable");
            return;
        }
        withClient(call, client -> activity.runOnUiThread(() -> {
            try {
                ProductDetails details = (ProductDetails) productDetails;
                if (details == null || !id.equals(details.getProductId())) {
                    code(call, "unavailable");
                    return;
                }
                BillingFlowParams.ProductDetailsParams.Builder item =
                    BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details);
                List<ProductDetails.SubscriptionOfferDetails> offers = details.getSubscriptionOfferDetails();
                if (offers != null && !offers.isEmpty()) item.setOfferToken(offers.get(0).getOfferToken());
                BillingFlowParams params = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(Collections.singletonList(item.build()))
                    .build();
                code(call, name(client.launchBillingFlow(activity, params)));
            } catch (Throwable error) {
                code(call, "error");
            }
        }));
    }

    @PluginMethod
    public void acknowledge(PluginCall call) {
        final String token = call.getString("token");
        if (token == null) {
            unavailable(call);
            return;
        }
        withClient(call, client -> client.acknowledgePurchase(
            AcknowledgePurchaseParams.newBuilder().setPurchaseToken(token).build(),
            result -> {
                JSObject reply = new JSObject();
                reply.put("ok", result.getResponseCode() == BillingClient.BillingResponseCode.OK);
                call.resolve(reply);
            }));
    }

    @Override
    protected void handleOnDestroy() {
        try {
            if (billingClient != null) ((BillingClient) billingClient).endConnection();
        } catch (Throwable error) {
            // The app is closing anyway.
        }
        billingClient = null;
    }

    // ---------- Connection ----------

    private synchronized void withClient(PluginCall call, Task task) {
        try {
            BillingClient client = (BillingClient) billingClient;
            if (client != null && client.isReady()) {
                task.run(client);
                return;
            }
            if (client == null) client = create();
            waiting.add(new Waiting(call, task));
            if (connecting) return;
            connecting = true;
            client.startConnection(new BillingClientStateListener() {
                @Override
                public void onBillingSetupFinished(BillingResult result) {
                    boolean ok = false;
                    try {
                        ok = result.getResponseCode() == BillingClient.BillingResponseCode.OK;
                    } catch (Throwable error) {
                        // Treated as not connected.
                    }
                    finish(ok);
                }

                @Override
                public void onBillingServiceDisconnected() {
                    // The next call connects again.
                    finish(false);
                }
            });
        } catch (Throwable error) {
            // Missing library method, no Play services and so on.
            if (waiting.isEmpty()) unavailable(call);
            else finish(false);
        }
    }

    private BillingClient create() {
        PurchasesUpdatedListener listener = (result, purchases) -> {
            try {
                if (result.getResponseCode() == BillingClient.BillingResponseCode.OK && hasPurchased(purchases)) confirm(true);
                JSObject event = new JSObject();
                event.put("code", name(result));
                event.put("purchases", json(purchases));
                notifyListeners("purchasesUpdated", event);
            } catch (Throwable error) {
                // The next query of purchases finds it.
            }
        };
        BillingClient client = BillingClient.newBuilder(getContext().getApplicationContext())
            .setListener(listener)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .build();
        billingClient = client;
        return client;
    }

    private synchronized void finish(boolean ok) {
        connecting = false;
        List<Waiting> ready = new ArrayList<>(waiting);
        waiting.clear();
        for (Waiting next : ready) {
            try {
                if (ok) next.task.run((BillingClient) billingClient);
                else unavailable(next.call);
            } catch (Throwable error) {
                unavailable(next.call);
            }
        }
    }

    // ---------- Purchases ----------

    private interface Found {
        void accept(List<Purchase> purchases);
    }

    private void query(BillingClient client, String type, PluginCall call, Found found) {
        try {
            client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(type).build(), (result, purchases) -> {
                try {
                    if (result.getResponseCode() == BillingClient.BillingResponseCode.OK) found.accept(purchases);
                    else unavailable(call);
                } catch (Throwable error) {
                    unavailable(call);
                }
            });
        } catch (Throwable error) {
            unavailable(call);
        }
    }

    private void answerPurchases(PluginCall call, List<Purchase> purchases, String id, String subscriptionId) {
        try {
            boolean owned = false;
            for (Purchase purchase : purchases) {
                boolean ours = purchase.getProducts().contains(id)
                    || (subscriptionId != null && purchase.getProducts().contains(subscriptionId));
                if (ours && purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) owned = true;
            }
            // Play has answered: remember it, or forget a purchase that was refunded or revoked.
            confirm(owned);
            JSObject reply = new JSObject();
            reply.put("available", true);
            reply.put("ok", true);
            reply.put("purchases", json(purchases));
            call.resolve(reply);
        } catch (Throwable error) {
            unavailable(call);
        }
    }

    private static boolean hasPurchased(List<Purchase> purchases) {
        if (purchases == null) return false;
        for (Purchase purchase : purchases) {
            if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) return true;
        }
        return false;
    }

    private static JSArray json(List<Purchase> purchases) {
        JSArray list = new JSArray();
        if (purchases == null) return list;
        for (Purchase purchase : purchases) {
            JSArray products = new JSArray();
            for (String product : purchase.getProducts()) products.put(product);
            int state = purchase.getPurchaseState();
            JSObject item = new JSObject();
            item.put("products", products);
            item.put("state", state == Purchase.PurchaseState.PURCHASED ? "purchased"
                : state == Purchase.PurchaseState.PENDING ? "pending" : "other");
            item.put("acknowledged", purchase.isAcknowledged());
            item.put("token", purchase.getPurchaseToken());
            list.put(item);
        }
        return list;
    }

    private static String price(ProductDetails details) {
        ProductDetails.OneTimePurchaseOfferDetails once = details.getOneTimePurchaseOfferDetails();
        if (once != null) return once.getFormattedPrice();
        List<ProductDetails.SubscriptionOfferDetails> offers = details.getSubscriptionOfferDetails();
        if (offers == null || offers.isEmpty()) return null;
        // The last phase is the one that repeats; earlier ones are trials or introductory prices.
        List<ProductDetails.PricingPhase> phases = offers.get(0).getPricingPhases().getPricingPhaseList();
        return phases.isEmpty() ? null : phases.get(phases.size() - 1).getFormattedPrice();
    }

    // ---------- Answers and storage ----------

    private static String name(BillingResult result) {
        int response = result.getResponseCode();
        if (response == BillingClient.BillingResponseCode.OK) return "ok";
        if (response == BillingClient.BillingResponseCode.USER_CANCELED) return "cancelled";
        if (response == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) return "owned";
        return "error";
    }

    private static void code(PluginCall call, String code) {
        JSObject reply = new JSObject();
        reply.put("code", code);
        call.resolve(reply);
    }

    private static void unavailable(PluginCall call) {
        JSObject reply = new JSObject();
        reply.put("available", false);
        reply.put("ok", false);
        reply.put("code", "unavailable");
        call.resolve(reply);
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private void confirm(boolean owned) {
        if (owned) prefs().edit().putLong(CONFIRMED_AT, System.currentTimeMillis()).apply();
        else prefs().edit().remove(CONFIRMED_AT).apply();
    }
}
