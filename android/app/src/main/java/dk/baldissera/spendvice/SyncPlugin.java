package dk.baldissera.spendvice;

import android.accounts.Account;
import android.accounts.AccountManager;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.content.SharedPreferences;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationClient;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.auth.api.identity.RevokeAccessRequest;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;
import java.util.List;

/**
 * Sign-in for sync: asks Google Play services for an access token to the app's own hidden
 * folder in the person's Drive, and nothing else. Google knows the app by its package name and
 * signing certificate, so there is no client id or secret here. Play services keeps and renews
 * the token; it is never stored or logged by the app.
 *
 * The account is picked in Android's own chooser and its name is kept here, so that it never has
 * to pass over the bridge, whose debug builds log what a call is given.
 */
@CapacitorPlugin(name = "SpendSync", requestCodes = { SyncPlugin.REQUEST_CONSENT, SyncPlugin.REQUEST_ACCOUNT })
public class SyncPlugin extends Plugin {

    static final int REQUEST_CONSENT = 0x5D0C;
    static final int REQUEST_ACCOUNT = 0x5D0D;

    private static final String DRIVE_APPDATA = "https://www.googleapis.com/auth/drive.appdata";
    private static final String GOOGLE = "com.google";
    private static final String PREFS = "spendvice_sync";
    private static final String ACCOUNT = "account";
    private static final String TAG = "SpendViceSync";

    /** The signIn that waits for the account chooser or the consent screen. */
    private PluginCall pending;
    /** The account that signIn is for, and the one it takes over from (null: none to remove). */
    private String picked;
    private String former;
    /** The last token handed out: the one to drop when Drive has refused it. */
    private String lastToken;
    /** The account of a sign out, in memory only, so that its permission can still be removed. */
    private String signedOut;

    private static List<Scope> scopes() {
        return Collections.singletonList(new Scope(DRIVE_APPDATA));
    }

    private AuthorizationClient client() {
        return Identity.getAuthorizationClient(getActivity());
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private String storedAccount() {
        return prefs().getString(ACCOUNT, null);
    }

    private static AuthorizationRequest request(String account) {
        AuthorizationRequest.Builder builder = AuthorizationRequest.builder().setRequestedScopes(scopes());
        if (account != null) builder.setAccount(new Account(account, GOOGLE));
        return builder.build();
    }

    private boolean playServices() {
        return GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(getContext()) == ConnectionResult.SUCCESS;
    }

    @PluginMethod
    public void available(PluginCall call) {
        JSObject result = new JSObject();
        try {
            result.put("available", playServices());
        } catch (Exception error) {
            log(error);
            result.put("available", false);
        }
        call.resolve(result);
    }

    /**
     * The person asked to sign in: Android's account chooser, then Google's consent screen when it
     * is needed. With "another", picking a different account than before also removes the
     * permission of the one before; "revoked" says whether that happened.
     */
    @PluginMethod
    public void signIn(PluginCall call) {
        if (!playServices()) {
            reject(call, "UNAVAILABLE");
            return;
        }
        // One screen at a time: an earlier call that never heard back is closed.
        if (pending != null) reject(pending, "CANCELLED");
        pending = null;
        boolean another = Boolean.TRUE.equals(call.getBoolean("another", false));
        String stored = storedAccount();
        former = another ? (stored != null ? stored : signedOut) : null;
        picked = null;
        Activity activity = getActivity();
        if (activity == null) {
            reject(call, "FAILED");
            return;
        }
        // Shown also when the phone has one account: another can be added there.
        Intent intent = AccountManager.newChooseAccountIntent(
            stored == null ? null : new Account(stored, GOOGLE), null, new String[] { GOOGLE }, true, null, null, null, null);
        pending = call;
        try {
            activity.startActivityForResult(intent, REQUEST_ACCOUNT);
        } catch (ActivityNotFoundException error) {
            // No chooser on this phone: Google's own screen decides.
            pending = null;
            log(error);
            authorize(call, true);
        }
    }

    /**
     * Without UI. With "refused" the last token was turned down by Drive and is thrown away first,
     * or Play services would hand out the same one again.
     */
    @PluginMethod
    public void token(PluginCall call) {
        boolean refused = Boolean.TRUE.equals(call.getBoolean("refused", false));
        String stale = lastToken;
        if (!refused || stale == null || !playServices()) {
            authorize(call, false);
            return;
        }
        lastToken = null;
        try {
            client()
                .clearToken(ClearTokenRequest.builder().setToken(stale).build())
                .addOnCompleteListener(done -> authorize(call, false));
        } catch (Exception error) {
            fail(call, error);
        }
    }

    /** Interactive: for signIn, with "picked" and "former". Otherwise for the stored account. */
    private void authorize(PluginCall call, boolean interactive) {
        if (!playServices()) {
            reject(call, "UNAVAILABLE");
            return;
        }
        try {
            client()
                .authorize(request(interactive ? picked : storedAccount()))
                .addOnSuccessListener(result -> {
                    if (!result.hasResolution()) {
                        granted(call, result, interactive);
                    } else if (interactive) {
                        consent(call, result.getPendingIntent());
                    } else {
                        reject(call, "SIGNED_OUT");
                    }
                })
                .addOnFailureListener(error -> fail(call, error));
        } catch (Exception error) {
            fail(call, error);
        }
    }

    private void consent(PluginCall call, PendingIntent intent) {
        Activity activity = getActivity();
        if (activity == null || intent == null) {
            reject(call, "FAILED");
            return;
        }
        // Another sign-in may have started while Google was asked: that call gets its answer too.
        if (pending != null) reject(pending, "CANCELLED");
        pending = call;
        try {
            activity.startIntentSenderForResult(intent.getIntentSender(), REQUEST_CONSENT, null, 0, 0, 0);
        } catch (IntentSender.SendIntentException error) {
            pending = null;
            fail(call, error);
        }
    }

    @Override
    protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQUEST_CONSENT && requestCode != REQUEST_ACCOUNT) return;
        PluginCall call = pending;
        pending = null;
        // The app was restarted behind the screen: the person taps "Sign in" again.
        if (call == null) return;
        if (data == null) {
            reject(call, "CANCELLED");
            return;
        }
        if (requestCode == REQUEST_ACCOUNT) {
            String name = resultCode == Activity.RESULT_OK ? data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME) : null;
            if (name == null || name.isEmpty()) {
                reject(call, "CANCELLED");
                return;
            }
            picked = name;
            authorize(call, true);
            return;
        }
        // Also read after a cancel: a set-up mistake is told apart from a change of mind.
        try {
            AuthorizationResult result = client().getAuthorizationResultFromIntent(data);
            if (resultCode == Activity.RESULT_OK) granted(call, result, true);
            else reject(call, "CANCELLED");
        } catch (Exception error) {
            fail(call, error);
        }
    }

    @Override
    protected void handleOnDestroy() {
        pending = null;
    }

    /** Answers with the token. After signIn the account is kept, and the one before is let go. */
    private void granted(PluginCall call, AuthorizationResult result, boolean interactive) {
        String token = result.getAccessToken();
        if (token == null) {
            reject(call, "SIGNED_OUT");
            return;
        }
        lastToken = token;
        JSObject answer = new JSObject();
        answer.put("token", token);
        if (!interactive) {
            call.resolve(answer);
            return;
        }
        String account = picked;
        String old = former;
        former = null;
        signedOut = null;
        if (account == null) {
            prefs().edit().remove(ACCOUNT).apply();
        } else {
            prefs().edit().putString(ACCOUNT, account).apply();
            answer.put("email", account);
        }
        // Only now, with the new account in place: a sign-in that is given up changes nothing.
        if (old == null || account == null || old.equalsIgnoreCase(account)) {
            answer.put("revoked", false);
            call.resolve(answer);
            return;
        }
        revoke(old, removed -> {
            answer.put("revoked", removed);
            call.resolve(answer);
        });
    }

    private interface Done {
        void done(boolean removed);
    }

    private void revoke(String account, Done then) {
        try {
            client()
                .revokeAccess(RevokeAccessRequest.builder()
                    .setAccount(new Account(account, GOOGLE))
                    .setScopes(scopes())
                    .build())
                .addOnSuccessListener(nothing -> then.done(true))
                .addOnFailureListener(error -> {
                    log(error);
                    then.done(false);
                });
        } catch (Exception error) {
            log(error);
            then.done(false);
        }
    }

    /**
     * Forgets the account and the token Play services holds. With "revoke" the permission itself
     * is removed; "revoked" says whether that happened.
     */
    @PluginMethod
    public void signOut(PluginCall call) {
        String stored = storedAccount();
        String account = stored != null ? stored : signedOut;
        prefs().edit().remove(ACCOUNT).apply();
        signedOut = account;
        String token = lastToken;
        lastToken = null;
        // Nobody has signed in: "delete all data" does not wake Play services for it.
        if ((account == null && token == null) || !playServices()) {
            answerSignOut(call, false);
            return;
        }
        if (Boolean.TRUE.equals(call.getBoolean("revoke", false)) && account != null) {
            revoke(account, removed -> {
                if (removed) {
                    signedOut = null;
                    answerSignOut(call, true);
                } else {
                    dropToken(call, account, token);
                }
            });
            return;
        }
        dropToken(call, account, token);
    }

    /** Signing out succeeds either way. Without a token at hand, one is asked for to be dropped. */
    private void dropToken(PluginCall call, String account, String token) {
        try {
            AuthorizationClient client = client();
            if (token != null) {
                client
                    .clearToken(ClearTokenRequest.builder().setToken(token).build())
                    .addOnCompleteListener(done -> answerSignOut(call, false));
                return;
            }
            client
                .authorize(request(account))
                .addOnSuccessListener(result -> {
                    String held = result.hasResolution() ? null : result.getAccessToken();
                    if (held == null) {
                        answerSignOut(call, false);
                        return;
                    }
                    client
                        .clearToken(ClearTokenRequest.builder().setToken(held).build())
                        .addOnCompleteListener(done -> answerSignOut(call, false));
                })
                .addOnFailureListener(error -> {
                    log(error);
                    answerSignOut(call, false);
                });
        } catch (Exception error) {
            log(error);
            answerSignOut(call, false);
        }
    }

    private static void answerSignOut(PluginCall call, boolean revoked) {
        JSObject result = new JSObject();
        result.put("revoked", revoked);
        call.resolve(result);
    }

    private static void fail(PluginCall call, Exception error) {
        log(error);
        String code = "FAILED";
        if (error instanceof ApiException) {
            int status = ((ApiException) error).getStatusCode();
            if (status == CommonStatusCodes.CANCELED) code = "CANCELLED";
            else if (status == CommonStatusCodes.NETWORK_ERROR || status == CommonStatusCodes.TIMEOUT) code = "OFFLINE";
            else if (status == CommonStatusCodes.SIGN_IN_REQUIRED || status == CommonStatusCodes.INVALID_ACCOUNT) code = "SIGNED_OUT";
            // The Google Cloud project does not know this package and certificate.
            else if (status == CommonStatusCodes.DEVELOPER_ERROR) code = "SETUP";
            // The same mistake, as Google's identity screens report it under another status.
            else if (String.valueOf(error.getMessage()).contains("28444")) code = "SETUP";
        }
        reject(call, code);
    }

    private static void reject(PluginCall call, String code) {
        call.reject(code, code);
    }

    /** The class of the error and Google's status number only: a message could name the account. */
    private static void log(Exception error) {
        String status = error instanceof ApiException ? " " + ((ApiException) error).getStatusCode() : "";
        Log.w(TAG, error.getClass().getSimpleName() + status);
    }
}
