package dk.baldissera.spendvice;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;

/**
 * Texts that Withdrawals must leave alone. It is asked before PurchaseParser, so a purchase it
 * claimed would disappear. Run by tests/java/RunNotWithdrawalTests. All names are made up.
 */
public final class NotWithdrawalCases {

    private NotWithdrawalCases() {}

    /** Home currency, title, text. Each is a purchase to PurchaseParser and nothing to Withdrawals. */
    private static final String[][] PURCHASES = {
        // English: names with atm, cash or withdrawal words in them
        {"GBP", "Sample Bank", "£30.00 withdrawn: Sample Treatment Centre"},
        {"GBP", "Sample Bank", "£45.00 withdrawn from your account: Sweatmarket"},
        {"GBP", "Sample Bank", "£12.00 withdrawn: Atmosphere Lounge"},
        {"GBP", "Sample Bank", "£8.00 withdrawn: Flatmates Kitchen"},
        {"GBP", "Sample Bank", "£9.00 withdrawn: Boatman Supplies"},
        {"GBP", "Sample Bank", "You spent £4.20 at Batmark Toys"},
        {"GBP", "Sample Bank", "You paid £7.00 at Great Matmos Diner"},
        {"GBP", "Sample Bank", "You paid £22.00 at Cash & Carry"},
        {"GBP", "Sample Bank", "You paid £6.50 at ATM Cafe"},
        {"GBP", "Sample Bank", "£6.50 at ATM Pizza"},
        {"GBP", "Sample Bank", "Card payment £14.00 at Cash Corner Loans"},
        {"GBP", "Sample Bank", "Card payment £14.00 at The Cashmere Shop"},
        {"GBP", "Sample Bank", "Purchase of £30.00 at Cashew Corner"},
        {"GBP", "Sample Bank", "£19.99 at Withdrawal Records"},
        {"GBP", "Sample Bank", "You paid £5.00 at The Cash Machine Diner"},
        {"GBP", "Sample Bank", "Card payment £25.00 at Cashpoint Cafe"},
        {"GBP", "Sample Bank", "You spent £11.00 at Bankomat Bar"},
        {"GBP", "Sample Bank", "Purchase £3.40 at Retreat ATM"},
        {"GBP", "Sample Bank", "£40.00 at Uttag Interiors"},
        {"GBP", "Sample Bank", "You paid £2.00 at Cash Express"},

        // English: cash back at the till
        {"GBP", "Sample Bank", "Card payment £25.00 at Sample Shop with cash withdrawal £50.00"},
        {"GBP", "Sample Bank", "Card payment £25.00 at Sample Shop. Cash withdrawal £50.00"},
        {"GBP", "Sample Bank", "Purchase of £12.00 at Sample Grocer incl. cash £20.00"},
        {"GBP", "Sample Bank", "Purchase £32.00 at Sample Grocer including cash withdrawal of £20.00"},
        {"GBP", "Sample Bank", "You paid £60.00 at Sample Market, of which £40.00 cash withdrawal"},
        {"GBP", "Sample Bank", "£25.00 at Sample Shop with cash withdrawal £50.00"},
        {"GBP", "Sample Bank", "You paid £45.00 at Sample Foods plus £20.00 cash"},
        {"GBP", "Sample Bank", "£55.00 spent at Sample Foods. Cash withdrawn £40.00"},

        // English: banks, exchange offices, post offices, rewards, delivery
        {"GBP", "Sample Bank", "Card payment £200.00 at Sample Currency Exchange"},
        {"GBP", "Sample Bank", "Purchase of £150.00 at Sample Bureau de Change"},
        {"GBP", "Sample Bank", "You paid £3.20 at Sample Post Office"},
        {"GBP", "Sample Bank", "You paid £80.00 at Sample Bank Branch"},
        {"GBP", "Sample Bank", "Card payment £35.00 at Cash on Delivery Courier"},
        {"GBP", "Sample Bank", "You paid £15.00 for cash on delivery"},
        {"GBP", "Sample Bank", "Purchase £9.00 at Cash Rewards Store"},
        {"GBP", "Sample Bank", "You paid £10.00 to Sample Cash App Shop"},
        {"GBP", "Sample Bank", "Payment of £75.00 to Sample Cash Loans"},
        {"GBP", "Sample Bank", "You paid £30.00 to ATM Services Ltd"},
        {"GBP", "Sample Bank", "Card payment £4.00 at Sample Parking ATM"},
        {"GBP", "Sample Bank", "You spent £16.00 at Sample Arcade cash desk"},

        // English: promotions and fee talk after the purchase
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. No ATM withdrawal fees abroad!"},
        {"GBP", "Sample Cafe", "£15.00. No ATM withdrawal fees abroad!"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. Free ATM withdrawal this month"},
        {"GBP", "Sample Cafe", "£15.00. Free ATM withdrawal this month"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. Save on your next ATM withdrawal"},
        {"GBP", "Sample Cafe", "£15.00. Save on your next ATM withdrawal"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. ATM Cash Withdrawal fee may apply"},
        {"GBP", "Sample Cafe", "£15.00. ATM Cash Withdrawal fee may apply"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. ATM cash available at checkout"},
        {"GBP", "Sample Cafe", "£15.00. ATM cash available at checkout"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. You can withdraw cash at any ATM"},
        {"GBP", "Sample Cafe", "£15.00. You can withdraw cash at any ATM"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. Your next cash withdrawal is free"},
        {"GBP", "Sample Cafe", "£15.00. Your next cash withdrawal is free"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. Get cash at the ATM with your card"},
        {"GBP", "Sample Cafe", "£15.00. Get cash at the ATM with your card"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. Withdraw at ATM for free"},
        {"GBP", "Sample Cafe", "£15.00. Withdraw at ATM for free"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. Cash withdrawal abroad costs 1%"},
        {"GBP", "Sample Cafe", "£15.00. Cash withdrawal abroad costs 1%"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. Fee-free at ATM Sample Bank"},
        {"GBP", "Sample Cafe", "£15.00. Fee-free at ATM Sample Bank"},
        {"GBP", "Sample Bank", "Card purchase of £15.00 at Sample Cafe. Your weekly ATM cash allowance has reset"},
        {"GBP", "Sample Cafe", "£15.00. Your weekly ATM cash allowance has reset"},
        {"GBP", "Sample Bank", "You paid £4.00 at Cafe. Save on your next ATM withdrawal"},
        {"GBP", "Sample Bank", "Purchase of £10.00 at Deli ATM Cash Withdrawal fee may apply"},
        {"GBP", "Sample Bank", "Purchase £12.00 at Sample Deli. ATM cash available at checkout"},
        {"GBP", "Sample Bank", "£12.00 at Sample Cafe free cash withdrawal weekend"},
        {"GBP", "Sample Bank", "£12.00 Sample Cafe, enjoy cash withdrawal offers"},

        // English: you withdrew at a shop, account names, shop titles
        {"GBP", "Sample Bank", "You withdrew £45.00 at Sample Grocer"},
        {"GBP", "Sample Bank", "You've withdrawn £12.00 at Sample Bakery"},
        {"GBP", "Sample Bank", "You withdrew £9.00 from Sample Gym"},
        {"GBP", "Sample Bank", "You have withdrawn £20.00 to Sample Club"},
        {"GBP", "Sample Cafe", "£4.50 with Cash account"},
        {"GBP", "Sample Cafe", "£4.50 with ATM card"},
        {"GBP", "Sample Cafe", "£4.50 with Cash withdrawal card"},
        {"GBP", "ATM Cafe", "£8.00"},
        {"GBP", "ATM Cafe", "£8.00 with Visa •••• 1234"},
        {"GBP", "Cash Withdrawal Cafe", "£8.00"},
        {"GBP", "ATM Cash Withdrawal Bar", "£8.00"},
        {"GBP", "The Cash Machine", "£8.00 with Visa •••• 1234"},

        // Danish
        {"DKK", "Bank", "Hævet 45,00 kr. hos Madsens Matmarked"},
        {"DKK", "Bank", "Hævet 80,00 kr. hos Batmark Legeland"},
        {"DKK", "Bank", "Hævet 65,00 kr. hos Atmosfæren Café"},
        {"DKK", "Bank", "Hævet 45,00 kr. hos Kontanten"},
        {"DKK", "Bank", "Hævet 45,00 kr. hos Bankomaten Bar"},
        {"DKK", "Bank", "Du har hævet 45,00 kr. til Netto"},
        {"DKK", "Bank", "Du har hævet 99,00 kr. hos Sample Stream"},
        {"DKK", "Bank", "Køb 100,00 kr. hos Netto. Kontanthævning 200,00 kr."},
        {"DKK", "Bank", "Kortkøb 312,00 kr. hos Sample Brugs. Heraf kontant hævning 200,00 kr."},
        {"DKK", "Bank", "Køb på 300,00 kr. hos Sample Brugs med kontanthævning 200,00 kr."},
        {"DKK", "Bank", "Køb 250,00 kr. hos Sample Marked, hvoraf 100 kr. kontanter hævet"},
        {"DKK", "Bank", "Du har betalt 89,00 kr. til Kontanten Kiosk"},
        {"DKK", "Bank", "Du har betalt 25,00 kr. på Sample Posthus"},
        {"DKK", "Bank", "Du har betalt 500,00 kr. hos Sample Vekselkontor"},
        {"DKK", "Bank", "Du har betalt 75,00 kr. hos Sample Bank"},
        {"DKK", "Bank", "Kortkøb: 45,00 kr. hos Kontanthævning Pizza"},
        {"DKK", "Bank", "Kortkøb: 45,00 kr. hos Geldautomat Bistro"},
        {"DKK", "Bank", "Kortkøb: 45,00 kr. hos Cash & Carry"},
        {"DKK", "Bank", "Betaling på 30,00 kr. til Hæveautomaten Is"},
        {"DKK", "Bank", "Køb 129 kr. hos Netto. Gratis hævning i automaten resten af måneden"},
        {"DKK", "Bank", "Køb 129 kr. hos Netto. Ingen gebyr på kontanthævning i udlandet"},
        {"DKK", "Bank", "Du har brugt 60,00 kr. hos Automatkongen"},
        {"DKK", "Bank", "Hævet 33,00 kr. hos Matmarkedet"},
        {"DKK", "Bank", "Kortkøb 55,00 kr. hos Sample Bageri. Kontanthævning er gratis hos os"},
        {"DKK", "Sample Bageri", "55,00 kr. Kontanthævning er gratis hos os"},
        {"DKK", "Bank", "Kortkøb 55,00 kr. hos Sample Bageri. Spar gebyret på næste kontanthævning"},
        {"DKK", "Sample Bageri", "55,00 kr. Spar gebyret på næste kontanthævning"},
        {"DKK", "Bank", "Kortkøb 55,00 kr. hos Sample Bageri. Prøv vores nye kontanthævning i kassen"},
        {"DKK", "Sample Bageri", "55,00 kr. Prøv vores nye kontanthævning i kassen"},
        {"DKK", "Bank", "Kortkøb 55,00 kr. hos Sample Bageri. Hæv kontanter i automaten uden gebyr"},
        {"DKK", "Sample Bageri", "55,00 kr. Hæv kontanter i automaten uden gebyr"},
        {"DKK", "Netto", "129,00 kr. med Kontantkonto"},
        {"DKK", "Netto", "129,00 kr. med Kontanthævningskort"},
        {"DKK", "Kontanten", "95,00 kr."},
        {"DKK", "Kontanthævning Pizza", "95,00 kr."},
        {"DKK", "Sample Bar Automaten", "95,00 kr."},
        {"DKK", "ATM Café", "42,00 kr. med Visa •••• 1234"},

        // Swedish
        {"SEK", "Banken", "Uttag 45,00 kr på Sample Matmarknad"},
        {"SEK", "Banken", "Uttag 85,00 kr hos Matmästaren"},
        {"SEK", "Banken", "Uttag 60,00 kr på Atmosfär Bistro"},
        {"SEK", "Banken", "Uttag 45,00 kr hos Uttaget"},
        {"SEK", "Banken", "Uttag 45,00 kr hos Bankomaten Bar"},
        {"SEK", "Banken", "Köp 100,00 kr hos Sample Livs, varav kontantuttag 200,00 kr"},
        {"SEK", "Banken", "Köp 300,00 kr på Sample Livs. Kontantuttag 200,00 kr"},
        {"SEK", "Banken", "Kortköp 250,00 kr på Sample Livs med kontantuttag 100,00 kr"},
        {"SEK", "Banken", "Du har betalat 89,00 kr till Kontanten Kiosk"},
        {"SEK", "Banken", "Köp 40 kr på Sample Postombud"},
        {"SEK", "Banken", "Köp 900 kr hos Sample Växlingskontor"},
        {"SEK", "Banken", "Köp 75 kr på Sample Bank"},
        {"SEK", "Banken", "Kortköp 45 kr på Kontantuttag Pizza"},
        {"SEK", "Banken", "Köp 45 kr på Sample Livs. Gratis uttag i bankomat i sommar"},
        {"SEK", "Banken", "Köp 45 kr på Sample Livs. Ingen avgift för kontantuttag utomlands"},
        {"SEK", "Banken", "Du har tagit ut 45 kr hos Sample Gym"},
        {"SEK", "Banken", "Köp 55,00 kr på Sample Bageri. Kontantuttag är gratis nästa vecka"},
        {"SEK", "Sample Bageri", "55,00 kr. Kontantuttag är gratis nästa vecka"},
        {"SEK", "Banken", "Köp 55,00 kr på Sample Bageri. Slipp avgiften vid nästa uttag i bankomat"},
        {"SEK", "Sample Bageri", "55,00 kr. Slipp avgiften vid nästa uttag i bankomat"},
        {"SEK", "Banken", "Köp 55,00 kr på Sample Bageri. Nu kan du göra kontantuttag i kassan"},
        {"SEK", "Sample Bageri", "55,00 kr. Nu kan du göra kontantuttag i kassan"},
        {"SEK", "Uttaget", "95,00 kr med Kontantkonto"},
        {"SEK", "Kontantuttag Pizza", "95,00 kr"},
        {"SEK", "Matmarknaden", "95,00 kr"},

        // Norwegian
        {"NOK", "Banken", "Uttak 45,00 kr hos Matmarkedet"},
        {"NOK", "Banken", "Uttak 85,00 kr hos Matmesteren"},
        {"NOK", "Banken", "Uttak 45,00 kr hos Minibanken Bar"},
        {"NOK", "Banken", "Du har tatt ut 45 kr hos Sample Gym"},
        {"NOK", "Banken", "Kjøp 100,00 kr hos Sample Dagligvare med kontantuttak 200,00 kr"},
        {"NOK", "Banken", "Kjøp 300,00 kr på Sample Dagligvare. Kontantuttak 200,00 kr"},
        {"NOK", "Banken", "Varekjøp 250,00 kr hos Sample Dagligvare, hvorav kontantuttak 100,00 kr"},
        {"NOK", "Banken", "Du har betalt 89,00 kr til Kontanten Kiosk"},
        {"NOK", "Banken", "Kjøp 40 kr på Sample Postkontor"},
        {"NOK", "Banken", "Kjøp 900 kr hos Sample Vekslingskontor"},
        {"NOK", "Banken", "Kjøp 75 kr hos Sample Bank"},
        {"NOK", "Banken", "Kortkjøp 45 kr hos Kontantuttak Pizza"},
        {"NOK", "Banken", "Kjøp 45 kr hos Sample Dagligvare. Gratis uttak i minibank hele sommeren"},
        {"NOK", "Banken", "Kjøp 45 kr hos Sample Dagligvare. Ingen gebyr på kontantuttak i utlandet"},
        {"NOK", "Banken", "Kjøp 55,00 kr hos Sample Bakeri. Kontantuttak er gratis neste uke"},
        {"NOK", "Sample Bakeri", "55,00 kr. Kontantuttak er gratis neste uke"},
        {"NOK", "Banken", "Kjøp 55,00 kr hos Sample Bakeri. Slipp gebyret på neste uttak i minibank"},
        {"NOK", "Sample Bakeri", "55,00 kr. Slipp gebyret på neste uttak i minibank"},
        {"NOK", "Banken", "Kjøp 55,00 kr hos Sample Bakeri. Nå kan du ta ut kontanter i kassen"},
        {"NOK", "Sample Bakeri", "55,00 kr. Nå kan du ta ut kontanter i kassen"},
        {"NOK", "Kontanten", "95,00 kr"},
        {"NOK", "ATM Kafé", "95,00 kr"},

        // German
        {"EUR", "Beispielbank", "Zahlung 25,00 € bei Geldautomat Bistro"},
        {"EUR", "Beispielbank", "Kartenzahlung 14,00 € bei Atmosphäre Bar"},
        {"EUR", "Beispielbank", "Kartenzahlung 30,00 € bei Atemraum Studio"},
        {"EUR", "Beispielbank", "Kartenzahlung 45,00 € bei Sample Matmarkt"},
        {"EUR", "Beispielbank", "Kartenzahlung 25,00 € bei Beispielmarkt. Bargeldauszahlung 50,00 €"},
        {"EUR", "Beispielbank", "Zahlung 25,00 € bei Beispielmarkt mit Bargeldauszahlung 50,00 €"},
        {"EUR", "Beispielbank", "Kartenzahlung 75,00 € bei Beispielmarkt, davon Bargeldauszahlung 50,00 €"},
        {"EUR", "Beispielbank", "Einkauf 25,00 € bei Beispielmarkt inkl. Bargeld 20,00 €"},
        {"EUR", "Beispielbank", "Du hast 12,00 € bei Abhebung Café bezahlt"},
        {"EUR", "Beispielbank", "Kartenzahlung 40,00 € bei Beispiel Wechselstube"},
        {"EUR", "Beispielbank", "Kartenzahlung 3,00 € bei Beispiel Postfiliale"},
        {"EUR", "Beispielbank", "Kartenzahlung 60,00 € bei Beispiel Bank"},
        {"EUR", "Beispielbank", "Du hast 22,00 € an Barzahlung Shop gezahlt"},
        {"EUR", "Beispielbank", "Kartenzahlung 9,00 € bei Bancomat Bar"},
        {"EUR", "Beispielbank", "Kartenzahlung 9,00 € bei Retrait Café"},
        {"EUR", "Beispielbank", "Lastschrift 19,99 € Beispiel Stream"},
        {"EUR", "Beispielbank", "Abbuchung 30,00 € Beispiel Fitness"},
        {"EUR", "Beispielbank", "Du hast bei Beispielmarkt 30,00 € abgehoben"},
        {"EUR", "Beispielbank", "Du hast 15,00 € bei Beispiel Bäckerei abgehoben"},
        {"EUR", "Beispielbank", "Kartenzahlung 12,00 € bei Beispielmarkt. Kostenlos Bargeld abheben an jedem Geldautomaten"},
        {"EUR", "Beispielbank", "Kartenzahlung 12,00 € bei Beispielmarkt. Keine Gebühr bei Bargeldabhebung im Ausland"},
        {"EUR", "Beispielbank", "Kartenzahlung 5,50 € bei Beispiel Bäckerei. Bargeldabhebung jetzt gebührenfrei"},
        {"EUR", "Beispiel Bäckerei", "5,50 €. Bargeldabhebung jetzt gebührenfrei"},
        {"EUR", "Beispielbank", "Kartenzahlung 5,50 € bei Beispiel Bäckerei. Sparen Sie bei der nächsten Abhebung am Geldautomaten"},
        {"EUR", "Beispiel Bäckerei", "5,50 €. Sparen Sie bei der nächsten Abhebung am Geldautomaten"},
        {"EUR", "Beispielbank", "Kartenzahlung 5,50 € bei Beispiel Bäckerei. Neu: Bargeldauszahlung an der Kasse"},
        {"EUR", "Beispiel Bäckerei", "5,50 €. Neu: Bargeldauszahlung an der Kasse"},
        {"EUR", "Geldautomat Bistro", "18,00 €"},
        {"EUR", "Geldautomat Bistro", "18,00 € mit Visa •••• 1234"},
        {"EUR", "Abhebung Lounge", "18,00 €"},

        // Spanish
        {"EUR", "Banco Ejemplo", "Compra de 25,00 € en Cajero 24 Restaurante"},
        {"EUR", "Banco Ejemplo", "Compra 14,00 € en Atmósfera Bar"},
        {"EUR", "Banco Ejemplo", "Pago de 30,00 € en Cafetería El Efectivo"},
        {"EUR", "Banco Ejemplo", "Compra 45,00 € en Supermercado Ejemplo con retirada de efectivo 50,00 €"},
        {"EUR", "Banco Ejemplo", "Compra 45,00 € en Supermercado Ejemplo. Retirada de efectivo 50,00 €"},
        {"EUR", "Banco Ejemplo", "Compra de 95,00 € en Supermercado Ejemplo, incluye 50,00 € de efectivo retirado"},
        {"EUR", "Banco Ejemplo", "Pago 75,00 € en Tienda Ejemplo, de los cuales retirada de efectivo 20,00 €"},
        {"EUR", "Banco Ejemplo", "Compra 40,00 € en Casa de Cambio Ejemplo"},
        {"EUR", "Banco Ejemplo", "Compra 3,00 € en Oficina de Correos Ejemplo"},
        {"EUR", "Banco Ejemplo", "Compra 60,00 € en Banco Ejemplo"},
        {"EUR", "Banco Ejemplo", "Pagaste 12,00 € en Retiro Spa"},
        {"EUR", "Banco Ejemplo", "Compra de 8,00 € en Parque del Retiro Kiosco"},
        {"EUR", "Banco Ejemplo", "Pago de 22,00 € en Bancomat Bar"},
        {"EUR", "Banco Ejemplo", "Compra 12,00 € en Panadería Ejemplo. Retirada de efectivo sin comisión en cualquier cajero"},
        {"EUR", "Banco Ejemplo", "Compra 12,00 € en Panadería Ejemplo. Evita comisiones en tu próximo retiro en cajero"},
        {"EUR", "Panadería Ejemplo", "5,50 €. Retirada de efectivo gratis en caja"},
        {"EUR", "Panadería Ejemplo", "5,50 €. Disfruta de retiro en cajero sin comisiones"},
        {"EUR", "Cajero 24 Restaurante", "18,00 €"},
        {"MXN", "Banco Ejemplo", "Compra por $250.00 en Tienda Ejemplo con retiro de efectivo por $200.00"},

        // French
        {"EUR", "Banque Exemple", "Retrait de 20,00 € chez Atmosphère Bar"},
        {"EUR", "Banque Exemple", "Retrait 40,00 € chez Retrait Café"},
        {"EUR", "Banque Exemple", "Paiement de 8,00 € chez Retrait DAB Bistro"},
        {"EUR", "Banque Exemple", "Paiement 25,00 € chez DAB Burger"},
        {"EUR", "Banque Exemple", "Paiement 45,00 € chez Supermarché Exemple avec retrait d'espèces 50,00 €"},
        {"EUR", "Banque Exemple", "Achat 45,00 € chez Supermarché Exemple. Retrait d'espèces 50,00 €"},
        {"EUR", "Banque Exemple", "Paiement de 95,00 € chez Supermarché Exemple dont 50,00 € de retrait d'espèces"},
        {"EUR", "Banque Exemple", "Achat 40,00 € chez Bureau de Change Exemple"},
        {"EUR", "Banque Exemple", "Achat 3,00 € à La Poste Exemple"},
        {"EUR", "Banque Exemple", "Paiement 60,00 € chez Banque Exemple"},
        {"EUR", "Banque Exemple", "Paiement 9,00 € chez Atmos Traiteur"},
        {"EUR", "Banque Exemple", "Retrait de 15,00 € chez Boulangerie Exemple"},
        {"EUR", "Banque Exemple", "Paiement 12,00 € chez Boulangerie Exemple. Retrait au distributeur gratuit ce mois-ci"},
        {"EUR", "Banque Exemple", "Paiement 12,00 € chez Boulangerie Exemple. Évitez les frais à votre prochain retrait DAB"},
        {"EUR", "Banque Exemple", "Vous avez retiré 20 € chez Salle Exemple"},
        {"EUR", "Boulangerie Exemple", "5,50 €. Retrait d'espèces gratuit en caisse"},
        {"EUR", "Retrait Café", "8,00 €"},
        {"EUR", "Retrait Café", "8,00 € avec Visa •••• 1234"},
        {"EUR", "Distributeur Bar", "8,00 €"},

        // Chinese
        {"CNY", "示例银行", "在取款机便利店消费人民币25.00元"},
        {"CNY", "示例银行", "成功付款25.00元 取款1号店"},
        {"CNY", "示例银行", "您在取款咖啡店消费25元"},
        {"CNY", "示例银行", "消费人民币25.00元 商户:取款机超市"},
        {"CNY", "示例银行", "支付成功 25.00元 ATM咖啡"},
        {"CNY", "示例银行", "您尾号0000的卡消费300.00元，含现金支取100.00元"},
        {"CNY", "示例银行", "您尾号0000的卡消费人民币88.00元。跨行ATM取款免手续费"},
        {"CNY", "示例银行", "您尾号0000的卡支出人民币45.00元，商户：现金支取餐厅"},
        {"CNY", "示例银行", "消费30元。ATM取款优惠活动开始了"},
        {"CNY", "示例银行", "在示例邮局支付3.00元"},
        {"CNY", "示例银行", "在示例货币兑换处消费500元"},
        {"CNY", "示例银行", "在示例银行支付60元"},
        {"CNY", "示例银行", "货到付款 45.00元"},
        {"CNY", "示例超市", "25.00元。ATM取款免费"},
        {"CNY", "示例超市", "¥25.00"},
        {"CNY", "取款咖啡店", "25元"},
        {"CNY", "现金支取餐厅", "¥45.00"},

        // Names generated from the tricky substrings, as a card purchase in each language
        {"GBP", "Bank", "You paid £13.00 at Matmos"},
        {"SEK", "Bank", "Köp 45 kr på Matmos"},
        {"EUR", "Bank", "Kartenzahlung 13,00 € bei Matmos"},
        {"EUR", "Bank", "Paiement 13,00 € chez Matmos"},
        {"DKK", "Bank", "Kortkøb 45,00 kr. hos Batmark Store"},
        {"NOK", "Bank", "Kjøp 45 kr hos Batmark Store"},
        {"EUR", "Bank", "Compra 13,00 € en Batmark Store"},
        {"CNY", "Bank", "您在Batmark Store消费13.00元"},
        {"GBP", "Bank", "You paid £13.00 at Treatment Studio"},
        {"SEK", "Bank", "Köp 45 kr på Treatment Studio"},
        {"EUR", "Bank", "Kartenzahlung 13,00 € bei Treatment Studio"},
        {"EUR", "Bank", "Paiement 13,00 € chez Treatment Studio"},
        {"DKK", "Bank", "Kortkøb 45,00 kr. hos Sweatmarket"},
        {"NOK", "Bank", "Kjøp 45 kr hos Sweatmarket"},
        {"EUR", "Bank", "Compra 13,00 € en Sweatmarket"},
        {"CNY", "Bank", "您在Sweatmarket消费13.00元"},
        {"GBP", "Bank", "You paid £13.00 at Atmosfera"},
        {"SEK", "Bank", "Köp 45 kr på Atmosfera"},
        {"EUR", "Bank", "Kartenzahlung 13,00 € bei Atmosfera"},
        {"EUR", "Bank", "Paiement 13,00 € chez Atmosfera"},
        {"DKK", "Bank", "Kortkøb 45,00 kr. hos Catmint Nursery"},
        {"NOK", "Bank", "Kjøp 45 kr hos Catmint Nursery"},
        {"EUR", "Bank", "Compra 13,00 € en Catmint Nursery"},
        {"CNY", "Bank", "您在Catmint Nursery消费13.00元"},
        {"GBP", "Bank", "You paid £13.00 at ATM Pizza"},
        {"SEK", "Bank", "Köp 45 kr på ATM Pizza"},
        {"EUR", "Bank", "Kartenzahlung 13,00 € bei ATM Pizza"},
        {"EUR", "Bank", "Paiement 13,00 € chez ATM Pizza"},
        {"DKK", "Bank", "Kortkøb 45,00 kr. hos ATM Records"},
        {"NOK", "Bank", "Kjøp 45 kr hos ATM Records"},
        {"EUR", "Bank", "Compra 13,00 € en ATM Records"},
        {"CNY", "Bank", "您在ATM Records消费13.00元"},
        {"GBP", "Bank", "You paid £13.00 at Cash & Carry"},
        {"SEK", "Bank", "Köp 45 kr på Cash & Carry"},
        {"EUR", "Bank", "Kartenzahlung 13,00 € bei Cash & Carry"},
        {"EUR", "Bank", "Paiement 13,00 € chez Cash & Carry"},
        {"DKK", "Bank", "Kortkøb 45,00 kr. hos Bankomaten Bar"},
        {"NOK", "Bank", "Kjøp 45 kr hos Bankomaten Bar"},
        {"EUR", "Bank", "Compra 13,00 € en Bankomaten Bar"},
        {"CNY", "Bank", "您在Bankomaten Bar消费13.00元"},
        {"GBP", "Bank", "You paid £13.00 at Kontanten"},
        {"SEK", "Bank", "Köp 45 kr på Kontanten"},
        {"EUR", "Bank", "Kartenzahlung 13,00 € bei Kontanten"},
        {"EUR", "Bank", "Paiement 13,00 € chez Kontanten"},
        {"DKK", "Bank", "Kortkøb 45,00 kr. hos Uttaget"},
        {"NOK", "Bank", "Kjøp 45 kr hos Uttaget"},
        {"EUR", "Bank", "Compra 13,00 € en Uttaget"},
        {"CNY", "Bank", "您在Uttaget消费13.00元"},
        {"GBP", "Bank", "You paid £13.00 at Geldautomat Bistro"},
        {"SEK", "Bank", "Köp 45 kr på Geldautomat Bistro"},
        {"EUR", "Bank", "Kartenzahlung 13,00 € bei Geldautomat Bistro"},
        {"EUR", "Bank", "Paiement 13,00 € chez Geldautomat Bistro"},
        {"DKK", "Bank", "Kortkøb 45,00 kr. hos Bancomat Bar"},
        {"NOK", "Bank", "Kjøp 45 kr hos Bancomat Bar"},
        {"EUR", "Bank", "Compra 13,00 € en Bancomat Bar"},
        {"CNY", "Bank", "您在Bancomat Bar消费13.00元"},
        {"GBP", "Bank", "You paid £13.00 at Retrait Café"},
        {"SEK", "Bank", "Köp 45 kr på Retrait Café"},
        {"EUR", "Bank", "Kartenzahlung 13,00 € bei Retrait Café"},
        {"EUR", "Bank", "Paiement 13,00 € chez Retrait Café"},
        {"DKK", "Bank", "Kortkøb 45,00 kr. hos Minibank Kiosk"},
        {"NOK", "Bank", "Kjøp 45 kr hos Minibank Kiosk"},
        {"EUR", "Bank", "Compra 13,00 € en Minibank Kiosk"},
        {"CNY", "Bank", "您在Minibank Kiosk消费13.00元"},
        {"GBP", "Bank", "You paid £13.00 at Automat Grill"},
        {"SEK", "Bank", "Köp 45 kr på Automat Grill"},
        {"EUR", "Bank", "Kartenzahlung 13,00 € bei Automat Grill"},
        {"EUR", "Bank", "Paiement 13,00 € chez Automat Grill"},
        {"DKK", "Bank", "Kortkøb 45,00 kr. hos DAB Radio Shop"},
        {"NOK", "Bank", "Kjøp 45 kr hos DAB Radio Shop"},
        {"EUR", "Bank", "Compra 13,00 € en DAB Radio Shop"},
        {"CNY", "Bank", "您在DAB Radio Shop消费13.00元"},
        {"GBP", "Bank", "You paid £13.00 at Cajero Sushi"},
        {"SEK", "Bank", "Köp 45 kr på Cajero Sushi"},
        {"EUR", "Bank", "Kartenzahlung 13,00 € bei Cajero Sushi"},
        {"EUR", "Bank", "Paiement 13,00 € chez Cajero Sushi"},
        {"DKK", "Bank", "Kortkøb 45,00 kr. hos Withdrawn Club"},
        {"NOK", "Bank", "Kjøp 45 kr hos Withdrawn Club"},
        {"EUR", "Bank", "Compra 13,00 € en Withdrawn Club"},
        {"CNY", "Bank", "您在Withdrawn Club消费13.00元"},

        // The same names as the title of a wallet notification
        {"DKK", "Matmos", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Matmos", "45,00 kr."},
        {"DKK", "Batmark Store", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Batmark Store", "45,00 kr."},
        {"DKK", "Treatment Studio", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Treatment Studio", "45,00 kr."},
        {"DKK", "Sweatmarket", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Sweatmarket", "45,00 kr."},
        {"DKK", "Atmosfera", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Atmosfera", "45,00 kr."},
        {"DKK", "Catmint Nursery", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Catmint Nursery", "45,00 kr."},
        {"DKK", "ATM Pizza", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "ATM Pizza", "45,00 kr."},
        {"DKK", "ATM Records", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "ATM Records", "45,00 kr."},
        {"DKK", "Cash & Carry", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Cash & Carry", "45,00 kr."},
        {"DKK", "Bankomaten Bar", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Bankomaten Bar", "45,00 kr."},
        {"DKK", "Kontanten", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Kontanten", "45,00 kr."},
        {"DKK", "Uttaget", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Uttaget", "45,00 kr."},
        {"DKK", "Geldautomat Bistro", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Geldautomat Bistro", "45,00 kr."},
        {"DKK", "Bancomat Bar", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Bancomat Bar", "45,00 kr."},
        {"DKK", "Retrait Café", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Retrait Café", "45,00 kr."},
        {"DKK", "Minibank Kiosk", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Minibank Kiosk", "45,00 kr."},
        {"DKK", "Automat Grill", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Automat Grill", "45,00 kr."},
        {"DKK", "DAB Radio Shop", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "DAB Radio Shop", "45,00 kr."},
        {"DKK", "Cajero Sushi", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Cajero Sushi", "45,00 kr."},
        {"DKK", "Withdrawn Club", "45,00 kr. med Visa •••• 1234"},
        {"DKK", "Withdrawn Club", "45,00 kr."},

        // Found by probing: machine words and fee talk around a purchase
        {"GBP", "Sample Bank", "£45.00 ATM Sample Deli"},
        {"GBP", "Sample Bank", "£45.00 Cash Withdrawal Sample Deli"},
        {"GBP", "Sample Bank", "£45.00 at Sample Deli ATM"},
        {"GBP", "Sample Bank", "£45.00 at Sample Gym ATM"},
        {"GBP", "Sample Bank", "£45.00 at Dr ATM"},
        {"GBP", "Sample Bank", "£12.00 Sample Cafe next to ATM"},
        {"GBP", "Sample Bank", "£12.00 Cafe ATM withdrawal fee waived"},
        {"GBP", "Sample Bank", "£12.00 withdrawn by Sample Gym"},
        {"GBP", "Sample Bank", "£20.00 with Sample ATM card at Sample Cafe"},
        {"GBP", "Sample Bank", "Cash withdrawal card: £20.00 Sample Cafe"},
        {"GBP", "Sample Bank", "£45.00 withdrawn: ATM Supplies Ltd"},
        {"GBP", "Cash withdrawal", "£20.00 Sample Cafe"},
        {"DKK", "Bank", "Hævet 45 kr. hos Sample Automat"},
        {"DKK", "Bank", "Hævet 45 kr. hos Automaten ApS"},
        {"DKK", "Bank", "45 kr. hos Automaten"},
        {"EUR", "Bank", "Abhebung 9 € Automat Sample GmbH"},
    };

    /** Not cash either, but not necessarily a purchase: failed, pending, returned, offered. */
    private static final String[][] NEITHER = {
        {"GBP", "Sample Bank", "Card purchase £18.00 at Sample Stores. Cashback £30.00"},
        {"DKK", "Bank", "Køb 150,00 kr. hos Sample Marked inkl. kontant udbetaling 100 kr."},
        {"DKK", "Bank", "Hævekort fornyet, pris 100 kr."},
        {"GBP", "Sample Card", "Get £10 cashback on your next cash withdrawal"},
        {"GBP", "Sample Bank", "ATM withdrawal of £20 was not completed"},
        {"USD", "Sample Bank", "ATM withdrawal of $20 could not be completed"},
        {"USD", "Sample Bank", "Your ATM withdrawal of $20 has been returned"},
        {"EUR", "Beispielbank", "Bargeldabhebung 50 € nicht möglich"},
        {"EUR", "Banco Ejemplo", "Retiro de cajero no completado 20 €"},
        {"CNY", "示例银行", "ATM取款200元未成功"},
        {"DKK", "Bank", "Kontanthævning 500 kr. ikke gennemført"},
        {"SEK", "Banken", "Kontantuttag 500 kr kunde inte genomföras"},
        {"NOK", "Banken", "Kontantuttak 500 kr ble ikke gjennomført"},
        {"EUR", "Banque Exemple", "Retrait DAB de 40 € non abouti"},
        {"EUR", "Banque Exemple", "Retrait DAB de 40 € en attente"},
        {"GBP", "Sample Bank", "Pending: cash withdrawal £20.00"},
        {"GBP", "Sample Bank", "Did you withdraw £200 at an ATM? Reply Y or N"},
        {"GBP", "Sample Bank", "Attempted ATM withdrawal of £200"},
        {"GBP", "Sample Bank", "ATM withdrawals under £200 are free"},
        {"GBP", "ATM Records", "£9.00 off your next order"},
        {"DKK", "Bank", "Gratis kontanthævning for 500 kr. i næste uge"},
        {"EUR", "Beispielbank", "Kostenlose Bargeldabhebung bis 200 €"},
    };

    /** The only text of the older cases that is a withdrawal; 2.2 lists it in the changelog. */
    private static final String NAMED = "Hævet 200,00 kr. i Automaten på Torvet";

    private static int corpus;

    public static int purchases() {
        return PURCHASES.length;
    }

    public static int neither() {
        return NEITHER.length;
    }

    public static int corpus() {
        return corpus;
    }

    /** One line per failing text; empty when everything passes. */
    public static List<String> failures() {
        List<String> out = new ArrayList<>();
        for (String[] c : PURCHASES) {
            unclaimed(out, c[0], c[1], c[2]);
            if (PurchaseParser.parse(c[1], c[2], c[0]) == null) out.add("not a purchase: " + c[1] + " | " + c[2]);
        }
        for (String[] c : NEITHER) unclaimed(out, c[0], c[1], c[2]);
        corpus = 0;
        older(out);
        hostile(out);
        return out;
    }

    private static void unclaimed(List<String> out, String home, String title, String text) {
        Withdrawals.Withdrawal w = Withdrawals.parse(title, text, home);
        if (w != null) out.add("claimed: " + title + " | " + text + " -> " + w);
    }

    /** Every input of ParserCases and Baseline20Cases. Their tables are private, so they are read by reflection. */
    private static void older(List<String> out) {
        try {
            for (Object c : (List<?>) field(ParserCases.class, null, "CASES")) {
                Class<?> type = c.getClass();
                old(out, (String) field(type, c, "home"), (String) field(type, c, "title"), (String) field(type, c, "text"));
            }
            for (String name : new String[] {"KNOWN", "INNOCENT"}) {
                for (String[] row : (String[][]) field(Baseline20Cases.class, null, name)) old(out, row[0], row[1], row[2]);
            }
        } catch (ReflectiveOperationException e) {
            out.add("the older cases cannot be read: " + e);
        }
    }

    private static Object field(Class<?> type, Object of, String name) throws ReflectiveOperationException {
        Field f = type.getDeclaredField(name);
        f.setAccessible(true);
        return f.get(of);
    }

    private static void old(List<String> out, String home, String title, String text) {
        corpus++;
        if (!NAMED.equals(text)) unclaimed(out, home, title, text);
    }

    /** 100,000 characters of the words the patterns look for. */
    private static void hostile(List<String> out) {
        String[] pieces = {"fee 1 ", "ATM ", "hos ", "du hast ", "1.000 ", "(", "a ", "取款", "kr. A", " ", "cash withdrawal £5 "};
        long start = System.nanoTime();
        for (String piece : pieces) {
            StringBuilder big = new StringBuilder("Cash withdrawal £5.00 ");
            while (big.length() < 100_000) big.append(piece);
            unclaimed(out, "GBP", "Bank", big.substring(0, 100_000));
            unclaimed(out, "GBP", big.substring(0, 100_000), "£5.00");
            // Just short enough to be read in full.
            Withdrawals.parse("Bank", big.substring(0, 390), "GBP");
        }
        long ms = (System.nanoTime() - start) / 1_000_000;
        if (ms > 5000) out.add("long input took " + ms + " ms");
    }
}
