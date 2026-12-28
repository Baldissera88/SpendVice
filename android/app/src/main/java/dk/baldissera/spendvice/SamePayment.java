package dk.baldissera.spendvice;

import java.util.Set;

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

    private SamePayment() {}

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
     * @param seenFrom apps that have already reported the earlier payment
     * @param dkk      kroner value of the earlier payment, NaN when there is no rate
     * @param newDkk   the same for the new notification
     */
    public static boolean matches(Set<String> seenFrom, String currency, double amount, double dkk, long at,
            String newPkg, String newCurrency, double newAmount, double newDkk, long newAt) {
        long gap = Math.abs(newAt - at);
        if (seenFrom.contains(newPkg) || gap > EQUAL_MS) return false;
        if (currency.equals(newCurrency)) return Math.abs(amount - newAmount) < 0.005;
        if (gap > WINDOW_MS) return false;
        if (!"DKK".equals(currency) && !"DKK".equals(newCurrency)) return false;
        double estimate = "DKK".equals(currency) ? newDkk : dkk;
        double charged = "DKK".equals(currency) ? amount : newAmount;
        return estimate > 0 && Math.abs(charged - estimate) <= estimate * TOLERANCE;
    }
}
