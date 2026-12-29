package dk.baldissera.spendvice;

import java.util.ArrayList;
import java.util.List;

/**
 * Cases for Withdrawals, shared by the JUnit test and by tests/java/RunWithdrawalTests.
 * The notification texts are assumed formats, not copies of any bank's. All names are made up.
 */
public final class WithdrawalCases {

    private WithdrawalCases() {}

    private static int total;

    public static int count() {
        return total;
    }

    /**
     * Home currency, title, text and what is read: "amount currency fee 'place'[ = home]", or null
     * for a text that is left to PurchaseParser and Refunds.
     */
    private static final String[][] CASES = {
        // English (assumed formats)
        {"DKK", "Eksempel Bank", "Cash withdrawal of 500 kr.", "500.0 DKK fee 0.0 ''"},
        {"USD", "Sample Bank", "ATM withdrawal: $60.00 at Sample Station", "60.0 USD fee 0.0 'Sample Station'"},
        {"GBP", "Sample Bank", "You withdrew £40.00", "40.0 GBP fee 0.0 ''"},
        {"EUR", "Card", "You've withdrawn €50 at an ATM", "50.0 EUR fee 0.0 ''"},
        {"DKK", "Sample Card", "Withdrawal of 1.000 SEK at ATM Sample Bank", "1000.0 SEK fee 0.0 'ATM Sample Bank'"},
        {"DKK", "Cash withdrawal", "300,00 kr.", "300.0 DKK fee 0.0 ''"},
        {"USD", "ATM", "$100.00", "100.0 USD fee 0.0 ''"},
        {"USD", "Sample Bank", "Withdrawal: $80.00", "80.0 USD fee 0.0 ''"},
        {"EUR", "Sample Bank", "Card payment: 200 SEK at ATM 4411", "200.0 SEK fee 0.0 'ATM 4411'"},
        {"DKK", "Sample Card", "Cash withdrawal 500 SEK (340,00 kr.)", "500.0 SEK fee 0.0 '' = 340.0 home"},
        {"DKK", "Sample Card", "You withdrew 340,00 DKK (500,00 SEK) at Sample ATM", "500.0 SEK fee 0.0 'Sample ATM' = 340.0 home"},
        {"DKK", "Sample Card", "ATM withdrawal 2000 THB. Fee 220 THB.", "2000.0 THB fee 220.0 ''"},
        {"GBP", "Sample Bank", "ATM withdrawal £20.00, fee £1.75", "20.0 GBP fee 1.75 ''"},
        {"USD", "Sample Bank", "ATM withdrawal of $103.00 including a fee of $3.00", "100.0 USD fee 3.0 ''"},
        {"USD", "Sample Bank", "ATM withdrawal $60. $2.50 ATM fee.", "60.0 USD fee 2.5 ''"},
        {"DKK", "Sample Card", "ATM withdrawal 500 SEK (340,00 DKK). ATM fee: 30,00 DKK", "500.0 SEK fee 44.12 '' = 340.0 home"},
        {"DKK", "Sample Card", "ATM withdrawal 100 EUR. ATM fee 30 kr.", "100.0 EUR fee 0.0 ''"},
        {"GBP", "Sample Bank", "Balance: £250.00. Cash withdrawal £30.00", "30.0 GBP fee 0.0 ''"},
        {"GBP", "Sample Bank", "Cash withdrawal £30.00. Available balance £250.00", "30.0 GBP fee 0.0 ''"},
        {"EUR", "Sample Bank", "Cash withdrawn: €70 in Sample Town", "70.0 EUR fee 0.0 'Sample Town'"},

        {"EUR", "Sample Bank", "ATM withdrawal €50. Remaining daily limit: €450", "50.0 EUR fee 0.0 ''"},

        // Danish (assumed formats)
        {"DKK", "Bank", "Hævet 200,00 kr. i Automaten på Torvet", "200.0 DKK fee 0.0 'Automaten på Torvet'"},
        {"DKK", "Eksempelbanken", "Kontanthævning 500,00 kr. Saldo 4.321,00 kr.", "500.0 DKK fee 0.0 ''"},
        {"DKK", "Eksempelbanken", "Kontant hævning: DKK 1.000,00", "1000.0 DKK fee 0.0 ''"},
        {"DKK", "Eksempelbanken", "Du har hævet 400 kr.", "400.0 DKK fee 0.0 ''"},
        {"DKK", "Eksempelbanken", "Hævet kontant 600 kr. hos Kiosken Eksempel", "600.0 DKK fee 0.0 'Kiosken Eksempel'"},
        {"DKK", "Hævning", "300,00 kr.", "300.0 DKK fee 0.0 ''"},
        {"DKK", "Nordbank", "Hævning i hæveautomat 250 kr. Gebyr 6 kr.", "250.0 DKK fee 6.0 ''"},
        {"DKK", "Eksempelbanken", "Du har hævet 2.000 SEK (1.350,00 kr.) i en automat. Hævegebyr: 30,00 kr.", "2000.0 SEK fee 44.44 '' = 1350.0 home"},
        {"DKK", "Eksempelbanken", "Hævet 100 EUR i pengeautomat", "100.0 EUR fee 0.0 ''"},
        {"DKK", "Kort", "Kortkøb: 500,00 kr. hos Bankomat 1203", "500.0 DKK fee 0.0 'Bankomat 1203'"},

        // Swedish (assumed formats)
        {"SEK", "Exempelbanken", "Kontantuttag 500 kr", "500.0 SEK fee 0.0 ''"},
        {"SEK", "Exempelbanken", "Uttag i bankomat 400,00 kr. Avgift 25 kr", "400.0 SEK fee 25.0 ''"},
        {"SEK", "Exempelbanken", "Du har tagit ut 300 kr", "300.0 SEK fee 0.0 ''"},
        {"DKK", "Exempelbanken", "Uttag 600 SEK (408,00 DKK) i uttagsautomat", "600.0 SEK fee 0.0 '' = 408.0 home"},
        {"SEK", "Uttag", "200 kr", "200.0 SEK fee 0.0 ''"},

        // Norwegian (assumed formats)
        {"NOK", "Eksempelbanken", "Kontantuttak kr 500,00", "500.0 NOK fee 0.0 ''"},
        {"NOK", "Eksempelbanken", "Uttak i minibank 800 kr. Uttaksgebyr 7 kr", "800.0 NOK fee 7.0 ''"},
        {"NOK", "Eksempelbanken", "Du har tatt ut 300 kr", "300.0 NOK fee 0.0 ''"},
        {"DKK", "Eksempelbanken", "Uttak 1.000 NOK i minibank", "1000.0 NOK fee 0.0 ''"},

        // German (assumed formats)
        {"EUR", "Beispielbank", "Bargeldabhebung 100,00 €", "100.0 EUR fee 0.0 ''"},
        {"EUR", "Beispielbank", "Abhebung am Geldautomaten: 50,00 EUR", "50.0 EUR fee 0.0 ''"},
        {"EUR", "Beispielbank", "Du hast 80 € abgehoben", "80.0 EUR fee 0.0 ''"},
        {"EUR", "Beispielbank", "Bargeldauszahlung 200 € bei Automat Musterplatz. Gebühr: 4,95 €", "200.0 EUR fee 4.95 'Automat Musterplatz'"},
        {"DKK", "Beispielbank", "Geldautomatenverfügung 100,00 EUR", "100.0 EUR fee 0.0 ''"},
        {"CHF", "Geldautomat", "Abhebung CHF 120.00", "120.0 CHF fee 0.0 ''"},

        // Spanish (assumed formats)
        {"EUR", "Banco Ejemplo", "Retirada de efectivo: 60,00 € en cajero", "60.0 EUR fee 0.0 ''"},
        {"EUR", "Banco Ejemplo", "Has retirado 40 € en un cajero. Comisión: 2,00 €", "40.0 EUR fee 2.0 ''"},
        {"EUR", "Banco Ejemplo", "Reintegro en cajero 20 EUR", "20.0 EUR fee 0.0 ''"},
        {"MXN", "Banco Ejemplo", "Retiro en cajero por $500.00", "500.0 MXN fee 0.0 ''"},
        {"EUR", "Retirada", "50,00 €", "50.0 EUR fee 0.0 ''"},

        // French (assumed formats)
        {"EUR", "Banque Exemple", "Retrait DAB de 40,00 €", "40.0 EUR fee 0.0 ''"},
        {"EUR", "Banque Exemple", "Retrait d'espèces 100 € au distributeur", "100.0 EUR fee 0.0 ''"},
        {"EUR", "Banque Exemple", "Vous avez retiré 30 €", "30.0 EUR fee 0.0 ''"},
        {"EUR", "Retrait", "60,00 €", "60.0 EUR fee 0.0 ''"},
        {"DKK", "Banque Exemple", "Retrait au distributeur 50 EUR (375,00 DKK), frais 25,00 DKK", "50.0 EUR fee 3.33 '' = 375.0 home"},

        // Chinese (assumed formats)
        {"CNY", "示例银行", "您尾号0000的账户ATM取款人民币500.00元", "500.0 CNY fee 0.0 ''"},
        {"CNY", "示例银行", "取现 ¥200.00，手续费 2.00元", "200.0 CNY fee 2.0 ''"},
        {"DKK", "示例银行", "ATM取款 1000 THB", "1000.0 THB fee 0.0 ''"},
        {"CNY", "示例银行", "现金支取 300元", "300.0 CNY fee 0.0 ''"},

        // Not withdrawals: shops with such names
        {"DKK", "Kort", "45,00 kr. hos ATM Pizza", null},
        {"DKK", "ATM Records", "149 kr.", null},
        {"USD", "Payment", "You paid $12.00 at Cash Express", null},
        {"DKK", "Cash & Carry", "312,50 kr. med Visa •••• 1234", null},
        {"DKK", "Bankomaten Bar", "95 kr.", null},
        {"SEK", "Card payment", "You spent 120 kr at The Cash Machine Diner", null},
        {"DKK", "Netto", "129,00 kr. med Visa •••• 1234", null},
        {"DKK", "Wallet", "50 kr. i Kaffeautomaten", null},
        {"DKK", "Bank", "Der er hævet 25 kr. i Sodavandsautomaten", null},
        {"DKK", "Bank", "Der er hævet 129 kr. hos Sample Stream", null},
        {"EUR", "Banco Ejemplo", "Retirada en tienda: pedido 25,00 €", null},
        {"EUR", "Boutique", "Retrait en magasin, 30 €", null},
        {"DKK", "Kvittering", "Hævekort fornyet, pris 100 kr.", null},

        // Not withdrawals: cashback, fee notices, cash advance
        {"GBP", "Sample Card", "Get £10 cashback on your next cash withdrawal", null},
        {"DKK", "Sample Card", "Køb 200 kr. hos Netto inkl. 100 kr. cashback", null},
        {"USD", "Sample Card", "A cash advance fee of $10.00 has been charged", null},
        {"USD", "Sample Card", "Cash advance fee: $10.00", null},
        {"USD", "Sample Bank", "ATM withdrawal fee: $3.00", null},
        {"DKK", "Bank", "Hævegebyr 30,00 kr.", null},
        {"SEK", "Bank", "Uttagsavgift 25 kr", null},
        {"USD", "Sample Bank", "ATM fee $2.50", null},
        {"USD", "Sample Bank", "Free ATM withdrawals up to $200 this month", null},

        // Not withdrawals: deposits, transfers, direct debits
        {"USD", "Sample Bank", "Cash deposit of $200.00 at ATM", null},
        {"DKK", "Bank", "Indbetaling i automat 500 kr.", null},
        {"SEK", "Banken", "Insättning 300 kr i bankomat", null},
        {"EUR", "Beispielbank", "Einzahlung am Geldautomaten 50 €", null},
        {"CNY", "示例银行", "ATM现金存款500元", null},
        {"USD", "Sample Wallet", "Your withdrawal of $50.00 to your bank account is on its way", null},
        {"EUR", "Sample Wallet", "Withdrawal to bank: €120.00", null},
        {"DKK", "Bank", "Hævet 1.000 kr. og overført til opsparing", null},
        {"CNY", "支付宝", "提现 500元 到银行卡", null},
        {"USD", "Sample Bank", "ACH withdrawal $45.00 Sample Gym", null},
        {"USD", "Sample Bank", "Electronic withdrawal of $45.00 by Sample Stream", null},
        {"SEK", "Banken", "Autogiro uttag 199 kr", null},

        // Not withdrawals: refused, limits, coming, requests, no amount
        {"DKK", "Bank", "Kontanthævning afvist: 500 kr.", null},
        {"EUR", "Sample Bank", "ATM withdrawal of €100 declined", null},
        {"DKK", "Bank", "Din beløbsgrænse for kontanthævning er nu 5.000 kr.", null},
        {"EUR", "Sample Bank", "Your daily ATM withdrawal limit is now €500", null},
        {"EUR", "Sample Bank", "You can now withdraw up to €300 at any ATM", null},
        {"EUR", "Sample Bank", "ATM withdrawal refunded: €100", null},
        {"DKK", "Bank", "Kontanthævning", null},
        {"DKK", "Bank", "Husk: gratis hævning på ferien, spar 30 kr.", null},
        {"CNY", "示例银行", "您的ATM取款码为 123456", null},
        {"DKK", "Bank", "Saldo efter hævning: 4.000 kr.", null},
        {"DKK", "Bank", "Du har modtaget 100 kr. fra Alex", null},
        // Failed, returned and unfinished withdrawals are not cash
        {"USD", "Sample Bank", "ATM withdrawal of $20 was not completed", null},
        {"USD", "Sample Bank", "ATM withdrawal of $20 could not be completed", null},
        {"USD", "Sample Bank", "Your ATM withdrawal of $20 has been returned", null},
        {"EUR", "Beispielbank", "Bargeldabhebung 50 € nicht möglich", null},
        {"EUR", "Banco Ejemplo", "Retiro de cajero no completado 20 €", null},
        {"CNY", "示例银行", "ATM取款200元未成功", null},
        {"GBP", "Sample Bank", "Your £20.00 cash withdrawal couldn't go through", null},
        {"GBP", "Sample Bank", "Pending: cash withdrawal £20.00", null},
        {"DKK", "Bank", "Kontanthævning 500 kr. ikke gennemført", null},
        {"SEK", "Banken", "Kontantuttag 500 kr kunde inte genomföras", null},
        {"NOK", "Banken", "Kontantuttak 500 kr ble ikke gjennomført", null},
        {"EUR", "Banque Exemple", "Retrait DAB de 40 € non abouti", null},

        // A shop and no machine
        {"DKK", "Bank", "Du har hævet 45,00 kr. til Netto", null},
        {"GBP", "Sample Bank", "You withdrew £45.00 at Sample Grocer", null},
        {"GBP", "Sample Laden", "You withdrew £45.00", null},

        // More withdrawals, in the eight languages
        {"USD", "Sample Bank", "You made an ATM withdrawal of $60.00.", "60.0 USD fee 0.0 ''"},
        {"USD", "Sample Bank", "A $60.00 ATM withdrawal was made with your card.", "60.0 USD fee 0.0 ''"},
        {"USD", "Sample Bank", "ATM Withdrawal: $60.00 on 12/28 at 14:05. Not you? Call us.", "60.0 USD fee 0.0 ''"},
        {"GBP", "Sample Bank", "You withdrew £20.00 from an ATM", "20.0 GBP fee 0.0 ''"},
        {"GBP", "Sample Bank", "£20.00 withdrawn from cash machine", "20.0 GBP fee 0.0 ''"},
        {"GBP", "Sample Bank", "Cash machine withdrawal £20.00 including £1.50 fee", "18.5 GBP fee 1.5 ''"},
        {"DKK", "Sample Card", "ATM withdrawal 500 SEK (340,00 DKK) at Sample ATM, Malmö", "500.0 SEK fee 0.0 'Sample ATM' = 340.0 home"},
        {"DKK", "Sample Card", "Cash withdrawal 100 EUR in Rome. Exchange rate 7.46", "100.0 EUR fee 0.0 'Rome'"},
        {"DKK", "Bank", "Du har hævet 500 kr. med dit Dankort", "500.0 DKK fee 0.0 ''"},
        {"DKK", "Bank", "Kontanthævning på 500 kr. den 28.12 kl. 14.05", "500.0 DKK fee 0.0 ''"},
        {"DKK", "Bank", "Der er hævet 500 kr. i en pengeautomat", "500.0 DKK fee 0.0 ''"},
        {"DKK", "Bank", "Kontanthævning i udlandet 1.000 THB. Gebyr 30,00 kr.", "1000.0 THB fee 0.0 ''"},
        {"SEK", "Banken", "500 kr uttaget i bankomat", "500.0 SEK fee 0.0 ''"},
        {"SEK", "Banken", "Kontantuttag på 500 kr. Avgift 35 kr", "500.0 SEK fee 35.0 ''"},
        {"DKK", "Banken", "Kontantuttag 300 SEK (204,00 DKK)", "300.0 SEK fee 0.0 '' = 204.0 home"},
        {"NOK", "Banken", "Du har tatt ut 500 kr i minibanken", "500.0 NOK fee 0.0 ''"},
        {"NOK", "Banken", "Kontantuttak på 500 kr i minibank. Gebyr 30 kr", "500.0 NOK fee 30.0 ''"},
        {"DKK", "Banken", "Uttak i minibank 400 NOK", "400.0 NOK fee 0.0 ''"},
        {"EUR", "Beispielbank", "Du hast 100 € am Geldautomaten abgehoben.", "100.0 EUR fee 0.0 ''"},
        {"EUR", "Beispielbank", "Geldautomat: 100,00 € abgehoben", "100.0 EUR fee 0.0 ''"},
        {"EUR", "Beispielbank", "Bargeldauszahlung 100,00 € am Geldautomaten. Entgelt 4,99 €", "100.0 EUR fee 4.99 ''"},
        {"DKK", "Beispielbank", "Bargeldabhebung 50,00 EUR (375,00 DKK)", "50.0 EUR fee 0.0 '' = 375.0 home"},
        {"EUR", "Banco Ejemplo", "Has retirado 50 € en un cajero", "50.0 EUR fee 0.0 ''"},
        {"EUR", "Banco Ejemplo", "Retirada de efectivo de 50,00 € en cajero. Comisión 2,00 €", "50.0 EUR fee 2.0 ''"},
        {"EUR", "Banco Ejemplo", "Disposición de efectivo en cajero: 50 €", "50.0 EUR fee 0.0 ''"},
        {"EUR", "Banque Exemple", "Retrait DAB 50 € effectué", "50.0 EUR fee 0.0 ''"},
        {"EUR", "Banque Exemple", "Vous avez retiré 50 € à un distributeur", "50.0 EUR fee 0.0 ''"},
        {"EUR", "Banque Exemple", "Retrait de 50,00 € au distributeur, frais 1,50 €", "50.0 EUR fee 1.5 ''"},
        {"CNY", "示例银行", "您已成功取现500元", "500.0 CNY fee 0.0 ''"},
        {"CNY", "示例银行", "取款金额：500.00元", "500.0 CNY fee 0.0 ''"},
        {"CNY", "示例银行", "您尾号0000的账户于12月28日ATM取款500.00元，余额1000元", "500.0 CNY fee 0.0 ''"},

        {"DKK", null, null, null},
        {null, "", "", null},
    };

    /** One line per failing case; empty when everything passes. */
    public static List<String> failures() {
        total = 0;
        List<String> out = new ArrayList<>();
        for (String[] c : CASES) {
            total++;
            Withdrawals.Withdrawal found = Withdrawals.parse(c[1], c[2], c[0]);
            String got = found == null ? null : found.toString();
            if (got == null ? c[3] != null : !got.equals(c[3])) {
                out.add(c[1] + " | " + c[2] + " (home " + c[0] + "): expected " + c[3] + ", got " + got);
            }
        }
        // Long input is cut, not chewed on.
        total++;
        StringBuilder big = new StringBuilder();
        for (int i = 0; i < 5000; i++) big.append("fee 1 ");
        if (Withdrawals.parse("Bank", big.toString(), "DKK") != null) out.add("long input");
        return out;
    }
}
