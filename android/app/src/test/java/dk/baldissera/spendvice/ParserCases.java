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
        double charged;
        String home = "DKK";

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

    /** A purchase where the text also says what was charged in the home currency. */
    private static void bank(String title, String text, double amount, String currency, String merchant, double charged) {
        buy(title, text, amount, currency, merchant);
        last().charged = charged;
    }

    private static void skip(String title, String text) {
        CASES.add(new Case(title, text, 0, null, null));
    }

    private static Case last() {
        return CASES.get(CASES.size() - 1);
    }

    private static void buyAt(String home, String title, String text, double amount, String currency, String merchant) {
        buy(title, text, amount, currency, merchant);
        last().home = home;
    }

    private static void bankAt(String home, String title, String text, double amount, String currency, String merchant,
            double charged) {
        bank(title, text, amount, currency, merchant, charged);
        last().home = home;
    }

    private static void skipAt(String home, String title, String text) {
        skip(title, text);
        last().home = home;
    }

    static {
        buy("Netto", "129,00 kr. med Visa •••• 1234", 129, "DKK", "Netto");
        // Words about refunds, returns and credit that do not make a purchase into money back.
        buyAt("USD", "Sample Bank", "You made a $20.00 transaction at Sample Mart. Available credit of $480.00",
            20, "USD", "Sample Mart");
        buyAt("GBP", "Sample Bank", "Purchase of £20.00 at Sample Mart. Remaining credit of £480.00", 20, "GBP", "Sample Mart");
        buyAt("USD", "Sample Bank", "Card purchase $12.50 at Cafe Uno. Annual card credit applies", 12.5, "USD", "Cafe Uno");
        buyAt("SEK", "Banken", "Kortköp 99,00 kr på Sample Livs. Retur från Exempelstad", 99, "SEK", "Sample Livs");
        buy("Eksempel Bank", "Kortkøb 100,00 kr. hos Retur fra Byen", 100, "DKK", "Retur fra Byen");
        buyAt("EUR", "Banque Exemple", "Paiement de 45,00 € chez Assurance Annulation Exemple", 45, "EUR",
            "Assurance Annulation Exemple");
        buyAt("CNY", "示例银行", "支付成功 ¥35.00 示例咖啡 本单返现¥0.50", 35, "CNY", "");
        buyAt("USD", "Sample Bank", "You paid $20.00 at Return of the Example", 20, "USD", "Return of the Example");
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

        // Everything below is an assumed format, written after how such apps usually phrase things.
        // None of it is captured from a real device, apart from the Card payment and Google Wallet shapes above.

        // Two amounts, several home currencies (assumed)
        bankAt("SEK", "Card payment", "You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel", 530.75, "DKK", "Hotel Eksempel", 790);
        bankAt("EUR", "Card payment", "You paid 12,50 EUR (93,30 DKK) at Hotel Eksempel", 93.3, "DKK", "Hotel Eksempel", 12.5);
        bankAt("EUR", "Card payment", "You paid 93,30 DKK (12,50 EUR) at Hotel Eksempel", 93.3, "DKK", "Hotel Eksempel", 12.5);
        bankAt("USD", "Card payment", "You paid $13.20 (€12.00) at Corner Deli", 12, "EUR", "Corner Deli", 13.2);
        bankAt("GBP", "Card payment", "You spent €20.00 (£17.10) at Corner Deli.", 20, "EUR", "Corner Deli", 17.1);
        bankAt("CNY", "Card payment", "You paid 100.00 HKD (¥91.50) at Harbour Tea", 100, "HKD", "Harbour Tea", 91.5);
        bankAt("JPY", "Card payment", "You paid ¥1,520 (US$10.00) at Corner Deli", 10, "USD", "Corner Deli", 1520);
        bank("Card payment", "You paid 790,00 SEK = 530,75 DKK at Hotel Eksempel", 790, "SEK", "Hotel Eksempel", 530.75);
        bank("Card payment", "You paid 790,00 SEK, 530,75 DKK at Hotel Eksempel", 790, "SEK", "Hotel Eksempel", 530.75);
        bank("Card payment", "530,75 DKK, 790,00 SEK", 790, "SEK", "", 530.75);
        bank("Card payment", "You paid 790,00 SEK (≈ 530,75 kr.) at Hotel Eksempel", 790, "SEK", "Hotel Eksempel", 530.75);
        bank("Card payment", "You paid 12.00 USD, 500,00 DKK left", 12, "USD", "", 0);
        bankAt("EUR", "Card payment", "You paid 790,00 SEK (70,00 CHF) at Hotel Eksempel", 790, "SEK", "Hotel Eksempel", 0);
        bankAt("SEK", "Kortbetalning", "Du har betalt 100,00 DKK (148,90 kr) hos Testbutikken", 100, "DKK", "Testbutikken", 148.9);

        // Ambiguous symbols
        buyAt("SEK", "Wallet", "129 kr hos Godisboden", 129, "SEK", "Godisboden");
        buyAt("NOK", "Wallet", "89,00 kr hos Fjellkiosken", 89, "NOK", "Fjellkiosken");
        buyAt("ISK", "Wallet", "1.200 kr hos Testbutikken", 1200, "ISK", "Testbutikken");
        buyAt("USD", "Wallet", "129 kr hos Bageriet", 129, "DKK", "Bageriet");
        buyAt("SEK", "Wallet", "129 DKK hos Bageriet", 129, "DKK", "Bageriet");
        buyAt("CAD", "Wallet", "$12.00 at Maple Diner", 12, "CAD", "Maple Diner");
        buyAt("AUD", "Wallet", "$7.50 at Corner Deli", 7.5, "AUD", "Corner Deli");
        buyAt("EUR", "Wallet", "$7.50 at Corner Deli", 7.5, "USD", "Corner Deli");
        buyAt("CAD", "Payment", "You sent a payment of $12.00 USD to Corner Deli.", 12, "USD", "Corner Deli");
        buyAt("USD", "Wallet", "C$12.00 at Maple Diner", 12, "CAD", "Maple Diner");
        buyAt("CAD", "Wallet", "US$12.00 at Corner Deli", 12, "USD", "Corner Deli");
        buy("Wallet", "A$8.00 at Reef Cafe", 8, "AUD", "Reef Cafe");
        buy("Wallet", "HK$88.00 at Harbour Tea", 88, "HKD", "Harbour Tea");
        buy("Wallet", "NZ$9.90 at Kiwi Kiosk", 9.9, "NZD", "Kiwi Kiosk");
        buy("Wallet", "S$6.00 at Lion Noodles", 6, "SGD", "Lion Noodles");
        buy("Wallet", "R$ 1.234,56 at Loja Exemplo", 1234.56, "BRL", "Loja Exemplo");
        buy("Wallet", "¥1,234 at Ramen Corner", 1234, "JPY", "Ramen Corner");
        buyAt("CNY", "Wallet", "¥12.50 at Lotus Tea", 12.5, "CNY", "Lotus Tea");
        buyAt("CNY", "Wallet", "JP¥1200 at Ramen Corner", 1200, "JPY", "Ramen Corner");
        buy("Wallet", "CN¥30 at Lotus Tea", 30, "CNY", "Lotus Tea");
        buyAt("JPY", "Wallet", "12,345 JPY at Ramen Corner", 12345, "JPY", "Ramen Corner");
        buyAt("JPY", "Wallet", "1,200円 at Ramen Corner", 1200, "JPY", "Ramen Corner");

        // Other currencies and number formats
        buy("Wallet", "45,50 zł at Sklep Testowy", 45.5, "PLN", "Sklep Testowy");
        buy("Wallet", "1 299 Kč at Test Obchod", 1299, "CZK", "Test Obchod");
        buy("Wallet", "4 500 Ft at Teszt Bolt", 4500, "HUF", "Teszt Bolt");
        buy("Wallet", "₹1,23,456.50 at Spice Stall", 123456.5, "INR", "Spice Stall");
        buy("Wallet", "Rs. 250 at Spice Stall", 250, "INR", "Spice Stall");
        buy("Wallet", "₩15,000 at Kimbap House", 15000, "KRW", "Kimbap House");
        buy("Wallet", "₺250,00 at Bazaar Stall", 250, "TRY", "Bazaar Stall");
        buyAt("CHF", "Wallet", "Fr. 12.50 bei Kiosk Muster", 12.5, "CHF", "Kiosk Muster");
        buyAt("CHF", "Wallet", "CHF 1’250.00 bei Hotel Muster", 1250, "CHF", "Hotel Muster");
        buyAt("CHF", "Wallet", "12.– Fr. bei Kiosk Muster", 12, "CHF", "Kiosk Muster");
        buyAt("EUR", "Wallet", "1 234,56 € chez Maison Exemple", 1234.56, "EUR", "Maison Exemple");
        buyAt("USD", "Wallet", "USD 1,234.56 at Gadget Barn", 1234.56, "USD", "Gadget Barn");
        buy("Wallet", "25 euros at Gelato Roma", 25, "EUR", "Gelato Roma");

        // Google Wallet shape: title is the shop, the last words are the user's own name for the account
        buy("Kiosk Eksempel", "45,00 kr. med Lønkonto", 45, "DKK", "Kiosk Eksempel");
        buy("Kiosk Eksempel", "45,00 DKK with Madkonto", 45, "DKK", "Kiosk Eksempel");
        buy("Kiosk Eksempel", "45,00 DKK med Løn", 45, "DKK", "Kiosk Eksempel");
        buy("New Balance Outlet", "499 kr with Salary Account", 499, "DKK", "New Balance Outlet");
        buy("Kortfilm Bio", "90 kr with Visa •••• 1234", 90, "DKK", "Kortfilm Bio");
        buyAt("SEK", "Glassbaren", "55,00 kr with Lönekonto", 55, "SEK", "Glassbaren");
        buyAt("NOK", "Fjellkiosken", "55,00 kr med Lønnskonto", 55, "NOK", "Fjellkiosken");
        buyAt("USD", "Corner Deli", "$4.20 with Refunds & Fun", 4.2, "USD", "Corner Deli");
        buyAt("EUR", "Bäckerei Muster", "4,50 € mit Gehaltskonto", 4.5, "EUR", "Bäckerei Muster");
        buyAt("SEK", "Isboden Eksempel", "92,00 SEK with Lønkonto", 92, "SEK", "Isboden Eksempel");
        skip("Kiosk Eksempel", "45,00 DKK with Visa •••• 1234 declined");
        skipAt("SEK", "Google Wallet", "Use your fingerprint or device passcode to pay from a locked device");
        skipAt("SEK", "Verify that it's you to pay", "Use your fingerprint or device passcode to pay from a locked device");

        // English (assumed)
        buyAt("USD", "Revolut", "💳 Paid $4.50 at Corner Deli", 4.5, "USD", "Corner Deli");
        buyAt("GBP", "Wise", "You spent 12.50 GBP at Book Nook.", 12.5, "GBP", "Book Nook");
        buyAt("EUR", "N26", "You paid €18.20 at Gadget Barn", 18.2, "EUR", "Gadget Barn");
        buyAt("USD", "PayPal", "You paid Corner Deli $9.00 at Corner Deli", 9, "USD", "Corner Deli");
        buyAt("GBP", "Card payment", "£3.20 · Merchant: Tea Trolley · Balance £400.00", 3.2, "GBP", "Tea Trolley");
        buyAt("USD", "Purchase approved", "$25.00 at Gadget Barn. Available balance $100.00", 25, "USD", "Gadget Barn");
        buyAt("USD", "Payment", "You paid $5 at Chez Testeur", 5, "USD", "Chez Testeur");
        skipAt("USD", "Cash App", "Sam sent you $20.00");
        skipAt("USD", "PayPal", "Sam paid you $20.00");
        skipAt("USD", "PayPal", "You received a refund of $5.00 from Corner Deli");
        skipAt("USD", "PayPal", "Sam is requesting $12.00");
        skipAt("GBP", "Bank", "Your payment of £12.00 at Book Nook was rejected");
        skipAt("GBP", "Bank", "Salary credited: £2,500.00");
        skipAt("EUR", "Revolut", "You topped up €100.00");
        skipAt("EUR", "Revolut", "You exchanged €100.00 to SEK");
        skipAt("USD", "Bank", "Balance: $1,204.00");
        skipAt("USD", "Balance", "$1,204.00");
        skipAt("USD", "Bank", "Your available balance is $80.00");
        skipAt("USD", "Bank", "Approve your payment of $80.00 at Gadget Barn");
        skipAt("USD", "Bank", "Your verification code for $80.00 is 123456");
        skipAt("USD", "Bank", "Your payment of $40.00 is due tomorrow");
        skipAt("USD", "Offers", "Save up to $50 this weekend");
        skipAt("USD", "Bank", "You've used 80% of your $500 budget");
        skipAt("USD", "Bank", "+$20.00 from Sam");

        // Danish (assumed)
        buy("Vipps MobilePay", "Du betalte 40 kr. til Loppeboden", 40, "DKK", "Loppeboden");
        buy("Betaling godkendt", "Du har betalt 75,00 kr. hos Cafe Eksempel kl. 12.30", 75, "DKK", "Cafe Eksempel");
        buy("Bank", "Hævet 200,00 kr. i Automaten på Torvet", 200, "DKK", "Automaten på Torvet");
        skip("Bank", "Godkend betaling på 250,00 kr. hos Testbutikken");
        skip("Bank", "Bekræft købet på 99 kr.");
        skip("Bank", "Udbetaling fra Testkassen: 5.000 kr.");
        skip("Bank", "1.000 kr. vil blive trukket i morgen");
        skip("Bank", "Til rådighed: 2.500,00 kr.");
        skip("Bank", "Annulleret køb 45 kr.");

        // Swedish (assumed)
        buyAt("SEK", "Swish", "Du har betalat 120 kr till Loppisboden.", 120, "SEK", "Loppisboden");
        buyAt("SEK", "Kortköp", "89,00 kr hos Fikastugan", 89, "SEK", "Fikastugan");
        buyAt("SEK", "Banken", "Köp 45 kronor på Testhallen", 45, "SEK", "Testhallen");
        skipAt("SEK", "Swish", "Du har fått 200 kr från Alex");
        skipAt("SEK", "Banken", "Lön insatt: 30 000,00 kr");
        skipAt("SEK", "Banken", "Köp nekades: 99 kr hos Testhallen");
        skipAt("SEK", "Banken", "Återbetalning 45 kr");
        skipAt("SEK", "Banken", "Bekräfta betalning på 45 kr");
        skipAt("SEK", "Banken", "Saldo: 1 234,00 kr");

        // Norwegian (assumed)
        buyAt("NOK", "Vipps", "Du har betalt 150 kr til Loppebua", 150, "NOK", "Loppebua");
        buyAt("NOK", "Kortkjøp", "249,90 kr hos Fjellsport Test", 249.9, "NOK", "Fjellsport Test");
        buyAt("NOK", "Banken", "Du har brukt NOK 89,00 hos Kaffebua", 89, "NOK", "Kaffebua");
        skipAt("NOK", "Vipps", "Alex ber om 75 kr");
        skipAt("NOK", "Banken", "Lønn: 30 000,00 kr");
        skipAt("NOK", "Vipps", "Du har mottatt 100 kr");
        skipAt("NOK", "Banken", "Kjøpet på 99 kr ble avvist");
        skipAt("NOK", "Banken", "Refusjon 45 kr");

        // German (assumed)
        buyAt("EUR", "Sparkasse", "Kartenzahlung: 23,45 € bei Bäckerei Muster am 28.12.", 23.45, "EUR", "Bäckerei Muster");
        buyAt("EUR", "PayPal", "Du hast 9,99 € an Spieleladen Muster gesendet", 9.99, "EUR", "Spieleladen Muster");
        buyAt("EUR", "PayPal", "Deine Zahlung an Spieleladen Muster über 9,99 € war erfolgreich", 9.99, "EUR", "Spieleladen Muster");
        buyAt("EUR", "N26", "Du hast 12,00 € bei Café Muster bezahlt", 12, "EUR", "Café Muster");
        buyAt("EUR", "Zahlung", "1.234,56 EUR bei Möbelhaus Muster mit Karte", 1234.56, "EUR", "Möbelhaus Muster");
        skipAt("EUR", "Bank", "Du hast 50,00 € erhalten");
        skipAt("EUR", "Bank", "Gutschrift: 120,00 €");
        skipAt("EUR", "Bank", "Zahlung über 9,99 € abgelehnt");
        skipAt("EUR", "Bank", "Gehalt 3.000,00 €");
        skipAt("EUR", "PayPal", "Alex hat dir 10,00 € gesendet");
        skipAt("EUR", "Bank", "Kontostand: 512,00 €");
        skipAt("EUR", "Bank", "Rückerstattung 5,00 €");

        // Spanish (assumed)
        buyAt("EUR", "Pago", "Has pagado 14,20 € en Panadería Ejemplo", 14.2, "EUR", "Panadería Ejemplo");
        buyAt("EUR", "Banco", "Compra de 30,00 EUR en Tienda Ejemplo con tu tarjeta", 30, "EUR", "Tienda Ejemplo");
        buyAt("MXN", "Banco", "Compra por $250.00 en Tienda Ejemplo", 250, "MXN", "Tienda Ejemplo");
        skipAt("EUR", "Banco", "Has recibido 20,00 €");
        skipAt("EUR", "Banco", "Pago rechazado de 14,20 €");
        skipAt("EUR", "Banco", "Devolución de 5,00 €");
        skipAt("EUR", "Banco", "Saldo disponible: 800,00 €");
        skipAt("EUR", "Banco", "Alex te ha enviado 10,00 €");
        skipAt("EUR", "Banco", "Nómina 1.800,00 €");

        // French (assumed)
        buyAt("EUR", "Paiement", "Paiement de 8,40 € chez Boulangerie Exemple", 8.4, "EUR", "Boulangerie Exemple");
        buyAt("EUR", "Banque", "Achat de 19,90 € à Librairie Exemple le 28/12", 19.9, "EUR", "Librairie Exemple");
        buyAt("EUR", "Café Exemple", "3,50 € avec Visa •••• 1234", 3.5, "EUR", "Café Exemple");
        skipAt("EUR", "Banque", "Vous avez reçu 25,00 €");
        skipAt("EUR", "Banque", "Paiement refusé : 8,40 €");
        skipAt("EUR", "Banque", "Remboursement de 8,40 €");
        skipAt("EUR", "Banque", "Solde : 640,00 €");
        skipAt("EUR", "Banque", "Alex vous a envoyé 10,00 €");

        // Chinese (assumed)
        buyAt("CNY", "支付宝", "你在示例咖啡店消费12.50元", 12.5, "CNY", "示例咖啡店");
        buyAt("CNY", "微信支付", "付款金额￥35.00, 收款方：示例超市", 35, "CNY", "示例超市");
        buyAt("CNY", "微信支付", "向示例书店付款¥48.00", 48, "CNY", "示例书店");
        buyAt("CNY", "支付成功", "¥9.90 商户名称：示例面馆", 9.9, "CNY", "示例面馆");
        buyAt("CNY", "交易提醒", "您尾号1234的储蓄卡支出人民币1,280.00元, 余额5,000.00元", 1280, "CNY", "");
        buyAt("CNY", "示例茶馆", "使用余额宝支付18元", 18, "CNY", "示例茶馆");
        buy("支付宝", "支付成功 100日元", 100, "JPY", "");
        bank("支付宝", "付款50.00元（约45.20 DKK）", 50, "CNY", "", 45.2);
        skipAt("CNY", "支付宝", "收到转账100.00元");
        skipAt("CNY", "微信支付", "退款到账￥35.00");
        skipAt("CNY", "支付宝", "支付失败 12.50元");
        skipAt("CNY", "银行", "工资入账人民币8,000.00元");
        skipAt("CNY", "银行", "账户余额：5,000.00元");
        skipAt("CNY", "银行", "验证码123456, 用于支付100元");

        // A missing home currency means DKK
        bankAt(null, "Card payment", "You paid 49 kr (7,00 EUR) at Corner Deli", 7, "EUR", "Corner Deli", 49);
        bankAt("", "Card payment", "You paid 49 kr (7,00 EUR) at Corner Deli", 7, "EUR", "Corner Deli", 49);
        bankAt("sek", "Card payment", "You paid 49 kr (7,00 EUR) at Corner Deli", 7, "EUR", "Corner Deli", 49);

        // Titles and texts that look like something else (assumed)
        buy("Gate 1 Euro Store", "45,00 DKK with Madkonto", 45, "DKK", "Gate 1 Euro Store");
        buyAt("EUR", "Zahlung", "Fr. 28.12. Kartenzahlung 12,00 € bei Kiosk Muster", 12, "EUR", "Kiosk Muster");
        buy("Bank", "Køb 45 kr. i Byens Kiosk på Havnen", 45, "DKK", "Byens Kiosk på Havnen");
        buyAt("SEK", "Banken", "Köp 45 kr på Testhallen", 45, "SEK", "Testhallen");
        skip("Bank", "1 EUR = 7,46 DKK");
    }

    static {
        // Money coming in and payment codes. Assumed formats, not captured from real devices.
        skip("MobilePay", "Peter har betalt dig 200 kr.");
        skip("MobilePay", "Peter har lige betalt 200 kr. til dig");
        skip("MobilePay", "200 kr. fra Peter");
        skip("200 kr. fra Peter", "MobilePay");
        skip("MobilePay", "Din kode til betaling af 500 kr er 123456");
        skip("Bank", "Koden til betaling af 500 kr er 123456. Din sms-kode udløber snart");
        skipAt("SEK", "Swish", "Anna har swishat 200 kr till dig");
        skipAt("SEK", "Swish", "200 kr till dig från Anna");
        skipAt("SEK", "Swish", "Anna har betalat dig 200 kr");
        skipAt("SEK", "Banken", "200 kr från Anna Exempel");
        skipAt("NOK", "Vipps", "Ola har vippset deg 200 kr");
        skipAt("NOK", "Vipps", "Ola har vippset 200 kr til deg");
        skipAt("USD", "PayPal", "Sam paid $20.00 to you");
        skipAt("USD", "Cash App", "$20.00 from Sam");
        skipAt("GBP", "Bank", "Your code for the £25.00 payment is 123456");
        skipAt("GBP", "Bank", "Use your code 123456 to pay £25.00 at Gadget Barn");
        skipAt("EUR", "Bank", "Alex hat dir 10,00 € überwiesen");

        // Purchases that look a little like the above (assumed)
        buy("MobilePay", "Du har betalt 200 kr. til Digitalbutikken", 200, "DKK", "Digitalbutikken");
        buy("Bank", "Du har betalt 45 kr. hos Kiosken. Kvittering sendt til dig", 45, "DKK", "Kiosken");
        buy("Bank", "45,00 kr. fra din konto hos Bageriet", 45, "DKK", "Bageriet");
        buyAt("USD", "Payment", "$9.00 from your card at Corner Deli", 9, "USD", "Corner Deli");
    }

    /** Checks of SamePayment; empty when everything passes. */
    public static List<String> twinFailures() {
        List<String> out = new ArrayList<>();
        Set<String> wallet = Collections.singleton("wallet");
        double none = Double.NaN;
        check(out, "equal amount", true, SamePayment.matches(wallet, "DKK", 45, 45, false, 0, "bank", "DKK", 45, 45, false, 60_000, true));
        check(out, "same app", false, SamePayment.matches(wallet, "DKK", 45, 45, false, 0, "wallet", "DKK", 45, 45, false, 60_000, true));
        check(out, "too late", false, SamePayment.matches(wallet, "DKK", 45, 45, false, 0, "bank", "DKK", 45, 45, false, 4 * 3_600_000, true));
        check(out, "far apart, exact amount", true, SamePayment.matches(wallet, "SEK", 1796, 1206, false, 0, "bank", "SEK", 1796, 1206, false, 45 * 60_000, true));
        check(out, "far apart, estimate", false, SamePayment.matches(wallet, "SEK", 150, 100, false, 0, "bank", "DKK", 101.4, 101.4, false, 11 * 60_000, true));
        check(out, "bank after foreign", true, SamePayment.matches(wallet, "SEK", 150, 100, false, 0, "bank", "DKK", 101.4, 101.4, false, 1, true));
        check(out, "foreign after bank", true, SamePayment.matches(wallet, "DKK", 101.4, 101.4, false, 0, "bank", "SEK", 150, 100, false, 1, true));
        check(out, "outside 6 %", false, SamePayment.matches(wallet, "SEK", 150, 100, false, 0, "bank", "DKK", 107, 107, false, 1, true));
        check(out, "no rate", false, SamePayment.matches(wallet, "SEK", 150, none, false, 0, "bank", "DKK", 101, 101, false, 1, true));
        check(out, "repeat", true, SamePayment.repeats(wallet, "SEK", 790, "Hotel Eksempel", 0, "wallet", "SEK", 790, "hotel eksempel", 1000));
        check(out, "repeat, other shop", false, SamePayment.repeats(wallet, "SEK", 790, "Hotel Eksempel", 0, "wallet", "SEK", 790, "Kiosken", 1000));
        check(out, "repeat, other app", false, SamePayment.repeats(wallet, "SEK", 790, "Hotel Eksempel", 0, "bank", "SEK", 790, "Hotel Eksempel", 1000));
        check(out, "repeat, later", false, SamePayment.repeats(wallet, "SEK", 790, "Hotel Eksempel", 0, "wallet", "SEK", 790, "Hotel Eksempel", 200_000));
        check(out, "repeat, no shop", false, SamePayment.repeats(wallet, "SEK", 790, "", 0, "wallet", "SEK", 790, "", 1000));
        check(out, "two foreign", false, SamePayment.matches(wallet, "SEK", 10, 7, false, 0, "bank", "NOK", 10, 7, false, 1, true));
        // Home currencies other than DKK: the report in the home currency is the one worth its own amount.
        check(out, "SEK home, bank after foreign", true, SamePayment.matches(wallet, "DKK", 100, 149, false, 0, "bank", "SEK", 150, 150, false, 1, true));
        check(out, "USD home, foreign after bank", true, SamePayment.matches(wallet, "USD", 11, 11, false, 0, "bank", "EUR", 10, 10.9, false, 1, true));
        check(out, "CNY home, outside 6 %", false, SamePayment.matches(wallet, "HKD", 100, 91, false, 0, "bank", "CNY", 99, 99, false, 1, true));
        check(out, "EUR home, two foreign", false, SamePayment.matches(wallet, "SEK", 150, 13, false, 0, "bank", "DKK", 101, 13.5, false, 1, true));
        // Item 7: once a bank has said what it charged, only that amount matches.
        check(out, "stated, exact", true, SamePayment.matches(wallet, "SEK", 150, 101.4, true, 0, "bank", "DKK", 101.4, 101.4, false, 1, true));
        check(out, "stated, close", false, SamePayment.matches(wallet, "SEK", 150, 101.4, true, 0, "bank", "DKK", 102, 102, false, 1, true));
        check(out, "stated second, exact", true, SamePayment.matches(wallet, "DKK", 101.4, 101.4, false, 0, "bank", "SEK", 150, 101.4, true, 1, true));
        check(out, "stated second, close", false, SamePayment.matches(wallet, "DKK", 102, 102, false, 0, "bank", "SEK", 150, 101.4, true, 1, true));
        check(out, "stated, exact, later", true, SamePayment.matches(wallet, "SEK", 150, 101.4, true, 0, "bank", "DKK", 101.4, 101.4, false, 45 * 60_000, true));
        // Item 8: beyond ten minutes a wallet must be on one side.
        check(out, "two banks, ten minutes", true, SamePayment.matches(wallet, "DKK", 45, 45, false, 0, "bank", "DKK", 45, 45, false, 10 * 60_000, false));
        check(out, "two banks, later", false, SamePayment.matches(wallet, "DKK", 45, 45, false, 0, "bank", "DKK", 45, 45, false, 11 * 60_000, false));
        check(out, "already two apps, later", false, SamePayment.matches(new java.util.HashSet<>(java.util.Arrays.asList("a", "b")),
            "DKK", 45, 45, false, 0, "bank", "DKK", 45, 45, false, 45 * 60_000, true));
        check(out, "wallet by name", true, SamePayment.isWalletApp("Google Wallet", "com.example.a"));
        check(out, "payment app", true, SamePayment.isWalletApp("MobilePay", "dk.example.mobilepay"));
        check(out, "bank is no wallet", false, SamePayment.isWalletApp("Eksempel Bank", "com.example.bank"));
        check(out, "PayPal is no wallet", false, SamePayment.isWalletApp("PayPal", "com.example.paypal"));
        // Item 4: one notification, one key.
        String key = SamePayment.key("bank", 5, "Corner Deli", "45 kr");
        check(out, "key, same", true, key.equals(SamePayment.key("bank", 5, "Corner Deli", "45 kr")));
        check(out, "key, other time", false, key.equals(SamePayment.key("bank", 6, "Corner Deli", "45 kr")));
        check(out, "key, other text", false, key.equals(SamePayment.key("bank", 5, "Corner Deli", "46 kr")));
        check(out, "key, other app", false, key.equals(SamePayment.key("shop", 5, "Corner Deli", "45 kr")));
        check(out, "key holds no text", false, key.contains("Deli"));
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
            PurchaseParser.Parsed p = PurchaseParser.parse(c.title, c.text, c.home);
            boolean ok = c.currency == null
                ? p == null
                : p != null && Math.abs(p.amount - c.amount) < 0.0001 && p.currency.equals(c.currency) && p.merchant.equals(c.merchant)
                    && Math.abs(p.home - c.charged) < 0.0001;
            if (!ok) {
                out.add("[" + c.home + "] " + c.title + " | " + c.text + " -> " + p + " (expected "
                    + (c.currency == null ? "null" : c.amount + " " + c.currency + " '" + c.merchant + "' home " + c.charged) + ")");
            }
        }
        return out;
    }
}
