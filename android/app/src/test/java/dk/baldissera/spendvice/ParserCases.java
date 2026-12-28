package dk.baldissera.spendvice;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;

/** Shared by the JUnit test and by tests/java/RunParserTests. All merchants are made up or generic. */
public final class ParserCases {

    private ParserCases() {}

    private static final class Case {
        final String title, text, currency, merchant;
        final double amount;
        double dkk;

        Case(String title, String text, double amount, String currency, String merchant) {
            this.title = title;
            this.text = text;
            this.amount = amount;
            this.currency = currency;
            this.merchant = merchant;
        }
    }

    private static final List<Case> CASES = new ArrayList<>();

    private static void buy(String title, String text, double amount, String currency, String merchant) {
        CASES.add(new Case(title, text, amount, currency, merchant));
    }

    /** A purchase where the text also says what was charged in kroner. */
    private static void bank(String title, String text, double amount, String currency, String merchant, double dkk) {
        buy(title, text, amount, currency, merchant);
        CASES.get(CASES.size() - 1).dkk = dkk;
    }

    private static void skip(String title, String text) {
        CASES.add(new Case(title, text, 0, null, null));
    }

    static {
        buy("Netto", "129,00 kr. med Visa •••• 1234", 129, "DKK", "Netto");
        buy("Kaffebaren", "kr. 129,00", 129, "DKK", "Kaffebaren");
        buy("Google Wallet", "DKK 129.00 hos Bageriet Solsikken", 129, "DKK", "Bageriet Solsikken");
        buy("Pressbyrån Malmö", "SEK 1.299,50 med Mastercard ••99", 1299.5, "SEK", "Pressbyrån Malmö");
        buy("MobilePay", "Du har betalt 1 299,00 kr til Cykelsmeden.", 1299, "DKK", "Cykelsmeden");
        buy("Trattoria Luna", "€12.50 with Visa •••• 0001", 12.5, "EUR", "Trattoria Luna");
        buy("Wallet", "12,50 EUR at Gelato Roma", 12.5, "EUR", "Gelato Roma");
        buy("Payment", "You paid $12.34 to Corner Deli.", 12.34, "USD", "Corner Deli");
        buy("Sunset Market", "฿350", 350, "THB", "Sunset Market");
        buy("Køb", "THB 350.00 hos Beach Shop med dit kort", 350, "THB", "Beach Shop");
        buy("Book Nook", "£9.99", 9.99, "GBP", "Book Nook");
        buy("Purchase", "1,299.50 USD at Gadget Barn", 1299.5, "USD", "Gadget Barn");
        buy("Betaling", "350 kr hos Frisøren", 350, "DKK", "Frisøren");
        buy("Nordea", "Kortkøb: DKK 45,00 i Kiosken på Torvet. 28.12", 45, "DKK", "Kiosken på Torvet");
        buy("Lunar", "Du har brugt 1.299 kr. hos Hvidevarehuset, Roskilde", 1299, "DKK", "Hvidevarehuset");
        buy("Netto", "129,00\u00a0kr.", 129, "DKK", "Netto");
        buy("Netto", "1\u202f299,00\u2009kr", 1299, "DKK", "Netto");
        buy("Din bank", "Netto 1234 DKK 45,00", 45, "DKK", "");
        buy("Kort", "Visa 4242 DKK 89,95 hos Fløng Pizza", 89.95, "DKK", "Fløng Pizza");
        buy("Wallet", "129 kr SEK hos Godisboden", 129, "SEK", "Godisboden");
        buy("Wallet", "NOK 89,00 hos Fjellkiosken", 89, "NOK", "Fjellkiosken");
        bank("Wallet", "SEK 200,00 (129,50 kr.)", 200, "SEK", "", 129.5);
        buy("Kiosk", "49,- kr", 49, "DKK", "Kiosk");
        buy("MobilePay", "Betaling på 25 kr. til Loppemarkedet med MobilePay", 25, "DKK", "Loppemarkedet");
        buy("Netto: 45,50 kr.", "Visa •••• 1234", 45.5, "DKK", "");
        buy("Bank", "-45,00 kr. hos Booking.com", 45, "DKK", "Booking.com");
        buy("Payment", "CHF 1'250.00 at Alpine Lodge", 1250, "CHF", "Alpine Lodge");
        buy("Wallet", "JPY 1,500 at Ramen Corner", 1500, "JPY", "Ramen Corner");
        buy("Wallet", "50 kr. hos " + "A".repeat(80), 50, "DKK", "A".repeat(60));

        buy("MobilePay", "Betaling til Streamingtjenesten på 129,00 kr.", 129, "DKK", "Streamingtjenesten");

        bank("Card payment", "You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel", 790, "SEK", "Hotel Eksempel", 530.75);
        bank("Card payment", "You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel\nExchange rate: 0,6718 DKK/SEK\nMarkup over ECB reference rate: 1,01 %",
            790, "SEK", "Hotel Eksempel", 530.75);
        bank("Card payment", "You paid 1 206,61 DKK (1 796,00 SEK) at Spisestedet", 1796, "SEK", "Spisestedet", 1206.61);
        bank("Kortbetaling", "Du har betalt 25,20 DKK (37,50 SEK) hos Supermarked Eksempel K Valutakurs: 0,6718", 37.5, "SEK", "Supermarked Eksempel K", 25.2);
        bank("Payment", "EUR 12,50 (93,30 kr.) at Gelato Roma", 12.5, "EUR", "Gelato Roma", 93.3);
        bank("Card payment", "You paid 45,00 DKK at Kiosken", 45, "DKK", "Kiosken", 0);

        buy("Isboden Eksempel", "92,00 SEK with Lønkonto", 92, "SEK", "Isboden Eksempel");
        buy("ISBODEN - EKSEMPEL AB", "105,00 SEK with Lønkonto", 105, "SEK", "ISBODEN - EKSEMPEL AB");
        skip("Google Wallet", "Verify that it's you to pay");

        skip("MobilePay", "Du har modtaget 100 kr. fra Alex");
        skip("MobilePay", "Alex har sendt dig 100 kr.");
        skip("MobilePay", "Alex anmoder om 75 kr.");
        skip("Netto", "Refundering 45,00 kr.");
        skip("Bank", "Din saldo er 1.234,00 kr.");
        buy("Bank", "Køb 129,00 kr. hos Bageriet. Saldo 4.321,00 kr.", 129, "DKK", "Bageriet");
        skip("Bank", "Betaling afvist: 99 kr hos Spillehallen");
        skip("Bank", "Løn indsat: 30.000,00 kr.");
        skip("Wallet", "Payment of €5.00 declined");
        skip("Revolut", "Sam sent you $20");
        skip("Påmindelse", "Husk at betale 500 kr.");
        skip("Bank", "Indbetaling 200 kr.");
        skip("Bank", "+250,00 kr. fra Alex");
        skip("Netto", "Tak for dit besøg");
        skip("Google Wallet", "Dit kort •••• 1234 er klar");
        skip("Besked", "Vi ses kl. 18.30 ved port 12");
        skip("Wallet", "0,00 kr. hos Testbutikken");
        skip(null, null);
    }

    /** Checks of SamePayment; empty when everything passes. */
    public static List<String> twinFailures() {
        List<String> out = new ArrayList<>();
        Set<String> wallet = Collections.singleton("wallet");
        double none = Double.NaN;
        check(out, "equal amount", true, SamePayment.matches(wallet, "DKK", 45, 45, 0, "bank", "DKK", 45, 45, 60_000));
        check(out, "same app", false, SamePayment.matches(wallet, "DKK", 45, 45, 0, "wallet", "DKK", 45, 45, 60_000));
        check(out, "too late", false, SamePayment.matches(wallet, "DKK", 45, 45, 0, "bank", "DKK", 45, 45, 4 * 3_600_000));
        check(out, "far apart, exact amount", true, SamePayment.matches(wallet, "SEK", 1796, 1206, 0, "bank", "SEK", 1796, 1206, 45 * 60_000));
        check(out, "far apart, estimate", false, SamePayment.matches(wallet, "SEK", 150, 100, 0, "bank", "DKK", 101.4, 101.4, 11 * 60_000));
        check(out, "bank after foreign", true, SamePayment.matches(wallet, "SEK", 150, 100, 0, "bank", "DKK", 101.4, 101.4, 1));
        check(out, "foreign after bank", true, SamePayment.matches(wallet, "DKK", 101.4, 101.4, 0, "bank", "SEK", 150, 100, 1));
        check(out, "outside 6 %", false, SamePayment.matches(wallet, "SEK", 150, 100, 0, "bank", "DKK", 107, 107, 1));
        check(out, "no rate", false, SamePayment.matches(wallet, "SEK", 150, none, 0, "bank", "DKK", 101, 101, 1));
        check(out, "repeat", true, SamePayment.repeats(wallet, "SEK", 790, "Hotel Eksempel", 0, "wallet", "SEK", 790, "hotel eksempel", 1000));
        check(out, "repeat, other shop", false, SamePayment.repeats(wallet, "SEK", 790, "Hotel Eksempel", 0, "wallet", "SEK", 790, "Kiosken", 1000));
        check(out, "repeat, other app", false, SamePayment.repeats(wallet, "SEK", 790, "Hotel Eksempel", 0, "bank", "SEK", 790, "Hotel Eksempel", 1000));
        check(out, "repeat, later", false, SamePayment.repeats(wallet, "SEK", 790, "Hotel Eksempel", 0, "wallet", "SEK", 790, "Hotel Eksempel", 200_000));
        check(out, "repeat, no shop", false, SamePayment.repeats(wallet, "SEK", 790, "", 0, "wallet", "SEK", 790, "", 1000));
        check(out, "two foreign", false, SamePayment.matches(wallet, "SEK", 10, 7, 0, "bank", "NOK", 10, 7, 1));
        return out;
    }

    private static void check(List<String> out, String name, boolean expected, boolean actual) {
        if (expected != actual) out.add("same payment: " + name);
    }

    public static int count() {
        return CASES.size();
    }

    /** One line per failing case; empty when everything passes. */
    public static List<String> failures() {
        List<String> out = new ArrayList<>();
        for (Case c : CASES) {
            PurchaseParser.Parsed p = PurchaseParser.parse(c.title, c.text);
            boolean ok = c.currency == null
                ? p == null
                : p != null && Math.abs(p.amount - c.amount) < 0.0001 && p.currency.equals(c.currency) && p.merchant.equals(c.merchant)
                    && Math.abs(p.dkk - c.dkk) < 0.0001;
            if (!ok) {
                out.add(c.title + " | " + c.text + " -> " + p + " (expected "
                    + (c.currency == null ? "null" : c.amount + " " + c.currency + " '" + c.merchant + "'") + ")");
            }
        }
        return out;
    }
}
