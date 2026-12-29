package dk.baldissera.spendvice;

import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Recognises cash taken out of a machine or a till. Plain Java with no Android imports.
 * The listener asks after the taught formats and before PurchaseParser, so whatever is claimed here
 * is never seen as a purchase. A missed withdrawal shows up as a purchase the user can correct; a
 * purchase claimed here vanishes into the wallet. Every doubt is therefore decided against claiming.
 *
 * <p>The rules, in order:
 * <ol>
 * <li>Long texts, and texts about a withdrawal that failed, was returned, is pending, is only
 *     offered or talked about, are left alone.</li>
 * <li>A text that speaks of a purchase or a payment is left alone, unless the place of that payment
 *     is itself a cash machine. Cash handed out at a till along with a purchase stays a purchase.</li>
 * <li>Only the statement counts: the sentences up to the first one with an amount. What follows
 *     cannot make a withdrawal.</li>
 * <li>The name of a place or a shop proves nothing, unless it is a cash machine. A machine word is
 *     a whole word that is not the start of a shop's name.</li>
 * <li>A title proves something only when it is a heading such as "Cash withdrawal".</li>
 * </ol>
 */
public final class Withdrawals {

    public static final class Withdrawal {
        /** The cash received, without the fee. */
        public final double amount;
        public final String currency;
        /** The machine's or bank's fee stated in the text, in the same currency, or 0. */
        public final double fee;
        /** Where, or "". */
        public final String place;
        /** What the bank charged for the amount in the home currency of a withdrawal in another one, or 0. */
        public final double home;

        Withdrawal(double amount, String currency, double fee, String place, double home) {
            this.amount = amount;
            this.currency = currency;
            this.fee = fee;
            this.place = place;
            this.home = home;
        }

        @Override
        public String toString() {
            return amount + " " + currency + " fee " + fee + " '" + place + "'" + (home > 0 ? " = " + home + " home" : "");
        }
    }

    private static final int MAX_TEXT = 400;
    private static final int FLAGS = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE;

    private static Pattern of(String pattern) {
        return Pattern.compile(pattern, FLAGS);
    }

    /** Whatever else it says, a text with one of these is not cash that has just been taken out. */
    private static final Pattern VETO = of(
        // Not completed, returned, pending or only attempted
        "not (?:been )?(?:completed?|processed|successful|dispensed|possible)|could ?n[o'’]t|can ?not|can['’]t|unable|wasn['’]t|did ?n[o'’]t"
            + "|returned|pending|on hold|blocked|timed out|interrupted|aborted|attempt|(?<!\\p{L})tried(?!\\p{L})|did you|was this you|is this you"
            + "|nicht (?:möglich|abgeschlossen|durchgeführt|erfolgreich|ausgeführt|ausgezahlt)|abgebrochen|zurück(?:gebucht|gegeben|erstattet)|ausstehend|vorgemerkt|versuch"
            + "|no (?:se )?(?:ha )?(?:pudo|podido|completad|realizad|posible)|devuelt|devoluc|pendiente|intent[oó]"
            + "|non (?:abouti|effectué|autorisé)|n['’]a pas|impossible|en attente|tentative|rendu|restitu"
            + "|ikke (?:gennemført|muligt|lykkedes|gjennomført|mulig)|afbrudt|avbrutt|afventer|venter|forsøg|forsøk|kunne ikke"
            + "|kunde inte|inte (?:genomför|möjlig|lyckades)|avbruten|avbröts|väntande|försök"
            + "|未成功|不成功|未完成|处理中|尝试|无法|tilbagebetal|tilbakeført|återfört"
            // Refused, undone or incoming
            + "|declined|failed|unsuccessful|rejected|cancell?ed|reversed|reversal|refund|insufficient|afvist|mislykk|annuller|ikke dækning"
            + "|tilbageført|nekad|misslyck|avvist|avslått|abgelehnt|fehlgeschlagen|storniert|rechazad|denegad|cancelad|refusée?|échoué"
            + "|annulée?(?!\\p{L})|refunder|återbetal|refusjon|rückerstatt|reembols|rembours|失败|拒绝|退款|退回|冲正|撤销"
            // Money put in
            + "|deposit|indbetal|indsat|insättning|innskudd|innbetal|einzahlung|dépôt|(?<!\\p{L})ingreso|存款|存入"
            // Not yet, or only about it
            + "|will be|vil blive|kommer til at|scheduled|upcoming|request|anmod|reminder|påmind|påminn|erinnerung"
            + "|(?<!\\p{L})(?:limit|limits|grænsen?|gränsen?|grensen?|plafond|límite|maximum|husk|remember)(?!\\p{L})|(?<!\\p{L})max\\.? ?\\d"
            + "|bel[øö]bsgræns|uttagsgräns|uttaksgrense|hævegrænse|verfügungsrahmen|限额|取款码|验证"
            + "|up to|op til|upp till|opp til|bis zu|(?<!\\p{L})hasta |jusqu"
            + "|(?<!\\p{L})(?:can|kan|kannst|können|puedes|pouvez|peux)(?: now| nu| nå| jetzt)?(?: \\p{L}+)? (?:withdraw|hæve|ta ut|abheben|retirar|retirer)"
            + "|available to withdraw|ready to withdraw"
            // Cashback and offers. In the plural it is talk about withdrawals, not one.
            + "|cash ?back|(?<!\\p{L})(?:withdrawals|hævninger|uttagen|abhebungen|retraits|retiradas|retiros)(?!\\p{L})"
            // Moved to an account, which is not cash. 提现 is a wallet balance going to the bank.
            + "|(?<!\\p{L})to (?:your |my |the )?(?:bank|account|iban|savings|card ending)"
            + "|(?<!\\p{L})til (?:din |dit |min |mit )?(?:bankkonto|konto|bank|opsparing|sparekonto)"
            + "|(?<!\\p{L})till (?:ditt |din |mitt |min )?(?:bankkonto|konto|bank|sparkonto)"
            + "|(?<!\\p{L})(?:auf|zu) (?:dein |ihr |mein )?(?:bankkonto|konto|sparkonto)"
            + "|(?<!\\p{L})vers (?:votre |ton |mon )?compte|(?<!\\p{L})a (?:tu |su |mi )?cuenta"
            + "|(?<!\\p{L})from (?:your |my )?(?:savings|investment|pot|vault|wallet balance)|(?<!\\p{L})fra (?:din )?opsparing"
            + "|overfør|överför|överföring|transfer|überw[ei]|virement|transferencia|转账|提现"
            // Direct debits are called withdrawals too.
            + "|direct debit|automatic withdrawal|electronic withdrawal|\\bACH\\b|autogiro|betalingsservice|lastschrift|prélèvement");

    /** The fee, with the words that lead up to it, so that "ATM withdrawal fee 30 kr" is a fee alone. */
    private static final String MONEY =
        "(?:(?:[$€£¥฿]|(?<!\\p{L})(?:DKK|SEK|NOK|ISK|EUR|USD|GBP|CHF|PLN|CZK|HUF|THB|JPY|CNY|RMB|CAD|AUD|TRY|kr\\.?)) ?)?"
            + "\\d{1,3}(?:[ .,']\\d{3})*(?:[.,]\\d{1,2})?(?:,-)?"
            + "(?: ?(?:DKK|SEK|NOK|ISK|EUR|USD|GBP|CHF|PLN|CZK|HUF|THB|JPY|CNY|CAD|AUD|TRY|kr\\.?|kroner|kronor|Kč|zł|Ft|元|[$€£¥฿])(?!\\p{L}))?";

    private static final String FEE_WORD =
        "(?:fees?|surcharge|charge(?!d)|(?:hæve|automat|bank|udbetalings|valuta)?gebyr(?:et)?|(?:uttags|uttaks|automat)?avgift(?:en)?"
            + "|uttaksgebyr|(?:Automaten|Auslands|Abhebe|Bargeld)?(?:gebühr|entgelt)(?:en)?|frais(?: de retrait)?|comisión|手续费)";

    private static final Pattern FEE_LEFT = of("(?<!\\p{L})" + FEE_WORD + "(?!\\p{L})");

    private static final Pattern FEE = of(
        "(?<incl>(?:incl\\.?|including|inkl\\.?|inklusive|inklusiv|incluye|compris|含) ?(?:a |an |en |et |ein |eine |une? )?)?"
            + "(?<lead>(?:(?<!\\p{L})(?:ATM|cash|withdrawal|advance|operator|machine) )*)"
            + "(?:(?<!\\p{L})" + FEE_WORD + "(?: (?:of|on|på|von|de|for|charged))?(?: cajero)?(?: ?[:=])? ?(?<after>" + MONEY + ")"
            // "$2.50 ATM fee", but not "250 kr. Gebyr 6 kr.", where the fee's amount follows its word.
            + "|(?<before>" + MONEY + ")(?: (?:in|i|de|en))? ?(?:(?:ATM|cash|withdrawal) )*" + FEE_WORD
            + "(?!\\p{L})(?! ?[:=]? ?(?:[$€£¥฿]|[A-Z]{3} |kr\\.? )?\\d))");

    /** What is left of the day's limit, told along with a withdrawal; unlike other talk of limits. */
    private static final Pattern LIMIT_LEFT = of(
        "(?<!\\p{L})(?:remaining|resterende|återstående|gjenstående|verbleibende[sr]?) (?:daily |dags)?(?:limit|grænse|gräns|grense)"
            + "(?: ?[:=])? ?" + MONEY);

    /** A balance and its amount: left out before the amount of the withdrawal is read. */
    private static final Pattern BALANCE = of(
        "(?<!\\p{L})(?:new |ny |nuevo |nouveau |neuer )?(?:saldo|disponibelt|disponibel|balance|available(?: balance)?|kontostand|solde|rådighedsbeløb"
            + "|til rådighed|verfügbar|disponible|余额)(?: (?:is|er|är|ist|est|es|nu|now))?(?: ?[:=])? ?[-−]?" + MONEY);

    /** Words that only ever mean cash in the hand. */
    private static final Pattern STRONG = of(
        "(?<!\\p{L})(?:(?:ATM|cash)[- ](?:cash )?withdrawal|cash (?:was )?withdrawn|withdrawn cash|withdrew cash|ATM cash)(?!\\p{L})"
            + "|kontant(?:hævning|uttag|uttak|udbetaling i automat)|kontant hævning|(?<!\\p{L})(?:hævet|hævede) kontante?r?(?!\\p{L})"
            + "|(?<!\\p{L})kontanter (?:er )?(?:hævet|uttaget|tatt ut)"
            + "|bargeld(?:abhebung|auszahlung|verfügung|bezug)|bargeld abgehoben|geldautomaten(?:abhebung|verfügung|auszahlung)"
            + "|retrait (?:d['’] ?)?(?:en )?(?:espèces|argent liquide)|retrait (?:au |à un |sur un )?(?:DAB|GAB|distributeur)(?!\\p{L})"
            + "|(?:retirada|retiro|disposición|reintegro) (?:de |en )?(?:efectivo|cajero)|efectivo retirado"
            + "|取现|(?:ATM|现金|自动取款机|柜员机)(?:机)?(?:取款|支取)|现金支取|取款(?:人民币|金额|交易)|(?:成功|完成)取款|取款(?: ?[:¥￥]? ?\\d)");

    /** A word for taking out, which needs a machine beside it. */
    private static final Pattern VERB = of(
        "(?<!\\p{L})(?:withdrawal|withdrew|withdrawn|withdrawing|hævet|hævede|hævning|uttag|tagit ut|tog ut|uttak|tatt ut|tok ut|abhebung"
            + "|abgehoben|auszahlung|retrait|retiré|retirado|retirada|retiraste|retiro|reintegro)(?!\\p{L})|取款|支取");

    /** A letter of an alphabet. Chinese is written without spaces, so it must not count here. */
    private static final String LETTER = "[A-Za-z\\u00c0-\\u024f\\u0370-\\u04ff]";

    /** Words that make a name a shop's. */
    private static final String SHOP =
        "(?:caf[eé]s?|coffee|bar|bistro|brasserie|pizza|pizzeria|restaurant(?:e|en)?|shop|store|super ?market|market|mart|marked(?:et)?|marknad(?:en)?"
            + "|markt|kiosk(?:en)?|bakery|bageri(?:et)?|boulangerie|deli|diner|grill(?:en)?|hotell?|burger|sushi|butik(?:ken|en)?|boutique|tienda|magasin"
            + "|express|records|club|pub)(?![A-Za-z\\u00c0-\\u024f])";
    private static final Pattern SHOP_TITLE = of("(?<!" + LETTER + ")" + SHOP + "|商店|便利店|超市|餐|咖啡|酒吧");
    private static final Pattern CJK_SHOP = of("店|超市|餐|咖啡|酒吧|商场|商户");

    private static final String MACHINE_WORD =
        "(?:ATM|cash ?(?:machine|point|dispenser)|(?:hæve|penge|kontant)automat(?:en)?|automat(?:en)?|bankomat(?:en)?"
            + "|uttagsautomat(?:en)?|minibank(?:en)?|geld ?automat(?:en)?|bankautomat(?:en)?|bancomat|cajero(?: autom[aá]tico)?"
            + "|distributeur(?: automatique)?(?: de billets)?|DAB|GAB)";

    /**
     * What may follow a machine word: the end, punctuation, a number, the rest of the sentence about
     * the withdrawal, where the machine is, or the bank that owns it. A name, as in "ATM Pizza" or
     * "Geldautomat Bistro", may not.
     */
    private static final String AFTER_MACHINE =
        "(?= ?$|\\n| ?[.,;:!()·•|]| [-–]| ?\\d| ?[$€£¥฿]| (?:DKK|SEK|NOK|EUR|USD|GBP|CHF|THB|kr) ?\\d"
            + "| (?:på|ved|vid|at|in|on|of|i|bei|de|en|am|an|nr|no|med|mit|with|avec|con|today|por|for|pour|für|um|om|den|el|le|à|kl)(?!\\p{L})"
            // but not "distributeur de boissons" or "cajero de Tienda"
            + "(?! (?:(?:\\p{L}+ )?" + SHOP + "|boissons|snacks|friandises|bebidas))"
            + "| (?:abgehoben|abhebung|withdrawal|hævet|uttag|uttak)(?!\\p{L})"
            + "| (?:(?!" + SHOP + ")\\p{L}+ )?(?:bank|banken|sparekasse|sparkasse|sparbank)(?!\\p{L}))";

    /** A cash machine. A compound such as "Kaffeautomat" is a vending machine and does not count. */
    private static final Pattern MACHINE = of(
        "(?<!" + LETTER + ")" + MACHINE_WORD + "(?!" + LETTER + ")" + AFTER_MACHINE + "|取款机|柜员机");

    /** "You withdrew 500": said to the owner. */
    private static final Pattern YOU = of(
        "(?<!\\p{L})(?:(?:you(?:['’]ve| have)? (?:just )?(?:withdrew|withdrawn))"
            + "|du (?:har (?:lige |nu )?hævet|hævede|har tagit ut|tog ut|har tatt ut|tok ut)"
            + "|du hast(?= [^.!\\n]{0,30}abgehoben)|sie haben(?= [^.!\\n]{0,30}abgehoben)|abgehoben"
            + "|(?:vous avez|tu as) retiré|(?:has|ha) retirado|retiraste)(?!\\p{L})");

    /** What may stand beside "you withdrew" when no machine is named: nothing that could be a shop. */
    private static final Pattern FILLER = of(
        "(?<!\\p{L})(?:DKK|SEK|NOK|EUR|USD|GBP|CHF|THB|kr|kroner|kronor|euro|cash|kontant(?:er)?|bargeld|espèces|efectivo|in|en|today|just now|i dag|idag|heute|hoy"
            + "|du hast|sie haben|abgehoben)(?!\\p{L})|(?:with|med|mit|avec|con) (?:your |dit |ditt |din |deiner |ta |votre |tu )?"
            + "(?:card|kort|karte|carte|tarjeta|dankort|visa|mastercard)(?: ?[•*x.]{1,6} ?\\d{2,4})?");

    /**
     * A card text whose shop is the machine itself, "at ATM Sample Bank" or "hos ATM 1234".
     * "at ATM Pizza" is a shop.
     */
    private static final Pattern AT_MACHINE = of(
        "(?<!\\p{L})(?:at|hos|bei|i|på|en) (?:an? |en |ett |et |einem |un )?"
            + "(?:ATM|bankomat|minibank|hæveautomat|pengeautomat|geldautomat)(?:en)?(?!" + LETTER + ")"
            + "(?= ?$|[.,;·•|]| [-–]| ?\\d| (?:(?!" + SHOP + ")\\p{L}+ )?(?:bank|banken|sparekasse|sparkasse)(?!\\p{L}))");

    /**
     * A payment for something. "Auszahlung" is a withdrawal, not a "Zahlung", and 支付宝 is a name.
     */
    private static final Pattern PURCHASE = of(
        "(?<!\\p{L})(?:purchase[ds]?|bought|paid|spent|payment|paiement|achat|payé|compra(?:ste|do)?|pago|pagado|pagaste|einkauf|bezahlt|gezahlt|handlet|handlat)(?!\\p{L})"
            + "|køb|köp|kjøp|betalt|betalat|betaling(?!sservice)|betalning|(?<!aus)(?<!ein)zahlung|消费|消費|支付(?!宝)|付款|购买|购物|刷卡");

    /** Cash that came along with something else. */
    private static final Pattern ALONG = of(
        "(?<!\\p{L})(?:with (?:a )?cash|plus|incl\\.? (?:cash|kontant)|including (?:a )?cash|of which|thereof|heraf|hvoraf|varav|hvorav|davon|dont|del cual|de los cuales"
            + "|(?:med|mit|avec|con) (?:kontant|bargeld|retrait|retirada|retiro|uttag|uttak|hævning))|其中|包含|含现|另取");

    /** Talk about withdrawing rather than a withdrawal. */
    private static final Pattern PROMO = of(
        "(?<!\\p{L})(?:free|get|fee-free|no (?:\\p{L}+ ){0,3}fees?|save|win|enjoy|offer|next|avoid|how to|tip|new|now|available|may apply|fees apply|abroad with"
            + "|gratis|spar|næste|undgå|nästa|slipp|neste|unngå|kostenlos\\p{L}*|gebührenfrei|sparen|nächste[nrs]?|jetzt|neu|gratuit\\p{L}*|prochain|évitez|profitez"
            + "|gratuito|próximo|ahorra|evita|disfruta)(?!\\p{L})|免费|优惠|下次|活动|可享");

    private static final Pattern PLACE = of(
        "(?<![\\p{L}\\d])(?:at|hos|bei|chez|@|in|i|på|en|à|am|an der) (?=[\\p{L}\\d])");
    private static final Pattern NOT_A_PLACE = of(
        "^(?:an?|en|ett|et|einem|einer|un|una|une|the|your|din|dit|ditt|dein|tu|votre|udlandet|utlandet|abroad)(?!\\p{L})|^(?:ATM|cash|bankomat|minibank|automat|efectivo|espèces)$");

    /** The end of a sentence, before the next one starts. "kr. i Automaten" goes on. */
    private static final Pattern SENTENCE_END = Pattern.compile("(?<=[.!?]) +(?=[\\p{Lu}$€£¥])|[。!?]|\\n| [|•·] ");
    private static final Pattern CLAUSE_END = Pattern.compile("[,;(]|[.:](?= |$)| [-–] ");

    /** An amount with its currency, or with decimals. */
    private static final Pattern AN_AMOUNT = of(
        "(?:[$€£¥￥฿]|(?<!" + LETTER + ")(?:DKK|SEK|NOK|EUR|USD|GBP|CHF|THB|MXN|CNY|JPY|PLN|kr\\.?)|人民币) ?\\d[\\d .,']*\\d|(?:[$€£¥￥฿]|人民币) ?\\d"
            + "|(?<![\\d.,:])\\d[\\d.,']*(?: ?(?:DKK|SEK|NOK|EUR|USD|GBP|CHF|THB|MXN|CNY|JPY|PLN|kr(?!" + LETTER + ")|kroner|kronor|元|[$€£¥฿])|[.,]\\d{2}(?![\\d.]))");

    private static final Pattern AMOUNT_TAIL = of("(?: (?:por|de|for|på|von|of))?[ :]+[-−]?(?:[$€£¥] ?\\d|(?:DKK|SEK|NOK|EUR|USD|GBP|CHF|THB|kr\\.?) ?\\d"
        + "|\\d[\\d .']*(?:[.,]\\d{2}|,-| ?(?:kr|DKK|SEK|NOK|EUR|USD|GBP|CHF|THB|€|元)(?!\\p{L}))).*$");

    /** A heading that says nothing but "withdrawal". */
    private static final String HEADING_WORD =
        "(?:cash |ATM )?(?:withdrawal|ATM)|hævning|kontanter|uttag|uttak|(?:bar)?abhebung|retrait|retirada|retiro|reintegro";
    private static final Pattern HEADING = of("^[^\\p{L}]*(?:" + HEADING_WORD + ")[^\\p{L}\\d]*$");
    private static final Pattern BARE = of("^[^\\p{L}\\d]*(?:" + HEADING_WORD + ") ?:? ?[-−]?" + MONEY + "\\.?$");
    private static final Pattern ONLY_MONEY = of("^[-−]? ?" + MONEY + "(?: ?\\([^)]{1,30}\\))?[ .]*$");

    /** "ATM Pizza" is a shop, "ATM withdrawal fee" a charge and "cash withdrawal card" a card. */
    private static final Pattern SHOP_NEXT = of("^[ '’&-]*(?:(?:\\p{L}+ )?" + SHOP
        + "|(?:fees?|charges?|gebyr|avgift|gebühr|account|limit)(?!\\p{L})|card(?!\\p{L})(?! (?:ending|[•*x\\d])))");
    /** What may stand between a preposition and the machine. */
    private static final Pattern OWNER = of("(?:(?:an?|the|en|ett|et|ein(?:em|er)?|de[mr]|una?|une|le|la|el) )?(?:.*(?:bank|banken|banco|banque|sparekasse|sparkasse)(?: \\p{L}+)? )?");
    private static final Pattern WHEN = of("(?<![\\p{L}\\d])(?:(?:den|d\\.|kl\\.?|on|at|am|um|le|el|à) \\d{1,2}[.:/]\\d{2}(?:[.:/]\\d{2,4})?(?![\\d.,]| ?(?:kr|DKK|SEK|NOK|EUR|USD|GBP|€|\\$|£))"
        + "|\\d{1,2}\\.\\d{1,2}\\.\\d{2,4}(?![\\d.,]))");
    private static final Pattern PAIR = of("\\d[^\\d\\n]{0,12}(?:\\(|=|≈|, ) ?(?:\\p{Sc}|[A-Z]{3} |kr\\.? )? ?\\d");

    private static final Pattern MACHINE_TITLE = of("^[^\\p{L}]*" + MACHINE_WORD + "[^\\p{L}\\d]*$");

    private Withdrawals() {}

    /** The withdrawal a notification tells about, or null. */
    public static Withdrawal parse(String title, String text, String home) {
        String own = home == null || home.trim().isEmpty() ? "DKK" : home.trim().toUpperCase(Locale.ROOT);
        // A withdrawal is told in a few words. Anything long is something else.
        if (length(title) + length(text) > MAX_TEXT) return null;
        String head = clean(title);
        String body = clean(text);
        // A date or a time of day is no second amount.
        body = WHEN.matcher(body).replaceAll(" ").replaceAll(" {2,}", " ").trim();
        body = LIMIT_LEFT.matcher(body).replaceAll(" ").replaceAll(" {2,}", " ").trim();
        String said = head + "\n" + body;
        if (VETO.matcher(said).find() || ALONG.matcher(said).find()) return null;

        // The fee first, so that neither it nor its words are taken for the withdrawal.
        String rest = body;
        String restHead = head;
        String feeChunk = "";
        boolean included = false;
        Matcher fee = FEE.matcher(rest);
        if (fee.find()) {
            feeChunk = fee.group("after") != null ? fee.group("after") : fee.group("before");
            included = fee.group("incl") != null;
            rest = (rest.substring(0, fee.start()) + " " + rest.substring(fee.end())).trim();
        } else {
            fee = FEE.matcher(restHead);
            if (fee.find()) {
                feeChunk = fee.group("after") != null ? fee.group("after") : fee.group("before");
                restHead = (restHead.substring(0, fee.start()) + " " + restHead.substring(fee.end())).trim();
            }
        }
        rest = BALANCE.matcher(rest).replaceAll(" ").replaceAll(" {2,}", " ").trim();

        String all = restHead + "\n" + rest;
        if (!tellsOfCash(head, restHead, rest)) return null;

        PurchaseParser.Parsed money = PurchaseParser.money(restHead, all, own);
        if (money == null) return null;
        double amount = money.amount;
        double charged = money.home;

        double paidFee = 0;
        if (!feeChunk.isEmpty()) {
            PurchaseParser.Parsed found = PurchaseParser.money("", feeChunk.matches(".*[^\\d .,'-].*") ? feeChunk : feeChunk + " " + money.currency, own);
            if (found != null) {
                if (found.currency.equals(money.currency)) {
                    paidFee = found.amount;
                } else if (found.currency.equals(own) && charged > 0) {
                    // At the rate the same text shows.
                    paidFee = cents(found.amount * amount / charged);
                }
                // A fee in yet another currency cannot be told in the withdrawal's.
            }
        }
        if (included && paidFee > 0 && paidFee < amount) {
            if (charged > 0) charged = cents(charged * (amount - paidFee) / amount);
            amount = cents(amount - paidFee);
        }
        return new Withdrawal(amount, money.currency, paidFee, place(restHead, rest), charged);
    }

    /**
     * @param title the title as it came, to tell what kind of title it is
     * @param head  the title without a fee
     * @param body  the text without fee and balance
     */
    private static boolean tellsOfCash(String title, String head, String body) {
        if (SHOP_TITLE.matcher(title).find()) return false;
        boolean heading = HEADING.matcher(head).find();
        // "129 kr. with <account>" has the shop for its title, and the account can be called anything.
        if (PurchaseParser.WALLET.matcher(body).find() && !(STRONG.matcher(head).find() && titleSaysIt(head))) return false;

        // The statement: the sentences up to the first one with an amount.
        String[] sentences = SENTENCE_END.split(body);
        StringBuilder statement = new StringBuilder();
        int at = 0;
        while (at < sentences.length) {
            statement.append(sentences[at]).append('\n');
            if (AN_AMOUNT.matcher(sentences[at++]).find()) break;
        }
        // An amount at a place in a later sentence is a second transaction.
        for (; at < sentences.length; at++) {
            if (AN_AMOUNT.matcher(sentences[at]).find() && PLACE.matcher(sentences[at]).find()) return false;
        }
        String told = statement.toString().trim();
        if (PROMO.matcher(told).find()) return false;

        // A payment for something, unless what was paid at is the machine itself.
        if (PURCHASE.matcher(title).find() || PURCHASE.matcher(body).find()) {
            Matcher machine = AT_MACHINE.matcher(told);
            if (!machine.find()) return false;
            Matcher first = PLACE.matcher(told);
            return !first.find() || first.start() >= machine.start();
        }

        String proof = withoutNames(told);
        // Two amounts are one withdrawal only as a price and what the bank charged for it.
        if (amounts(proof) > 1 && !isPair(proof)) return false;
        // Talk of a fee that was not read as the fee of this withdrawal.
        if (FEE_LEFT.matcher(proof).find()) return false;
        // A heading does not vouch for a text that goes on to name a shop.
        if (!has(STRONG, proof) && !VERB.matcher(proof).find() && SHOP_TITLE.matcher(proof).find()) return false;
        if (titleSaysIt(head) || MACHINE_TITLE.matcher(head).find()) proof = head + "\n" + proof;

        boolean machine = MACHINE.matcher(proof).find();
        if (has(STRONG, proof) || AT_MACHINE.matcher(proof).find()) return true;
        if (VERB.matcher(proof).find() && machine) return true;
        // "You withdrew 500", with a machine or with nothing that could be a shop.
        // Without a machine it has to come from a bank or a card, not from what may be a shop.
        if (YOU.matcher(told).find() && (machine || nothingElse(told) && bankOrNothing(head, heading))) return true;
        // "Withdrawal" over an amount, and nothing that names a shop.
        if (heading && ONLY_MONEY.matcher(body).find()) return true;
        return BARE.matcher(body).find() && bankOrNothing(head, heading)
            || BARE.matcher(head).find() && body.isEmpty();
    }

    private static boolean bankOrNothing(String head, boolean heading) {
        return head.isEmpty() || heading || PurchaseParser.GENERIC_TITLES.contains(head.toLowerCase(Locale.ROOT))
            || PurchaseParser.BANKISH.matcher(head).find();
    }

    /** A match that does not go on into a shop's name, as "Kontantuttag Pizza" does. */
    private static boolean has(Pattern pattern, String value) {
        Matcher m = pattern.matcher(value);
        while (m.find()) {
            String next = value.substring(m.end(), Math.min(value.length(), m.end() + 30));
            if (!SHOP_NEXT.matcher(next).find() && !(isChinese(m.group()) && CJK_SHOP.matcher(value).find())) return true;
        }
        return false;
    }

    private static boolean isChinese(String value) {
        for (int i = 0; i < value.length(); i++) {
            if (value.charAt(i) >= '\u4e00' && value.charAt(i) <= '\u9fff') return true;
        }
        return false;
    }

    /** A title such as "Cash withdrawal" or "Sample Bank ATM withdrawal", not a name with such words in it. */
    private static boolean titleSaysIt(String head) {
        if (HEADING.matcher(head).find()) return true;
        Matcher m = STRONG.matcher(head);
        if (!m.find()) return false;
        String around = (head.substring(0, m.start()) + " " + head.substring(m.end())).replaceAll("[^\\p{L}]+", " ").trim();
        return around.isEmpty() || PurchaseParser.BANKISH.matcher(around).find();
    }

    /** The text with every place or shop name taken out, except where the place is a cash machine. */
    private static String withoutNames(String told) {
        StringBuilder out = new StringBuilder(told);
        Matcher m = PLACE.matcher(told);
        while (m.find()) {
            if (Character.isDigit(told.charAt(m.end()))) continue;
            Matcher stop = CLAUSE_END.matcher(told);
            int end = stop.find(m.end()) ? stop.start() : told.length();
            int line = told.indexOf('\n', m.end());
            if (line >= 0 && line < end) end = line;
            // The machine itself or a bank's, not a shop such as "Sample Automat".
            Matcher machine = MACHINE.matcher(told.substring(m.end(), end));
            if (machine.find() && ownsIt(told.substring(m.end(), m.end() + machine.start()), machine.group())) continue;
            for (int i = m.start(); i < end; i++) out.setCharAt(i, ' ');
        }
        return out.toString().replaceAll(" {2,}", " ").trim();
    }

    /**
     * Whether what stands before the machine leaves it a machine. "Sample Station ATM" is one;
     * "Sample Automat" and "Sample Deli ATM" may be shops.
     */
    private static boolean ownsIt(String before, String machine) {
        if (OWNER.matcher(before).matches()) return true;
        return !machine.toLowerCase(Locale.ROOT).startsWith("automat") && !SHOP_TITLE.matcher(before).find();
    }

    private static int amounts(String value) {
        Matcher m = AN_AMOUNT.matcher(value);
        int count = 0;
        while (m.find()) count++;
        return count;
    }

    /** "A (B)", "A = B" or "A, B". */
    private static boolean isPair(String value) {
        return amounts(value) == 2 && PAIR.matcher(value).find();
    }

    private static boolean nothingElse(String told) {
        String left = AN_AMOUNT.matcher(told).replaceAll(" ");
        left = YOU.matcher(left).replaceAll(" ");
        left = FILLER.matcher(left).replaceAll(" ");
        for (int i = 0; i < left.length(); i++) {
            if (Character.isLetter(left.charAt(i))) return false;
        }
        return true;
    }

    private static String place(String head, String body) {
        for (String part : new String[] {body, head}) {
            Matcher m = PLACE.matcher(part);
            while (m.find()) {
                // "i bankomat 400,00 kr": the amount is no part of the name.
                String name = PurchaseParser.cut(AMOUNT_TAIL.matcher(part.substring(m.end())).replaceFirst(""))
                    .replaceFirst(" abgehoben$", "");
                if (!name.isEmpty() && !NOT_A_PLACE.matcher(name).find() && !MACHINE.matcher(name).matches()
                        && !PurchaseParser.NOT_A_MERCHANT.matcher(name).find()
                        && !PurchaseParser.hasAmount(name)) {
                    return PurchaseParser.trim(name);
                }
            }
        }
        return "";
    }

    private static double cents(double value) {
        return Math.round(value * 100) / 100.0;
    }

    private static int length(String value) {
        return value == null ? 0 : value.length();
    }

    private static String clean(String value) {
        // Composed characters, so that an accented letter is one letter to the patterns.
        return PurchaseParser.clean(value == null ? "" : Normalizer.normalize(value, Normalizer.Form.NFC));
    }
}
