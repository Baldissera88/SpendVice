package dk.baldissera.spendvice;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Recognises money coming back: refunds, returns, reversals and card credits, in English, Danish,
 * Swedish, Norwegian, German, Spanish, French and Chinese. Plain Java with no Android imports.
 * The listener asks only after PurchaseParser found no purchase, and PurchaseParser asks
 * vetoesPurchase about the ways of saying it that its own list of ignored words does not have.
 *
 * <p>Only a notification that says the money has come back counts. Money a person sends, salary,
 * deposits, tax, cashback, offers and refunds that are only asked for or announced do not.
 */
public final class Refunds {

    public static final class Refund {
        public final double amount;
        public final String currency;
        public final String merchant;
        /** What the bank paid back in the home currency of a refund in another one, or 0. */
        public final double home;

        Refund(double amount, String currency, String merchant, double home) {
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

    // Notifications are short. Longer text is cut, so that no pattern has much to chew on.
    private static final int MAX_TEXT = 1000;
    private static final int FLAGS = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE;

    private static final Pattern MONEY_BACK = Pattern.compile(
        // English
        "(?<!\\p{L})(?:refund(?:ed|s)?|reimbursed|reimbursement|reversal|reversed|voided)(?!\\p{L})"
            + "|(?<!\\p{L})money back(?![-\\p{L}])|returned to (?:you|your)(?!\\p{L})"
            + "|(?<!\\p{L})(?:card credit|credit (?:of|from)|return (?:of|from|credit)|credited back|credited to your (?:\\p{L}+ )?card)(?!\\p{L})"
            + "|(?<!\\p{L})return(?:ed)?: ?(?=[\\d€$£])"
            // Danish
            + "|refunder(?:et|ing|ingen|ede)|refusion|tilbageført|tilbageførsel|tilbagebetal(?:t|ing)|returneret"
            + "|(?<!\\p{L})retur(?:nering)?(?: af| av| fra|:)|(?<!\\p{L})(?:penge|pengene) (?:er )?(?:retur|tilbage)"
            + "|(?:krediteret|godskrevet)(?: på)? (?:dit |din )?(?:\\p{L}*kort)|kreditnota"
            // Swedish
            + "|återbetal(?:ning|ningen|ad|at|ats|t)(?!\\p{L})|återför(?:d|t|ts|ing)(?!\\p{L})|returnerat"
            + "|(?<!\\p{L})(?:pengar|pengarna) tillbaka|(?<!\\p{L})retur(?: av| från)|krediterats? (?:ditt )?\\p{L}*kort"
            // Norwegian
            + "|refusjon|refundert|tilbakebetal(?:t|ing)|tilbakeført|tilbakeføring|reversert|reversering|returnert"
            + "|(?<!\\p{L})penger tilbake|kreditert (?:ditt )?\\p{L}*kort"
            // German. "Gutschrift" alone is any money coming in, so it needs a card or a shop.
            + "|rückerstatt|(?<!\\p{L})erstattung|(?<!\\p{L})erstattet|rückbuchung|zurückgebucht|rückzahlung|zurückgezahlt"
            + "|zurücküberwiesen|geld zurück|kartengutschrift|gutschrift(?=[^\\n]{0,60}(?:karte| bei ))"
            // Spanish
            + "|reembolso|reembolsad[oa]|reembolsamos|devoluci[oó]n|devuelt[oa]|anulaci[oó]n (?:de(?: la| tu)? )?(?:compra|cargo|pago)"
            // French
            + "|remboursement|remboursée?s?(?!\\p{L})|recrédit|annulation (?:de |d['’])(?:votre |ton )?(?:achat|paiement|transaction)"
            + "|(?<!\\p{L})retour de"
            // Chinese
            + "|退款|退回|退货|冲正|返还|退还|撤销",
        FLAGS);

    /**
     * Ways of saying money came back that PurchaseParser's own list of ignored words does not have.
     * Alone they are not enough to drop a purchase: they are also found in shop names ("Retur fra
     * Byen") and in small print ("available credit of"), so vetoesPurchase looks at where they stand.
     */
    private static final Pattern NEW_WORDS = Pattern.compile(
        "(?<!\\p{L})reversal(?!\\p{L})|returned to (?:you|your)(?!\\p{L})|(?<!\\p{L})voided|(?<!\\p{L})money back(?![-\\p{L}])"
            + "|(?<!\\p{L})(?:card credit|credit (?:of|from)|return (?:of|from|credit))(?!\\p{L})"
            + "|(?<!\\p{L})return(?:ed)?: ?(?=[\\d€$£])|returneret|returnerat|returnert"
            + "|(?<!\\p{L})retur(?:nering)?(?: af| av|:| fra| från)(?!\\p{L})|krediter(?:et|at|ats|t|ing)(?!\\p{L})|kreditnota"
            + "|godskrevet|(?<!\\p{L})(?:penge|pengene|penger|pengar|pengarna) (?:er )?(?:retur|tilbage|tilbake|tillbaka)"
            + "|återför|tilbakeført|tilbakeføring|reverser(?:t|ing)"
            + "|rückbuchung|zurückgebucht|rückzahlung|zurückgezahlt|zurücküberwiesen|geld zurück"
            + "|refusion|devuelt[oa]|anulaci[oó]n (?:de(?: la| tu)? )?(?:compra|cargo|pago)|recrédit|(?<!\\p{L})crédité"
            + "|annulation (?:de |d['’])(?:votre |ton )?(?:achat|paiement|transaction)|(?<!\\p{L})retour de"
            + "|退货|冲正|返还|退还|撤销",
        FLAGS);

    // ---------- Where the words stand ----------

    /** Says that the text is about something bought. */
    private static final Pattern PURCHASE = Pattern.compile(
        "(?<!\\p{L})(?:paid(?! you)|spent|purchase|transaction|payment|du har brugt|betaling|betalt(?! (?:dig|deg))|betalte"
            + "|betalat|betalade|betalning|(?:dankort-?|visa |kort)?(?:køb|köp|kjøp)|(?:karten)?zahlung|bezahlt|gezahlt|(?:ein)?kauf"
            + "|paiement|payé|achat|pago|pagado|compra)|支付|消费|付款|交易",
        FLAGS);

    /** A title that is nothing but a heading about money back, not a shop's name. */
    private static final Pattern HEADING = Pattern.compile(
        "^[^\\p{L}]*(?:(?:card|kort|payment|purchase|transaction) ?)?"
            + "(?:refund(?:ed)?|return(?:ed)?|reversal|reversed|voided|card credit|money back|refundering|refusion|refusjon|retur"
            + "|tilbageførsel|tilbakeføring|återbetalning|återföring|rückerstattung|erstattung|rückbuchung|reembolso|devolución"
            + "|anulación|remboursement|annulation|retour|退款|退货|交易撤销)"
            + "(?: ?(?:received|issued|processed|通知|成功|到账))?[^\\p{L}]*$"
            + "|^(?:refund|reimbursement|reversal|remboursement|rückerstattung|återbetalning|refusion|refundering|refusjon|reembolso)"
            + " (?:from|of|fra|från|von|de) ",
        FLAGS);

    // The end of a sentence. "kr. " before a small letter or a figure does not end one.
    private static final Pattern BREAK = Pattern.compile(
        "[.!?;](?= \\p{Lu})|(?<!(?<!\\p{L})(?:[Kk]r|ca))[.!?;](?= [\\d€$£¥])|[。！？；\n]| [-–—·•|] ");

    /**
     * The word is the next part of a name after a shop preposition: "at Return of the Mac",
     * "chez Assurance Annulation". The name's words start with a capital, so that
     * "hos Sample Frukt er reversert" is not one.
     */
    private static final Pattern IN_SHOP_NAME = Pattern.compile(
        "(?:(?<![\\p{L}\\d])(?i:hos|chez|bei|at|on|på|en|i|à|to|til|till|an)|@) (?:\\p{Lu}[\\p{L}\\p{N}'’&-]* ){0,4}$");

    // "available credit of", "annual card credit", and points or deposits that are credited on the side.
    private static final Pattern NOT_MONEY_BACK = Pattern.compile(
        "(?<!\\p{L})(?:available|remaining|annual|monthly|weekly|store(?= credit)|limit|disponib|disponible|verfügbar|tilgængelig|tillgänglig"
            + "|tilgjengelig|resterende)|bonus|loyalty|reward|(?<!\\p{L})(?:points?|pant|panten)(?!\\p{L})|poäng|poeng|fidélité|cagnotte"
            + "|medlem|puntos|punkte|积分",
        FLAGS);

    // What may follow and shows that it is not money coming back now.
    private static final Pattern NOT_AFTER = Pattern.compile(
        "^[^.!?]{0,30}?(?<!\\p{L})(?:available|remaining|left|limit|applies|guarantee|garanti|garantie|on every|on all)(?!\\p{L})", FLAGS);

    // "has been reversed", "er tilbakeført": a helping verb, then what happened to the money.
    private static final Pattern HELPER = Pattern.compile(
        "(?:(?<!\\p{L})(?:has|have|had|was|were|is|been|are|er|är|har|blev|ble|blivit|wurde|ist|été|ha sido|fue)(?: \\p{L}+){0,2} ?|已经? ?)$",
        FLAGS);
    private static final Pattern DONE = Pattern.compile(
        "^(?:voided|reversed|reversert|refund|reimburs|returned|returneret|returnerat|returnert|krediter|godskrevet|återför|tilbakeført"
            + "|tilbageført|zurück|erstatt|devuelt|recrédit|crédité|rembours|penge|pengar|撤销|冲正)", FLAGS);

    // A sum that comes with a plus, and nothing else.
    private static final Pattern PLUS_AMOUNT = Pattern.compile("^[^\\p{L}\\d+]*\\+ ?[€$£¥]? ?\\d[\\d.,]* ?(?:kr\\.?|[A-Z]{3}|€|£)? ?$");

    // "Du hast 7,50 € Geld zurück": the sum got back, with only the words for getting it before it.
    private static final Pattern GOT_BACK = Pattern.compile(
        "^(?:du hast|sie haben|you got|you have|du har fått|du har fået) [€$£¥]? ?\\d[\\d.,]* ?(?:kr\\.?|[A-Z]{3}|€|£)? ?$", FLAGS);

    // "Voided Vinyl": the word is followed by the rest of a name.
    private static final Pattern NAME_GOES_ON = Pattern.compile("^ \\p{Lu}\\p{Ll}");

    /** Whether one of the newer words says, clearly enough, that this is money back and no purchase. */
    static boolean vetoesPurchase(String title, String body) {
        return says(NEW_WORDS, limit(title), limit(body), true);
    }

    /**
     * Whether the words are found where they mean money back.
     *
     * @param strict the word must head the sentence or be what happened to the money; without it
     *               that is only asked of a text that also speaks of something bought
     */
    private static boolean says(Pattern words, String title, String body, boolean strict) {
        boolean demanding = strict || PURCHASE.matcher(title + "\n" + body).find();
        // A title is usually the shop's name, unless it is a heading or states the sum.
        if (HEADING.matcher(title).find()) {
            if (words.matcher(title).find()) return true;
        } else if (PurchaseParser.hasAmount(title) && found(words, title, demanding, strict)) {
            return true;
        }
        return found(words, body, demanding, strict);
    }

    private static boolean found(Pattern words, String value, boolean demanding, boolean strict) {
        Matcher m = words.matcher(value);
        while (m.find()) {
            int from = 0;
            Matcher end = BREAK.matcher(value).region(0, m.start());
            while (end.find()) from = end.end();
            String earlier = value.substring(0, from);
            String lead = value.substring(from, m.start()).trim();
            String before = lead.isEmpty() ? "" : lead + " ";
            String word = value.substring(m.start());

            // A shop's name, small print, or something said after the purchase has already been told.
            if (Character.isUpperCase(word.charAt(0)) && (IN_SHOP_NAME.matcher(before).find()
                    || (strict && NAME_GOES_ON.matcher(value.substring(m.end())).find()))) continue;
            Matcher next = BREAK.matcher(value).region(m.end(), value.length());
            String sentence = value.substring(from, next.find() ? next.start() : value.length());
            if (NOT_MONEY_BACK.matcher(sentence).find() || NOT_AFTER.matcher(value.substring(m.end())).find()) continue;
            if (PurchaseParser.hasAmount(earlier) && (strict || PURCHASE.matcher(earlier).find())) continue;
            if (!demanding || heads(before, m.group()) || (DONE.matcher(word).find() && HELPER.matcher(before).find())
                    || PLUS_AMOUNT.matcher(before).find() || GOT_BACK.matcher(before).find()) {
                return true;
            }
        }
        return false;
    }

    /** Only a few words, without a sum or a shop, stand before it in its sentence. */
    private static boolean heads(String lead, String word) {
        if (lead.length() > 30 || lead.trim().split(" ").length > 4 || PurchaseParser.hasAmount(lead)
                || IN_SHOP_NAME.matcher(lead).find()) return false;
        // "Kortkøb Retur fra Byen" names a shop; "Payment reversal" does not.
        String lower = word.toLowerCase(Locale.ROOT);
        boolean namesSource = lower.matches(".* (?:of|from|af|fra|av|från|de)");
        return !(namesSource && PURCHASE.matcher(lead).find());
    }

    /** Anything that makes the notification something other than money that has arrived. */
    private static final Pattern NOT_YET_OR_NOT_A_REFUND = Pattern.compile(
        // Asked for, being handled or refused
        "request|anmod|begär|forespør|angefordert|anforder|solicit|demande|申请|请求"
            + "|pending|processing|afventer|under behandling|behandles|behandlas|väntande|venter på|ausstehend|in bearbeitung"
            + "|pendiente|en attente|en cours|处理中"
            + "|declined|failed|unsuccessful|rejected|insufficient|afvist|mislykk|nekad|nekades|avböjd|misslyck|avvist|avslått"
            + "|abgelehnt|fehlgeschlagen|rechazad|denegad|fallid|refusée?(?!\\p{L})|échoué|(?<!\\p{L})échec|失败|拒绝"
            + "|refund (?:was |has been )?cancel|not (?:been )?refunded|ikke (?:blevet )?refunderet|no refund"
            // Announced for later
            + "|(?:will be|is being|to be|going to be) (?:refund|return|credit|revers|reimburs)|will (?:receive|get)(?!\\p{L})|on (?:its|the) way"
            + "|(?:bliver|vil blive|blir|vil bli) (?:refunder|tilbage|tilbake|returner|krediter)|refunderes|tilbagebetales|tilbakebetales"
            + "|återbetalas|kommer att (?:återbetala|få)|på vej|på väg|på vei|(?<!\\p{L})wird(?!\\p{L})|unterwegs"
            + "|será|reembolsar[áe]|en camino|(?<!\\p{L})sera(?!\\p{L})|en route|将退|将于|将在"
            // Offers and conditions
            + "|eligible|you (?:can|could) (?:get|claim)|claim your|get (?:a |your )?(?:full )?refund|up to(?!\\p{L})|op til|upp till|opp til"
            + "|bis zu|hasta(?!\\p{L})|jusqu|(?<!\\p{L})(?:if you|hvis|om du|wenn|falls)(?!\\p{L})|cashback|cash back|bonus|返现"
            // Money that comes in for other reasons
            + "|(?<!\\p{L})tax(?!\\p{L})|(?<!\\p{L})skat|skatte|steuer|impuesto|hacienda|impôt|税"
            + "|salary|payroll|(?<!\\p{L})løn(?!n?s?konto)|(?<!\\p{L})lön(?!e?s?konto)|gehalt|n[oó]mina|salaire|工资"
            + "|expense|udlæg|utlegg|utlägg|spesen"
            // A purchase whose shop has a refund word in its name
            + "|(?<!\\p{L})(?:you (?:paid|spent)|du har betalt|du betalte|du har köpt|du betalade)(?!\\p{L})",
        FLAGS);

    /** A person sending money, unless what they send is called a refund in so many words. */
    private static final Pattern FROM_A_PERSON = Pattern.compile(
        "(?:sent you|paid you|har sendt (?:dig|deg)|sendte (?:dig|deg)|har skickat|skickade dig|har betalt (?:dig|deg)"
            + "|har betalat dig|swishat dig|vippset deg|overført til (?:dig|deg)|(?:hat|haben) dir|te ha (?:enviado|pagado)|te envi[oó]"
            + "|vous a (?:envoyé|payé|versé)|t['’]a (?:envoyé|payé)|向[你您]转账|给[你您]转账|转账给[你您])"
            + "(?! (?:a |an |en |et |ett |eine |una |un |une )?(?:full |partial )?(?:refund|refunder|refusion|refusjon|återbetalning"
            + "|tilbagebetaling|rückerstattung|erstattung|reembolso|remboursement))",
        FLAGS);

    /** A message someone typed to go with a transfer, between quotation marks. */
    private static final Pattern QUOTED = Pattern.compile("[\"“„«][^\"“”„«»]{0,200}[\"”“»]");

    private static final String NAME_START = "(?=[\\p{L}\\d])";

    // Tried in this order, each on the text and then on the title.
    private static final Pattern[] SHOP = {
        Pattern.compile("(?<![\\p{L}\\d])(?:from|fra|från|von) " + NAME_START, FLAGS),
        Pattern.compile("(?:(?<![\\p{L}\\d])(?:hos|bei|chez|at|@|(?:compra|pago|cargo|devolución) en) |来自 ?)" + NAME_START, FLAGS),
        Pattern.compile("(?<![\\p{L}\\d])(?:de |d['’])" + NAME_START, FLAGS),
    };

    // "Netto har refunderet 45 kr."
    private static final Pattern SUBJECT = Pattern.compile(
        "^([^.:!\\d]{2,40}?) (?:has refunded|refunded|har refunderet|har refunderat|har refundert|har återbetalat|har tilbagebetalt"
            + "|hat [^.\\n]{0,30}erstattet|te ha reembolsado|vous a remboursée?|t['’]a remboursée?)(?!\\p{L})",
        FLAGS);

    // Where the shop's name stops in a sentence about a refund.
    private static final Pattern NAME_END = Pattern.compile(
        " (?:has|have|is|are|er|är|ist|blev|har|wurde|a été|ha sido|to (?:your|the)|til (?:din|dit|dig)|till (?:ditt|din|dig)"
            + "|auf (?:dein|ihr|deine|ihre)|sur (?:votre|ta|ton)|en tu|on your|på (?:din|ditt)|of (?=[\\d€$£]|[A-Z]{3} )|af (?=\\d|kr)"
            + "|av (?=\\d|kr)|d['’]un|por (?=\\d)|refunded|refunderet)(?!\\p{L})|[?]",
        FLAGS);

    private static final Pattern NOT_A_SHOP = Pattern.compile(
        "konto|(?<!\\p{L})(?:kort|kortet|card|account|karte|carte|tarjeta|cuenta|compte|saldo|balance|visa|mastercard|dankort)(?!\\p{L})"
            + "|账户|银行卡|^(?:\\d|compra|pago|achat|la |el |le |en |et |a |an )",
        FLAGS);

    private Refunds() {}

    /**
     * The refund the notification tells about, or null.
     *
     * @param home the user's home currency (ISO 4217); null or empty means DKK
     */
    public static Refund parse(String title, String text, String home) {
        String own = home == null || home.trim().isEmpty() ? "DKK" : home.trim().toUpperCase(Locale.ROOT);
        String head = PurchaseParser.clean(limit(title));
        String body = PurchaseParser.clean(limit(text));

        // Google Wallet style, "<amount> with <the user's name for the card>": the card may be called anything.
        Matcher wallet = PurchaseParser.WALLET.matcher(body);
        String told = wallet.find() ? body.substring(0, wallet.start(5)) : body;
        String said = head + "\n" + told;
        if (!says(MONEY_BACK, QUOTED.matcher(head).replaceAll(" "), QUOTED.matcher(told).replaceAll(" "), false)) return null;
        if (NOT_YET_OR_NOT_A_REFUND.matcher(said).find() || FROM_A_PERSON.matcher(said).find()) return null;

        // Money back is often written with a plus, which for a purchase means money coming in.
        String unsigned = unsigned(head);
        PurchaseParser.Parsed money = PurchaseParser.money(unsigned, unsigned + "\n" + unsigned(body), own);
        if (money == null) return null;
        return new Refund(money.amount, money.currency, shop(head, body), money.home);
    }

    private static String limit(String value) {
        return value == null || value.length() <= MAX_TEXT ? value : value.substring(0, MAX_TEXT);
    }

    private static String unsigned(String value) {
        return value.replaceAll("\\+ ?(?=\\d|[€$£¥]|[A-Z]{3}(?![A-Za-z]))", "");
    }

    private static String shop(String title, String body) {
        String[] parts = {body, title};
        for (String part : parts) {
            Matcher label = PurchaseParser.LABELLED.matcher(part);
            if (label.find()) {
                String name = name(part.substring(label.end()), part != title);
                if (!name.isEmpty()) return name;
            }
        }
        for (String part : parts) {
            Matcher subject = SUBJECT.matcher(part);
            if (subject.find()) {
                String name = name(subject.group(1), part != title);
                if (!name.isEmpty()) return name;
            }
        }
        for (Pattern word : SHOP) {
            for (String part : parts) {
                Matcher m = word.matcher(part);
                while (m.find()) {
                    String name = name(part.substring(m.end()), part != title);
                    if (!name.isEmpty()) return name;
                }
            }
        }
        // Otherwise the title, when it is neither a bank, an app nor a heading about the refund.
        String name = title.replaceAll("^[^\\p{L}\\p{N}]+", "").trim();
        if (PurchaseParser.GENERIC_TITLES.contains(name.toLowerCase(Locale.ROOT))
            || PurchaseParser.BANKISH.matcher(name).find()) return "";
        return name(name, false);
    }

    /** The shop's name at the start of the value, or "" when it does not look like one. */
    private static String name(String value, boolean inText) {
        String name = PurchaseParser.cut(value);
        Matcher end = NAME_END.matcher(name);
        if (end.find()) name = name.substring(0, end.start()).trim();
        // As for a purchase, so that the two show the same shop. A title is left as it is.
        if (inText) name = PurchaseParser.withoutTail(name, value);
        if (name.isEmpty() || NOT_A_SHOP.matcher(name).find() || MONEY_BACK.matcher(name).find()
            || PurchaseParser.NOT_A_MERCHANT.matcher(name).find() || PurchaseParser.hasAmount(name)) return "";
        return PurchaseParser.trim(name);
    }
}
