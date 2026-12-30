package dk.baldissera.spendvice;

import java.util.ArrayList;
import java.util.List;

/**
 * Cases for Refunds, shared by the JUnit test and by tests/java/RunRefundTests. All names are made up.
 * The wordings are assumed formats: none is copied from a real bank or payment app, so they should be
 * checked against real notifications and the list extended. Every case also checks that the
 * notification is not read as a purchase.
 */
public final class RefundCases {

    private RefundCases() {}

    private static int total;

    public static int count() {
        return total;
    }

    /** One line per failing case; empty when everything passes. */
    public static List<String> failures() {
        total = 0;
        List<String> out = new ArrayList<>();
        english(out);
        nordic(out);
        continental(out);
        chinese(out);
        withPurchaseWords(out);
        negatives(out);
        periodAfterShop(out);
        check(out, "a purchase is no refund", Refunds.parse("Eksempel Bank", "You paid 45 kr at Corner Deli", "DKK") == null);
        check(out, "a wallet account called Refunds is no refund",
            Refunds.parse("Corner Deli", "$4.20 with Refunds & Fun", "USD") == null);
        check(out, "null input", Refunds.parse(null, null, null) == null);
        check(out, "very long input",
            Refunds.parse("Refund", new String(new char[100_000]).replace('\0', 'a'), "DKK") == null);
        return out;
    }

    private static void english(List<String> out) {
        is(out, "DKK", "Eksempel Bank", "Refund of 45,00 kr. from Corner Deli", 45, "DKK", "Corner Deli");
        is(out, "USD", "PayPal", "You received a refund of $5.00 from Corner Deli", 5, "USD", "Corner Deli");
        is(out, "GBP", "Corner Deli", "Refunded £12.50 to your card", 12.5, "GBP", "Corner Deli");
        is(out, "USD", "Card refund", "$20.00 refunded by Sample Store. Merchant: Sample Store", 20, "USD", "Sample Store");
        is(out, "EUR", "Bank", "Reversal: €9.99 at Sample Cinema", 9.99, "EUR", "Sample Cinema");
        is(out, "GBP", "Bank", "A payment of £30.00 from Sample Shoes has been reversed", 30, "GBP", "Sample Shoes");
        is(out, "USD", "Bank", "Credit of $14.00 from Sample Books", 14, "USD", "Sample Books");
        is(out, "USD", "Bank", "Return: $8.25 at Sample Market", 8.25, "USD", "Sample Market");
        is(out, "GBP", "Sample Outlet", "£18.00 has been returned to your account", 18, "GBP", "Sample Outlet");
        is(out, "USD", "Sample Store", "+$3.50 money back", 3.5, "USD", "Sample Store");
        is(out, "DKK", "Sample Store", "Refund +DKK 99.00", 99, "DKK", "Sample Store");
        is(out, "EUR", "Bank", "Card credit 25.00 EUR from Sample Hotel", 25, "EUR", "Sample Hotel");
        is(out, "USD", "Bank", "Sample Gym refunded you $40.00", 40, "USD", "Sample Gym");
        is(out, "DKK", "Bank", "Refund 100 SEK (68,50 DKK) from Sample Kiosk", 100, "SEK", "Sample Kiosk");
        check(out, "the home amount of a foreign refund",
            Refunds.parse("Bank", "Refund 100 SEK (68,50 DKK) from Sample Kiosk", "DKK").home == 68.5);
    }

    private static void nordic(List<String> out) {
        // Danish
        is(out, "DKK", "Netto", "Refundering 45,00 kr.", 45, "DKK", "Netto");
        is(out, "DKK", "Eksempel Bank", "Refusion på 129,95 kr. fra Sample Sko", 129.95, "DKK", "Sample Sko");
        is(out, "DKK", "Eksempel Bank", "Du har fået penge retur: 50 kr. fra Sample Bio", 50, "DKK", "Sample Bio");
        is(out, "DKK", "Sample Butik", "200 kr. er tilbageført til dit kort", 200, "DKK", "Sample Butik");
        is(out, "DKK", "MobilePay", "Sample Butik har refunderet 75 kr.", 75, "DKK", "Sample Butik");
        is(out, "DKK", "Eksempel Bank", "Retur: 45,00 kr. hos Sample Marked", 45, "DKK", "Sample Marked");
        is(out, "DKK", "Eksempel Bank", "Tilbagebetaling af 1.250,00 kr. fra Sample Rejser", 1250, "DKK", "Sample Rejser");
        // Swedish
        is(out, "SEK", "Banken", "Återbetalning 45 kr", 45, "SEK", "");
        is(out, "SEK", "Sample Butik", "Du har fått en återbetalning på 99 kr", 99, "SEK", "Sample Butik");
        is(out, "SEK", "Banken", "Köpet är återfört: 120 kr från Sample Sport", 120, "SEK", "Sample Sport");
        is(out, "SEK", "Banken", "Pengar tillbaka 60 kr hos Sample Bok", 60, "SEK", "Sample Bok");
        // Norwegian
        is(out, "NOK", "Banken", "Refusjon 45 kr", 45, "NOK", "");
        is(out, "NOK", "Banken", "Tilbakebetaling på 300 kr fra Sample Reiser", 300, "NOK", "Sample Reiser");
        is(out, "NOK", "Sample Kafe", "58 kr er tilbakeført", 58, "NOK", "Sample Kafe");
        is(out, "NOK", "Banken", "Kjøpet på 89 kr hos Sample Frukt er reversert", 89, "NOK", "Sample Frukt");
    }

    private static void continental(List<String> out) {
        // German
        is(out, "EUR", "Bank", "Rückerstattung 5,00 € von Sample Markt", 5, "EUR", "Sample Markt");
        is(out, "EUR", "Sample Laden", "Erstattung: 19,99 €", 19.99, "EUR", "Sample Laden");
        is(out, "EUR", "Bank", "Gutschrift auf deine Karte: 12,00 € bei Sample Kino", 12, "EUR", "Sample Kino");
        is(out, "EUR", "Bank", "Rückbuchung über 40,00 € von Sample Reisen", 40, "EUR", "Sample Reisen");
        is(out, "EUR", "Bank", "Du hast 7,50 € Geld zurück von Sample Café", 7.5, "EUR", "Sample Café");
        // Spanish
        is(out, "EUR", "Banco", "Devolución de 5,00 € en Sample Tienda", 5, "EUR", "");
        is(out, "EUR", "Banco", "Reembolso de 23,40 € de Tienda Ejemplo", 23.4, "EUR", "Tienda Ejemplo");
        is(out, "EUR", "Banco", "Devolución de compra en Cine Ejemplo: 9,00 €", 9, "EUR", "Cine Ejemplo");
        is(out, "EUR", "Tienda Ejemplo", "Te hemos devuelto 14,00 €", 14, "EUR", "Tienda Ejemplo");
        // French
        is(out, "EUR", "Banque", "Remboursement de 8,40 € de Boulangerie Exemple", 8.4, "EUR", "Boulangerie Exemple");
        is(out, "EUR", "Magasin Exemple", "Vous avez été remboursé de 30,00 €", 30, "EUR", "Magasin Exemple");
        is(out, "EUR", "Banque", "Annulation de paiement : 15,00 € chez Cinéma Exemple", 15, "EUR", "Cinéma Exemple");
    }

    private static void chinese(List<String> out) {
        is(out, "CNY", "微信支付", "退款到账￥35.00", 35, "CNY", "");
        is(out, "CNY", "支付宝", "退款成功 ¥12.50 商户:示例超市", 12.5, "CNY", "示例超市");
        is(out, "CNY", "示例书店", "交易撤销 CNY 48.00", 48, "CNY", "示例书店");
        is(out, "CNY", "示例银行", "您尾号1234的卡冲正人民币20.00元", 20, "CNY", "");
    }

    /** Money back that is told with the words of the purchase it pays back. */
    private static void withPurchaseWords(List<String> out) {
        is(out, "USD", "Bank", "Reversal of your $12.00 purchase at Sample Store", 12, "USD", "Sample Store");
        is(out, "USD", "Bank", "Your transaction of $12.00 at Sample Store has been voided", 12, "USD", "Sample Store");
        is(out, "USD", "Bank", "Transaction voided: $12.00 at Sample Store", 12, "USD", "Sample Store");
        is(out, "USD", "Bank", "Return of $12.00 processed for your purchase at Sample Store", 12, "USD", "Sample Store");
        is(out, "USD", "Bank", "$12.00 from Sample Store has been returned to your card", 12, "USD", "Sample Store");
        is(out, "NOK", "Banken", "Ditt kortkjøp på 89 kr er tilbakeført", 89, "NOK", "");
        is(out, "DKK", "Banken", "Kortkøb på 89 kr. er returneret", 89, "DKK", "");
        is(out, "EUR", "Bank", "Zahlung von 9,00 € an Sample Markt wurde zurückgebucht", 9, "EUR", "");
        is(out, "EUR", "Banco", "Anulación de compra: 9,00 € en Tienda Ejemplo", 9, "EUR", "");
    }

    /** The shop reads as it does for the purchase it pays back. */
    private static void periodAfterShop(List<String> out) {
        is(out, "DKK", "Bank", "Refund of 45,00 DKK from Eksempel Marked today", 45, "DKK", "Eksempel Marked");
        is(out, "GBP", "Bank", "Refund of £12.00 from Sampleco this week", 12, "GBP", "Sampleco");
        is(out, "DKK", "Eksempel Bank", "Refundering på 45 kr. fra Eksempel Marked i dag", 45, "DKK", "Eksempel Marked");
        is(out, "SEK", "Banken", "Återbetalning 45 kr från Exempel Butik idag", 45, "SEK", "Exempel Butik");
        is(out, "NOK", "Banken", "Refusjon på 45 kr fra Eksempel Butikk i dag", 45, "NOK", "Eksempel Butikk");
        is(out, "EUR", "Bank", "Rückerstattung von 9,00 € von Beispiel Laden heute", 9, "EUR", "Beispiel Laden");
        is(out, "EUR", "Banco", "Reembolso de 9,00 € de Tienda Ejemplo hoy", 9, "EUR", "Tienda Ejemplo");
        is(out, "EUR", "Banque", "Remboursement de 9,00 € de Boutique Exemple aujourd'hui", 9, "EUR", "Boutique Exemple");
        is(out, "CNY", "示例银行", "退款45.00元 商户: 示例商店今天", 45, "CNY", "示例商店今天");
        is(out, "DKK", "Bank", "Refund of 45,00 DKK from bar today", 45, "DKK", "bar today");
    }

    private static void negatives(List<String> out) {
        // Money a person sends
        no(out, "MobilePay", "Peter har betalt dig 200 kr.");
        no(out, "MobilePay", "Peter har sendt dig 50 kr. \"Refusion for pizza\"");
        no(out, "MobilePay", "Du har modtaget 200 kr. fra Peter");
        no(out, "MobilePay", "Peter har betalt dig tilbage: 80 kr.");
        no(out, "Swish", "Anna har skickat 100 kr till dig. Återbetalning för lunch");
        no(out, "Vipps", "Ola har sendt deg 150 kr");
        no(out, "Venmo", "Sam paid you $20.00 refund for tickets");
        no(out, "Bizum", "Ana te ha enviado 10,00 € reembolso cena");
        no(out, "PayPal", "Max hat dir 30,00 € gesendet: Erstattung");
        no(out, "Lydia", "Léa vous a envoyé 12,00 € remboursement resto");
        // Salary, deposits and other money in
        no(out, "Bank", "Salary credited: £2,500.00");
        no(out, "Eksempel Bank", "Løn indsat: 25.000,00 kr.");
        no(out, "Eksempel Bank", "Indbetaling 500 kr. på din konto");
        no(out, "Bank", "Your account has been credited with $900.00");
        no(out, "Bank", "Gutschrift: 120,00 €");
        no(out, "Bank", "Deposit of $50.00 received");
        no(out, "Skat", "Skattestyrelsen: refusion 4.200 kr.");
        no(out, "Bank", "Tax refund of £120.00 paid into your account");
        no(out, "Work", "Expense reimbursement €45.00");
        // Offers
        no(out, "Bank", "You earned $2.00 cashback refund bonus");
        no(out, "Sample Store", "Get a refund of up to $50.00 if the price drops");
        no(out, "Sample Store", "You could claim a refund of £20.00");
        no(out, "支付宝", "返现¥5.00已到账");
        // Asked for, pending, later or refused
        no(out, "Sample Store", "Refund requested: $15.00");
        no(out, "Sample Store", "Your refund of $15.00 is pending");
        no(out, "Sample Store", "Your $15.00 will be refunded within 5 days");
        no(out, "Sample Store", "A refund of $15.00 is on its way");
        no(out, "Bank", "Refund of $15.00 declined");
        no(out, "Sample Butik", "Din refundering på 45 kr. behandles");
        no(out, "Sample Butik", "45 kr. bliver refunderet til dit kort");
        no(out, "Sample Butik", "Anmodning om refusion på 45 kr. modtaget");
        no(out, "Sample Butik", "Din återbetalning på 99 kr är på väg");
        no(out, "Sample Butikk", "99 kr refunderes innen 3 dager");
        no(out, "Sample Laden", "Deine Erstattung von 5,00 € wird bearbeitet");
        no(out, "Tienda Ejemplo", "Tu reembolso de 5,00 € está pendiente");
        no(out, "Magasin Exemple", "Demande de remboursement de 5,00 € reçue");
        no(out, "支付宝", "退款申请已提交 ¥20.00");
        no(out, "微信支付", "退款处理中 ￥35.00");
        // Nothing to take back
        no(out, "Sample Store", "Your refund has been issued");
        no(out, "Bank", "Refunds are now easier in the app");
        no(out, "Bank", "Payment of 45 kr declined");
    }

    private static void is(List<String> out, String home, String title, String text, double amount, String currency,
            String merchant) {
        Refunds.Refund r = Refunds.parse(title, text, home);
        check(out, title + " / " + text + " -> " + r, r != null && Math.abs(r.amount - amount) < 0.001
            && r.currency.equals(currency) && r.merchant.equals(merchant));
        PurchaseParser.Parsed p = PurchaseParser.parse(title, text, home);
        check(out, "read as a purchase: " + text + " -> " + p, p == null);
    }

    private static void no(List<String> out, String title, String text) {
        Refunds.Refund r = Refunds.parse(title, text, "DKK");
        check(out, "no refund: " + title + " / " + text + " -> " + r, r == null);
        PurchaseParser.Parsed p = PurchaseParser.parse(title, text, "DKK");
        check(out, "no purchase: " + title + " / " + text + " -> " + p, p == null);
    }

    private static void check(List<String> out, String name, boolean ok) {
        total++;
        if (!ok) out.add(name);
    }
}
