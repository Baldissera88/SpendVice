package dk.baldissera.spendvice;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Whether two notifications are about one payment, so that the budget counts it once.
 * The same rules as ingest.js in the web app. Plain Java, tested with the parser.
 */
public final class SamePayment {

    static final long WINDOW_MS = 10 * 60 * 1000;
    // Apps can be far apart in time about one payment: a wallet posts its notification again
    // when the next payment comes. An exact amount is enough to pair them within this window.
    static final long EQUAL_MS = 3 * 60 * 60 * 1000;
    private static final double TOLERANCE = 0.06;

    static final long REPEAT_MS = 2 * 60 * 1000;

    // The same pattern as in ingest.js.
    private static final Pattern WALLET_APP = Pattern.compile("wallet|pay\\b", Pattern.CASE_INSENSITIVE);

    private SamePayment() {}

    /** Whether the app is a wallet or payment app, from its name and package. */
    public static boolean isWalletApp(String label, String pkg) {
        return WALLET_APP.matcher(label + " " + pkg).find();
    }

    /**
     * Identifies one notification, so that it is never recorded twice. "when" is kept by an app
     * that posts a notification again; title and text are only stored as a hash.
     */
    public static String key(String pkg, long when, String title, String text) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256")
                .digest((title + '\n' + text).getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder(pkg).append('|').append(when).append('|');
            for (int i = 0; i < 12; i++) out.append(String.format("%02x", hash[i] & 0xff));
            return out.toString();
        } catch (NoSuchAlgorithmException missing) {
            // Every Java and Android runtime has SHA-256.
            throw new IllegalStateException(missing);
        }
    }

    /**
     * Whether an app is telling about the same payment a second time. Some banks post two
     * notifications for one payment, a short one and one with the exchange rate.
     */
    public static boolean repeats(Set<String> seenFrom, String currency, double amount, String merchant, long at,
            String newPkg, String newCurrency, double newAmount, String newMerchant, long newAt) {
        // Without a shop name there is too little to tell a repeat from a second purchase.
        return !newMerchant.trim().isEmpty() && seenFrom.contains(newPkg) && Math.abs(newAt - at) <= REPEAT_MS
            && currency.equals(newCurrency) && Math.abs(amount - newAmount) < 0.005
            && merchant.trim().equalsIgnoreCase(newMerchant.trim());
    }

    /**
     * Two apps can report one payment in two currencies: the wallet in the shop's currency and the
     * bank in the home currency. The home-currency report is the one whose home value is its own amount.
     * Once a bank has said what it charged, only exactly that amount matches. Beyond ten minutes,
     * only a wallet and one other app are paired.
     *
     * @param seenFrom  apps that have already reported the earlier payment
     * @param home      home-currency value of the earlier payment, NaN when there is no rate
     * @param stated    whether that value is what a bank said it charged, not an estimate
     * @param newHome   the same as home, for the new notification
     * @param newStated the same as stated, for the new notification
     * @param wallet    whether one of the two sides is a wallet app
     */
    public static boolean matches(Set<String> seenFrom, String currency, double amount, double home, boolean stated, long at,
            String newPkg, String newCurrency, double newAmount, double newHome, boolean newStated, long newAt,
            boolean wallet) {
        long gap = Math.abs(newAt - at);
        if (seenFrom.contains(newPkg) || gap > EQUAL_MS) return false;
        if (gap > WINDOW_MS && !(wallet && seenFrom.size() == 1)) return false;
        if (currency.equals(newCurrency)) return Math.abs(amount - newAmount) < 0.005;
        boolean oldIsHome = Math.abs(home - amount) < 0.005;
        boolean newIsHome = Math.abs(newHome - newAmount) < 0.005;
        // Exactly one side must be in the home currency.
        if (oldIsHome == newIsHome) return false;
        double foreign = oldIsHome ? newHome : home;
        double charged = oldIsHome ? amount : newAmount;
        if (oldIsHome ? newStated : stated) return Math.abs(charged - foreign) < 0.005;
        if (gap > WINDOW_MS) return false;
        return foreign > 0 && Math.abs(charged - foreign) <= foreign * TOLERANCE;
    }
}
