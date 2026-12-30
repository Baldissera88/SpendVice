package dk.baldissera.spendvice;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Turns the title and text of a payment notification into a purchase.
 * Plain Java with no Android imports, so it can be tested on any JDK.
 * Understands English, Danish, Swedish, Norwegian, German, Spanish, French and Chinese.
 */
public final class PurchaseParser {

    public static final class Parsed {
        public final double amount;
        public final String currency;
        public final String merchant;
        /**
         * What the bank charged in the user's home currency for a purchase in another currency,
         * or 0 when the text does not say.
         */
        public final double home;

        Parsed(double amount, String currency, String merchant, double home) {
            this.amount = amount;
            this.currency = currency;
            this.merchant = merchant;
            this.home = home;
        }

        @Override
        public String toString() {
            return amount + " " + currency + " '" + merchant + "'" + (home > 0 ? " = " + home + " home" : "");
        }
    }

    private static final int MAX_MERCHANT = 60;
    private static final int FLAGS = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE;

    // Currencies that share a symbol: the home currency wins when it is one of them.
    private static final Set<String> KRONE = set("DKK", "SEK", "NOK", "ISK");
    private static final Set<String> DOLLAR = set("USD", "CAD", "AUD", "NZD", "SGD", "HKD", "MXN");
    private static final Set<String> RUPEE = set("INR", "PKR", "LKR", "NPR", "MUR");

    private static final String CODES =
        "DKK|SEK|NOK|ISK|EUR|USD|GBP|CHF|PLN|CZK|HUF|RON|BGN|RSD|UAH|RUB|TRY|GEL"
            + "|JPY|CNY|HKD|TWD|MOP|KRW|SGD|THB|MYR|IDR|PHP|VND|INR|PKR|LKR|NPR|BDT"
            + "|AUD|NZD|CAD|MXN|BRL|ARS|CLP|COP|PEN|UYU"
            + "|AED|SAR|QAR|KWD|BHD|OMR|JOD|ILS|EGP|MAD|TND|ZAR|KES|NGN|GHS|TZS|MUR";

    // "Not glued to a Latin letter". Chinese characters may touch a code, as in "支付CNY12".
    private static final String LETTER = "[A-Za-z\\u00c0-\\u024f]";

    private static final String CURRENCY =
        "(?:(?<!" + LETTER + ")(?:(?:US|CA|AU|NZ|HK|SG|NT|MX|C|A|S|R)\\$|CN¥|JP¥|CN￥"
            + "|(?:" + CODES + "|RMB|[Kk]r\\.|[Kk]r|KR|[Kk]roner|[Kk]ronor|zł|Kč|Ft|SFr\\.|Fr\\.|Rs\\.|Rs"
            + "|[Ee]uros?|EUROS?|[Yy]uan|[Yy]en)(?!" + LETTER + "))"
            + "|人民币|日元|日圆|美元|港元|港币|欧元|英镑|韩元|澳元|泰铢|元|円"
            + "|[€$£¥￥฿₹₩₺₽₴₪₫₱])";

    // A thousands separator is followed by exactly three digits, a decimal separator by one or two.
    // The second form is the Indian grouping, 1,23,456.
    private static final String NUMBER =
        "(?<![\\d.,])(?:\\d{1,2}(?:,\\d{2})+,\\d{3}(?!\\d)|\\d{1,3}(?:[ .,']\\d{3}(?!\\d))+|\\d+)(?:[.,]\\d{1,2})?(?!\\d)";

    // "49,-", "49.-" and "49.–" all mean a whole amount.
    private static final String WHOLE = "(?:,-|,–| ?\\.-| ?\\.–)?";

    private static final Pattern BEFORE = Pattern.compile("(" + CURRENCY + ") ?([-−+]?) ?(" + NUMBER + ")");
    private static final Pattern AFTER = Pattern.compile("(" + NUMBER + ")" + WHOLE + " ?(" + CURRENCY + ")");

    private static final String EITHER =
        "[-−]? ?(?:(" + CURRENCY + ") ?[-−]?(" + NUMBER + ")|(" + NUMBER + ")" + WHOLE + " ?(" + CURRENCY + "))";
    private static final String ABOUT = "(?:(?:≈|~|=|approx\\.?|about|ca\\.?|circa|env\\.|aprox\\.?|约|折合) ?)?";
    /** "A (B)" */
    private static final Pattern IN_BRACKETS = Pattern.compile("^\\.? ?\\( ?" + ABOUT + EITHER + "\\.? ?\\)");
    /** "A = B" */
    private static final Pattern EQUALS = Pattern.compile("^ ?(?:=|≈) ?" + EITHER);
    // "A, B" only when nothing but the end of the sentence or the shop follows, so that
    // "12 USD, 500 DKK left" is not read as two prices.
    private static final Pattern AFTER_COMMA = Pattern.compile(
        "^\\.?, " + ABOUT + EITHER + "(?=$|[.;!](?: |$)|\\n| (?:at|hos|bei|chez|i|på|en|à|to|til|till) | [·•|])");

    private static final Pattern DECIMALS = Pattern.compile("[.,]\\d{1,2}$");
    private static final Pattern NEXT_AMOUNT = Pattern.compile("^ ?\\d[\\d .']*[.,]\\d{1,2}(?!\\d)");
    // A code right next to an ambiguous symbol settles it: "$12.00 USD", "129 kr SEK", "USD $5".
    private static final Pattern CODE_AFTER = Pattern.compile("^ ?(" + CODES + ")(?!" + LETTER + "| ?\\d)");
    private static final Pattern CODE_BEFORE = Pattern.compile("(?<!" + LETTER + ")(" + CODES + ") ?$");

    // Money coming in, requests, failures, confirmations and account messages are not purchases.
    // Words that could be part of a shop name must start a word, so that "Fløng" still counts.
    private static final Pattern IGNORE = Pattern.compile(
        // English
        "received|refund|reimburs|request|declined|failed|unsuccessful|rejected|cancell?ed|reversed|insufficient"
            + "|sent you|paid you|(?<!\\p{L})(?:deposit(?:ed)?|salary|payroll|credited|topped up|top-up|exchanged)(?!\\p{L})"
            + "|money added|added money|cashback|reminder|verify|verification|one-time (?:code|passcode|password)|security code"
            + "|(?<!\\p{L})approve(?!d)|confirm (?:your|the|this|that|it)|upcoming|scheduled|will be (?:charged|debited|taken)"
            + "|(?<!\\p{L})(?:is|payment) due(?!\\p{L})|budget (?:alert|limit)|of your [^.\\n]{0,30}budget"
            + "|(?<!\\p{L})(?:save|earn|win|get|spar|vind|få|spara|vinn|gana|gagnez) (?:up to|op til|upp till|opp til|bis zu|hasta|jusqu)"
            // Danish
            + "|modtaget|modtog|refunder|tilbagef|tilbagebetal|anmod|afvist|mislykk|annuller|har sendt dig|sendte dig"
            + "|indbetal|indsat|udbetal|(?<!\\p{L})løn(?!n?s?konto)|påmind|bekræft(?!et|else)|godkend(?!t|else)|engangskode"
            + "|forfalder|vil blive trukket|ikke dækning"
            // Swedish
            + "|mottagit|mottagen|mottog|du har fått|återbetal|begäran|begär |nekad|nekades|avböjd|misslyck|har skickat|skickade dig"
            + "|insättning|(?<!\\p{L})lön(?!e?s?konto)|påminn|verifier|bekräfta|förfaller|kommande betalning|makulera"
            // Norwegian
            + "|mottatt|mottok|refusjon|tilbakebetal|forespør|(?<!\\p{L})ber om|avvist|avslått|mislykte|sendt deg|sendte deg"
            + "|innskudd|innbetal|påminnelse|bekreft(?!et|else)|godkjenn|forfaller"
            // German
            + "|(?<!\\p{L})erhalten|empfangen|rückerstatt|(?<!\\p{L})erstatt|gutschrift|gutgeschrieben|zahlungsanforderung|angefordert"
            + "|zahlungsanfrage|abgelehnt|fehlgeschlagen|storniert|(?:hat|haben) dir [^\\n]{0,40}(?:gesendet|geschickt)"
            + "|einzahlung|(?<!\\p{L})(?:gehalt|lohn)(?!\\p{L})|erinnerung|bestätige(?!\\p{L})|fällig|aufgeladen"
            // Spanish
            + "|recibid[oa]|recibiste|reembols|devoluci[oó]n|solicit|rechazad|denegad|fallid|cancelad|anulad|te ha enviado|te envi[oó]"
            + "|te ha pagado|(?<!\\p{L})(?:ingreso|n[oó]mina)(?!\\p{L})|abono en (?:tu |su )?cuenta|recordatorio|verifica"
            + "|confirma (?:tu|el|que)"
            // French. "Reçu" alone also means "receipt".
            + "|(?:avez|as) reçu|(?:virement|paiement|argent) reçu|vous a (?:envoyé|payé|versé)|t['’]a (?:envoyé|payé)|rembours"
            + "|demande (?:de |d['’])|vous demande|refusée?|échoué|(?<!\\p{L})échec|annulée?(?!\\p{L})|(?<!\\p{L})salaire"
            + "|(?<!\\p{L})rappel(?!\\p{L})|vérifi|dépôt|confirmez"
            // Someone else paying you (assumed phrasings)
            + "|(?:betalt|betalat|vippset|swishat|overført|överfört) (?:(?:lige|just) )?(?:dig|deg)(?!\\p{L})"
            + "|(?<!kvittering )(?<!kvitto )(?<!receipt )(?<!\\p{L})(?:betalt|betalat|vippset|swishat|sendt|skickat|overført|överfört|sent|paid|transferred)"
            + "(?!\\p{L})[^.!\\n]{0,40} (?:til dig|til deg|till dig|to you)(?!\\p{L})"
            + "|\\d ?(?:kr\\.?|dkk|sek|nok)? (?:til dig|til deg|till dig|to you)(?!\\p{L})"
            + "|(?:hat|haben) dir [^\\n]{0,40}(?:überwiesen|bezahlt)"
            // Codes that confirm a payment which has not happened yet
            + "|(?<!\\p{L})(?:din|dein|ihr|your|votre|tu) (?:(?:sms|sikkerheds|sikkerhets|säkerhets|bekræftelses|payment|login)[- ]?)?(?:kode|kod|code|código)(?!\\p{L})"
            + "|(?<!\\p{L})(?:kode|kod|code|código) (?:til|till|för|for|pour|para) [^\\n]{0,40} (?:er|är|is|est|es) \\d{4,8}(?!\\d)"
            // Chinese
            + "|收到|到账|入账|收入|转入|退款|退回|请求|收款(?!方|人|商户)|拒绝|失败|已取消|工资|还款提醒|验证|待支付|待付款|充值|请确认",
        FLAGS);

    /**
     * "200 kr. fra Peter": nothing but an amount and who it came from. Text about the user's own
     * account or card ("from your account") is not meant.
     */
    private static final Pattern FROM_SOMEONE = Pattern.compile(
        "^\\+? ?" + EITHER + "\\.? (?:fra|från|from) (?!(?:din|dit|ditt|your|my|min|mit|mitt|the)(?!\\p{L}))"
            + "(?![^\\n]*(?:konto|kort|card|account| hos | at | til | till | to | på ))\\p{L}[^\\d\\n]{0,40}$", FLAGS);

    /** A refusal in the account part of a wallet text, where other words are just the account's name. */
    private static final Pattern REFUSED = Pattern.compile(
        "declined|failed|rejected|afvist|mislykk|nekad|misslyck|avvist|abgelehnt|fehlgeschlagen|rechazad|denegad|refusé|échoué|失败", FLAGS);

    // Google Wallet style: the title is the shop and the text is "<amount> with <the user's name for the card>".
    static final Pattern WALLET = Pattern.compile(
        "^" + EITHER + "\\.?(?: ?\\([^)\\n]{1,30}\\))? (?i:with|med|mit|con|avec) (.{1,60})$");

    static final Set<String> GENERIC_TITLES = set(
        "google wallet", "wallet", "google pay", "gpay", "samsung wallet", "samsung pay", "apple pay", "mobilepay", "vipps",
        "swish", "twint", "paypal", "wise", "n26", "klarna", "alipay", "wechat pay", "支付宝", "微信支付", "云闪付", "支付成功",
        "付款成功", "支付通知", "支付助手", "betaling", "betalinger", "payment", "køb", "kjøp", "köp", "purchase", "kortbetaling",
        "kortkøb", "kortköp", "kortkjøp", "betalning", "kortbetalning", "zahlung", "kartenzahlung", "bezahlt", "pago", "compra",
        "paiement", "achat", "transaktion", "transaksjon", "transaction", "transacción", "kvittering", "kvitto", "quittung",
        "recibo", "reçu", "notifikation", "du har betalt", "betaling gennemført", "payment successful", "payment sent",
        "you paid", "paid", "new transaction", "card transaction");

    static final Pattern BANKISH = Pattern.compile(
        "bank|banco|banque|sparekasse|sparkasse|nordea|nykredit|lunar|revolut|arbejdernes|mobilepay|vipps|银行|支付|付款|交易|消费"
            + "|(?<!\\p{L})(?:n26|wise|paypal|card|carte|tarjeta|karte|kort|kortet|konto|visa|mastercard|dankort|betaling|betalt|betalning"
            + "|bezahlt|zahlung|kartenzahlung|swish|purchase|pago|paiement|køb|köp|kjøp|compra|achat|payment)(?!\\p{L})",
        FLAGS);

    /** Banks and payment apps: never a shop, not even as the title of a wallet-style text. */
    private static final Pattern BANK_NAME = Pattern.compile(
        "(?<!\\p{L})(?:bank|banken|banco|banque|sparekasse|sparkasse|nordea|nykredit|lunar|revolut|n26|wise|paypal)(?!\\p{L})|银行", FLAGS);

    // "Merchant: X" and its translations. The most reliable way a text names the shop.
    static final Pattern LABELLED = Pattern.compile(
        "(?:(?<!\\p{L})(?:merchant|butik|forretning|händler|comercio|commerçant|butikk)|商户名称|商户|收款方|商家) ?: ?", FLAGS);

    // "hos X" and friends: the one that comes first in the text wins.
    private static final Pattern STRONG = Pattern.compile(
        "(?:(?<![\\p{L}\\d])(?:hos|bei|chez|at|@) |(?:在|向) ?)(?=[\\p{L}\\d])", FLAGS);

    // Weaker words, tried in this order. The last group also ends ordinary phrases ("Kiosken på Torvet"),
    // so there the first in the text wins. "an" and "a" are also English articles, so they count only
    // after a German or Spanish payment word or a currency.
    private static final Pattern[] WEAK = {
        preposition("(?<![\\p{L}\\d])(?:(?:zahlung|bezahlt|gezahlt) an|€ an|EUR an|CHF an)"),
        preposition("(?<![\\p{L}\\d])(?:(?:pago|pagado|pagaste|compra) a|€ a)"),
        preposition("(?<![\\p{L}\\d])à"),
        preposition("(?<![\\p{L}\\d])(?:till|til)"),
        preposition("(?<![\\p{L}\\d])to"),
        preposition("(?<![\\p{L}\\d])(?:på|en|i)"),
    };

    static final Pattern NOT_A_MERCHANT = Pattern.compile(
        "^(?:din|dit|ditt|dine|deg|dig|your|you|the|alt|dag|går|pay|betale|betala|dein|deine|deinem|deiner|ihr|ihre|ihrem|tu|su|votre|ton|ta"
            + "|支付|付款|您|你)(?!" + LETTER + ")|^\\d{1,2} ?(?:[:.h]|/)\\d{1,2}",
        FLAGS);

    // Only the start of a shop name: from here on the text is about something else.
    // A full stop ends the name, except inside it as in "Booking.com".
    private static final Pattern END = Pattern.compile(
        "\\.(?= |$)|,| exchange rate| valutakurs| vekselkurs| växelkurs| wechselkurs| taux de change| tipo de cambio| markup "
            + "| med | mit | con | avec | with | using | via | for | för | für | pour | den | on | über "
            + "| (?:am|um|le|el|på|à|de|a las) (?=\\d|kr|[A-Z]{3} )| på (?=\\d)| kl\\. | [-–] | \\(|[!;:|•*·](?= |$)| ?[•·]"
            + "| saldo| balance| was | wurde | er gennemført| gesendet| bezahlt| gezahlt"
            + "|消费|支付|付款|交易|支出|成功|使用|。|,",
        Pattern.CASE_INSENSITIVE);

    // A balance is only a reason to skip when it introduces the amount:
    // "Saldo: 5.000 kr" is no purchase, "Køb 129 kr. Saldo 5.000 kr" is.
    private static final Pattern BALANCE = Pattern.compile(
        "(?<!\\p{L})(?:saldo|balance|solde(?!s)|kontostand|rådighed|disponib|disponible|verfügbar|available)|余额(?!宝|支付)", FLAGS);
    private static final int BALANCE_REACH = 40;

    // A spending summary, "you have spent 450 kr. this month", is no purchase: it would count
    // everything twice. But a lost purchase is worse, so it is only dropped when nothing in the
    // notification could be a shop: the title is a bank, a wallet, the app itself or the summary,
    // and the only words are the amount and those below.
    private static final String PERIOD_WORDS =
        "today(?:['’]s)?|this (?:week|month|year)(?:['’]s)?|so far|in total"
            + "|i ?dag|(?:i )?denne (?:uge|uke[n]?|uka|måned(?:en)?)|i år|indtil (?:nu|videre)|hittil|så langt|i alt|totalt"
            + "|dagens|ugens|ukens|månedens|månadens|veckans"
            + "|den här (?:veckan|månaden)|denna (?:vecka[n]?|månad(?:en)?)|hittills"
            + "|heute|(?:in )?diese[rn]? [Ww]oche|diesen [Mm]onat|in diesem (?:[Mm]onat|[Jj]ahr)|dieses [Jj]ahr|bisher|insgesamt"
            + "|hoy|esta semana|este (?:mes|año)|hasta ahora|en total"
            + "|aujourd['’]hui|cette (?:semaine|année)|ce mois(?:-ci)?|jusqu['’]ici|au total";
    private static final String PERIOD_HAN = "今天|今日|本周|本月|今年|目前|共计|合计|总计";
    private static final Pattern PERIOD = Pattern.compile(
        "(?<!\\p{L})(?:" + PERIOD_WORDS + ")(?!\\p{L})|" + PERIOD_HAN, FLAGS);
    private static final Pattern SPENDING = Pattern.compile(
        "(?<!\\p{L})(?:spent|spend(?:ing)?|brugt|brukt|forbrug|forbruk|spenderat|använt|gjort av med|utgifter"
            + "|ausgegeben|ausgaben|gastad[oa]s?|gastaste|gastos?|dépensée?|dépenses)(?!\\p{L})|消费|支出|花费|花了",
        FLAGS);
    private static final Pattern SUMMARY_FILLER = Pattern.compile(
        "(?<!\\p{L})(?:you(?:['’]ve| have)?|your|already|now|a total of|is|du hast|du har|har du|du|dit|ditt|din|er|är|allerede|nu|nå|redan"
            + "|hast du|sie haben|haben sie|deine|ihre|schon|bereits|has|ha|llevas|tu as|tus?|ya"
            + "|vous avez|avez-vous|as-tu|vos|tes|déjà)(?!\\p{L})"
            + "|(?-i:at (?:least|most|all))(?!\\p{L})|您|你|已经|已|累计|一共|总共|共|了",
        FLAGS);
    // Banks and wallets whose name does not say so, as a whole title. Used by the summary veto only.
    private static final Set<String> SENDERS = set(
        "monzo", "starling", "bunq", "curve", "chase", "monese", "vivid", "nubank", "boursorama", "boursobank", "ing", "dkb",
        "comdirect", "swedbank", "seb", "handelsbanken", "danske", "jyske", "dnb", "sparebank 1", "bbva", "caixabank",
        "santander", "cash app", "wechat", "微信");
    // "今天消费100元" alone is how some banks report one purchase, so a day needs one of these too.
    private static final Pattern CHINESE_DAY = Pattern.compile("今天|今日");
    private static final Pattern CHINESE_SUM = Pattern.compile("累计|共|合计|总计|已|花|支出");
    private static final Pattern SENTENCE_END = Pattern.compile(
        "[.!?](?= \\p{Lu})|[!?。\n]| [-–—·•|] |(?<=[\\u4e00-\\u9fff]), ");

    private static final Pattern LEFTOVER = Pattern.compile("[\\p{L}\\d]");

    // "You've spent £5 at Example Shop": the shop is in the text, the title is the bank's.
    private static final Pattern SPENT_AT = Pattern.compile(
        "^(?i:you(?:['’]ve| have)? spent) " + EITHER + " (?i:at) (?=[\\p{Lu}\\d])");
    // "at least £5", "at all": no shop.
    private static final Pattern AT_NOTHING = Pattern.compile("^(?:least|most|all)(?!\\p{L})");

    // What can follow a shop's name in a sentence: a period, or the German verb. Only in small
    // letters and only at the very end, so that "Example Today" and "Hoy Bar" keep their names.
    private static final Pattern NAME_TAIL = Pattern.compile(
        "(?<=\\S)(?: +(?:" + PERIOD_WORDS + "|bezahlt|ausgegeben|gezahlt|abgebucht))+$");
    // In front of it must be something that stands as a name by itself: "bar hoy" stays whole.
    private static final Pattern NAME_ENOUGH = Pattern.compile("(?<!\\p{L})\\p{Lu}|\\S +\\S");
    // Chinese has no spaces, so "便利店今日" is only cut when the payment is told right after it.
    private static final Pattern HAN_TAIL = Pattern.compile("(?<=\\S) *(?:" + PERIOD_HAN + ")$");
    private static final Pattern PAYMENT_FOLLOWS = Pattern.compile(
        "^[ ,.]*(?:消费|支付|付款|交易|支出|退款|退回|\\d{1,2}[:点时])");

    private PurchaseParser() {}

    private static final class Amount {
        int start = Integer.MAX_VALUE;
        int end;
        String number;
        String symbol;
    }

    /**
     * @param home the user's home currency (ISO 4217). Decides what "kr", "$" and "¥" mean, and
     *             which of two amounts is the one the bank charged. Null or empty means DKK.
     */
    public static Parsed parse(String title, String text, String home) {
        return parse(title, text, home, null);
    }

    /** As above, knowing the name of the app that posted the notification. */
    public static Parsed parse(String title, String text, String home, String app) {
        String own = home == null || home.trim().isEmpty() ? "DKK" : home.trim().toUpperCase(Locale.ROOT);
        String head = clean(title);
        String body = clean(text);
        String all = head + "\n" + body;
        String shopTitle = head;

        Matcher wallet = WALLET.matcher(body);
        boolean walletShape = wallet.find();
        if (walletShape) {
            // The account can be called anything ("Lønkonto", "Salary", "Refunds"), so only refusals count there.
            String said = head + "\n" + body.substring(0, wallet.start(5));
            if (IGNORE.matcher(said).find() || REFUSED.matcher(wallet.group(5)).find()) return null;
            if (Refunds.vetoesPurchase(head, body.substring(0, wallet.start(5)))) return null;
        } else if (IGNORE.matcher(all).find() || FROM_SOMEONE.matcher(head).find() || FROM_SOMEONE.matcher(body).find()
                || Refunds.vetoesPurchase(head, body) || isSummary(head, body, own, clean(app))) {
            return null;
        }

        // In a wallet-style text the amount is in the text, whatever the shop in the title is called.
        if (walletShape) {
            head = "";
            all = body;
        }
        Parsed money = money(head, all, own);
        if (money == null) return null;
        return new Parsed(money.amount, money.currency, merchant(shopTitle, body, walletShape), money.home);
    }

    /**
     * The amount, currency and home-currency charge of cleaned text, without asking what kind of
     * notification it is. The shop is left empty. Refunds reads its amounts with this too.
     *
     * @param head the title as it starts {@code all}, or "" when {@code all} is only the text
     */
    static Parsed money(String head, String all, String own) {
        Amount found = firstAmount(all, own);
        if (found == null) return null;
        if (isBalance(head, all, found.start)) return null;
        double amount = toNumber(found.number);
        if (!(amount > 0) || amount > 100_000_000) return null;

        String currency = currencyOf(found.symbol, own);
        int end = found.end;
        if (isShared(found.symbol)) {
            Matcher code = CODE_AFTER.matcher(all.substring(end));
            if (code.find() && sameFamily(currency, code.group(1))) {
                currency = code.group(1);
                end += code.end();
            } else {
                code = CODE_BEFORE.matcher(all.substring(0, found.start));
                if (code.find() && sameFamily(currency, code.group(1))) currency = code.group(1);
            }
        }

        // "1 EUR = 7,46 DKK" states an exchange rate, not a price.
        if (amount == 1 && EQUALS.matcher(all.substring(end)).find()) return null;

        // "530,75 DKK (790,00 SEK)": the bank shows what it charged and the price in the shop's currency.
        double charged = 0;
        String rest = all.substring(end);
        for (Pattern shape : new Pattern[] {IN_BRACKETS, EQUALS, AFTER_COMMA}) {
            Matcher second = shape.matcher(rest);
            if (!second.find()) continue;
            boolean codeFirst = second.group(1) != null;
            double other = toNumber(codeFirst ? second.group(2) : second.group(3));
            String otherCurrency = currencyOf(codeFirst ? second.group(1) : second.group(4), own);
            if (other > 0 && !otherCurrency.equals(currency)) {
                if (currency.equals(own)) {
                    charged = amount;
                    amount = other;
                    currency = otherCurrency;
                } else if (otherCurrency.equals(own)) {
                    charged = other;
                }
            }
            break;
        }
        return new Parsed(amount, currency, "", charged);
    }

    private static Set<String> set(String... values) {
        return new HashSet<>(Arrays.asList(values));
    }

    private static Pattern preposition(String word) {
        return Pattern.compile(word + " (?=[\\p{L}\\d])", FLAGS);
    }

    static String clean(String value) {
        if (value == null) return "";
        // Non-breaking, thin, narrow and ideographic spaces become plain spaces,
        // and Chinese full-width punctuation becomes the ordinary kind.
        return value.replaceAll("[\\u00a0\\u2007\\u2009\\u202f\\u3000\\t]", " ")
            .replaceAll("[\\u200e\\u200f\\u2066-\\u2069]", "")
            .replace('（', '(').replace('）', ')').replace('：', ':')
            .replace("，", ", ").replace("！", "! ").replace("；", "; ")
            // Swiss thousands separator: 1’250.00
            .replaceAll("(?<=\\d)’(?=\\d{3})", "'")
            .replaceAll("\\s+", " ")
            .trim();
    }

    /** Whether the amount that would be read is what was spent over a period, with no shop named. */
    private static boolean isSummary(String head, String body, String own, String app) {
        boolean inTitle = hasAmount(head);
        // With the summary in the title, any text may name the shop. Otherwise the title may.
        if (inTitle ? LEFTOVER.matcher(body).find() : mayBeShop(head, app)) return false;
        String value = inTitle ? head : body;
        Amount found = firstAmount(value, own);
        if (found == null) return false;
        for (String part : new String[] {head, body}) {
            if (!after(LABELLED, part).isEmpty() || !after(STRONG, part).isEmpty()) return false;
        }
        int from = 0;
        int to = value.length();
        Matcher end = SENTENCE_END.matcher(value);
        while (end.find()) {
            if (end.end() <= found.start) {
                from = end.end();
            } else if (end.start() >= found.end) {
                to = end.start();
                break;
            }
        }
        // "... today - Example Shop": text beside the sentence may name the shop.
        if (LEFTOVER.matcher(value.substring(0, from) + value.substring(to)).find()) return false;
        String after = value.substring(found.end, to);
        // "人民币812.50元" names the currency twice.
        if (after.startsWith("元")) after = after.substring(1);
        String said = value.substring(from, found.start) + " " + after;
        if (!PERIOD.matcher(said).find() || !SPENDING.matcher(said).find()) return false;
        if (CHINESE_DAY.matcher(said).find() && !CHINESE_SUM.matcher(said).find()) return false;
        for (Pattern words : new Pattern[] {PERIOD, SPENDING, SUMMARY_FILLER}) {
            said = words.matcher(said).replaceAll(" ");
        }
        return !LEFTOVER.matcher(said).find();
    }

    private static boolean mayBeShop(String title, String app) {
        String name = title.replaceAll("^[^\\p{L}\\p{N}]+|[^\\p{L}\\p{N}]+$", "");
        String lower = name.toLowerCase(Locale.ROOT);
        return !(name.isEmpty() || title.equalsIgnoreCase(app) || GENERIC_TITLES.contains(lower) || SENDERS.contains(lower)
            || BANKISH.matcher(name).find() || BANK_NAME.matcher(name).find());
    }

    private static boolean isBalance(String head, String all, int amountAt) {
        Matcher m = BALANCE.matcher(all);
        while (m.find() && m.start() < amountAt) {
            // "New Balance" as a shop name in the title says nothing about the amount in the text.
            boolean otherLine = m.start() < head.length() && amountAt > head.length();
            if (otherLine) {
                if (m.end() == head.length() && !head.toLowerCase(Locale.ROOT).startsWith("new ")) return true;
            } else if (amountAt - m.end() <= BALANCE_REACH) {
                return true;
            }
        }
        return false;
    }

    /** The amount that starts first. Returns null if there is none, or if it is marked as incoming with "+". */
    private static Amount firstAmount(String all, String home) {
        Amount best = new Amount();
        boolean incoming = false;

        Matcher m = BEFORE.matcher(all);
        while (m.find()) {
            String symbol = m.group(1);
            // Words and Chinese units follow the number. "Fr." is also German for Friday.
            if (symbol.matches("(?i)euros?|yuan|yen") || symbol.equals("元") || symbol.equals("円")) continue;
            if (symbol.equals("Fr.") && !(home.equals("CHF") && DECIMALS.matcher(m.group(3)).find())) continue;
            best.start = m.start();
            best.end = m.end();
            best.symbol = symbol;
            best.number = m.group(3);
            incoming = m.group(2).equals("+") || (m.start() > 0 && all.charAt(m.start() - 1) == '+');
            break;
        }
        m = AFTER.matcher(all);
        while (m.find()) {
            // In "Shop 1234 DKK 45,00" the currency belongs to the number after it.
            if (!DECIMALS.matcher(m.group(1)).find() && NEXT_AMOUNT.matcher(all.substring(m.end())).find()) continue;
            if (m.start() < best.start) {
                best.start = m.start();
                best.end = m.end();
                best.number = m.group(1);
                best.symbol = m.group(2);
                incoming = m.start() > 0 && all.charAt(m.start() - 1) == '+';
            }
            break;
        }
        return best.number == null || incoming ? null : best;
    }

    private static double toNumber(String raw) {
        Matcher decimals = DECIMALS.matcher(raw);
        String whole = raw;
        String fraction = "";
        if (decimals.find()) {
            whole = raw.substring(0, decimals.start());
            fraction = "." + raw.substring(decimals.start() + 1);
        }
        return Double.parseDouble(whole.replaceAll("\\D", "") + fraction);
    }

    /** Whether the symbol is used by more than one currency, so that a code next to it may settle it. */
    private static boolean isShared(String symbol) {
        return symbol.equals("$") || symbol.equals("¥") || symbol.equals("￥") || symbol.startsWith("Rs")
            || symbol.toLowerCase(Locale.ROOT).startsWith("kr");
    }

    private static boolean sameFamily(String currency, String code) {
        if (KRONE.contains(currency)) return KRONE.contains(code);
        if (DOLLAR.contains(currency)) return DOLLAR.contains(code) || code.equals("TWD");
        if (RUPEE.contains(currency)) return RUPEE.contains(code);
        return (currency.equals("CNY") || currency.equals("JPY")) && (code.equals("CNY") || code.equals("JPY"));
    }

    private static String currencyOf(String symbol, String home) {
        switch (symbol) {
            case "€": return "EUR";
            case "£": return "GBP";
            case "$": return DOLLAR.contains(home) ? home : "USD";
            case "¥":
            case "￥": return home.equals("CNY") ? "CNY" : "JPY";
            case "US$": return "USD";
            case "CA$":
            case "C$": return "CAD";
            case "AU$":
            case "A$": return "AUD";
            case "NZ$": return "NZD";
            case "HK$": return "HKD";
            case "SG$":
            case "S$": return "SGD";
            case "NT$": return "TWD";
            case "MX$": return "MXN";
            case "R$": return "BRL";
            case "CN¥":
            case "CN￥":
            case "RMB":
            case "元":
            case "人民币": return "CNY";
            case "JP¥":
            case "円":
            case "日元":
            case "日圆": return "JPY";
            case "美元": return "USD";
            case "港元":
            case "港币": return "HKD";
            case "欧元": return "EUR";
            case "英镑": return "GBP";
            case "韩元": return "KRW";
            case "澳元": return "AUD";
            case "泰铢": return "THB";
            case "฿": return "THB";
            case "₹": return "INR";
            case "₩": return "KRW";
            case "₺": return "TRY";
            case "₽": return "RUB";
            case "₴": return "UAH";
            case "₪": return "ILS";
            case "₫": return "VND";
            case "₱": return "PHP";
            case "zł": return "PLN";
            case "Kč": return "CZK";
            case "Ft": return "HUF";
            case "Fr.":
            case "SFr.": return "CHF";
            case "Rs":
            case "Rs.": return RUPEE.contains(home) ? home : "INR";
            default:
                break;
        }
        String lower = symbol.toLowerCase(Locale.ROOT);
        if (lower.startsWith("kr")) return KRONE.contains(home) ? home : "DKK";
        if (lower.startsWith("euro")) return "EUR";
        if (lower.equals("yuan")) return "CNY";
        if (lower.equals("yen")) return "JPY";
        return symbol;
    }

    static boolean hasAmount(String value) {
        return BEFORE.matcher(value).find() || AFTER.matcher(value).find();
    }

    private static String merchant(String title, String body, boolean walletShape) {
        // Emoji and other marks before a title are decoration.
        String name = title.replaceAll("^[^\\p{L}\\p{N}€$£¥+-]+", "").trim();
        boolean generic = GENERIC_TITLES.contains(name.toLowerCase(Locale.ROOT))
            || (walletShape ? BANK_NAME : BANKISH).matcher(name).find();
        if (!walletShape) {
            Matcher spent = SPENT_AT.matcher(body);
            if (spent.find()) {
                String rest = body.substring(spent.end());
                String shop = withoutTail(cut(rest), rest);
                if (!shop.isEmpty() && !NOT_A_MERCHANT.matcher(shop).find() && !hasAmount(shop)) return trim(shop);
            }
        }
        // In a wallet-style text the title is the shop, even one with "1 Euro" in its name.
        if (!name.isEmpty() && !generic && (walletShape || (!hasAmount(name) && hasAmount(body) && !startsLikeSentence(name)))) {
            return trim(name);
        }
        String[] parts = {body, title};
        for (String part : parts) {
            String found = after(LABELLED, part);
            if (!found.isEmpty()) return found;
        }
        for (String part : parts) {
            String found = after(STRONG, part);
            if (!found.isEmpty()) return found;
        }
        for (Pattern word : WEAK) {
            for (String part : parts) {
                String found = after(word, part);
                if (!found.isEmpty()) return found;
            }
        }
        return "";
    }

    /** The first usable shop name that follows a match of the pattern, or "". */
    private static String after(Pattern pattern, String part) {
        Matcher m = pattern.matcher(part);
        while (m.find()) {
            String rest = part.substring(m.end());
            String candidate = cut(rest);
            if (pattern == STRONG && AT_NOTHING.matcher(candidate).find()) continue;
            candidate = withoutTail(candidate, rest);
            if (!candidate.isEmpty() && !NOT_A_MERCHANT.matcher(candidate).find() && !hasAmount(candidate)) {
                return trim(candidate);
            }
        }
        return "";
    }

    /**
     * The name without a period or a verb after it.
     *
     * @param from the text the name was cut from, starting with it
     */
    static String withoutTail(String name, String from) {
        Matcher han = HAN_TAIL.matcher(name);
        if (han.find()) {
            String after = from.substring(from.indexOf(name) + name.length());
            return PAYMENT_FOLLOWS.matcher(after).find() ? name.substring(0, han.start()) : name;
        }
        Matcher tail = NAME_TAIL.matcher(name);
        if (!tail.find()) return name;
        String front = name.substring(0, tail.start());
        return NAME_ENOUGH.matcher(front).find() ? front : name;
    }

    private static boolean startsLikeSentence(String title) {
        String lower = title.toLowerCase(Locale.ROOT);
        for (String word : new String[] {"hos ", "at ", "til ", "to ", "i ", "bei ", "du ", "you ", "has ", "vous ", "您", "你"}) {
            if (lower.startsWith(word)) return true;
        }
        return false;
    }

    static String cut(String value) {
        Matcher m = END.matcher(value);
        return (m.find() ? value.substring(0, m.start()) : value).trim();
    }

    static String trim(String value) {
        return value.length() <= MAX_MERCHANT ? value : value.substring(0, MAX_MERCHANT).trim();
    }
}
