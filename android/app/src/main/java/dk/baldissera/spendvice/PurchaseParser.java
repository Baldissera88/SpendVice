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
 */
public final class PurchaseParser {

    public static final class Parsed {
        public final double amount;
        public final String currency;
        public final String merchant;
        /** What the bank charged in kroner for a purchase in another currency, or 0 when the text does not say. */
        public final double dkk;

        Parsed(double amount, String currency, String merchant, double dkk) {
            this.amount = amount;
            this.currency = currency;
            this.merchant = merchant;
            this.dkk = dkk;
        }

        @Override
        public String toString() {
            return amount + " " + currency + " '" + merchant + "'" + (dkk > 0 ? " = " + dkk + " DKK" : "");
        }
    }

    private static final int MAX_MERCHANT = 60;

    private static final String CODES =
        "DKK|SEK|NOK|EUR|USD|GBP|THB|CHF|PLN|CZK|HUF|ISK|JPY|CAD|AUD|TRY|AED|BGN|RON|CNY|HKD|SGD|NZD|ZAR|MXN|BRL|INR|IDR|MYR|PHP|KRW|VND|ILS|EGP|MAD";

    private static final String CURRENCY =
        "(?:(?<!\\p{L})(?:" + CODES + "|[Kk]r\\.|[Kk]r|KR|[Kk]roner)(?!\\p{L})|[€$£฿¥])";

    // A thousands separator is followed by exactly three digits, a decimal separator by one or two.
    private static final String NUMBER =
        "(?<![\\d.,])(?:\\d{1,3}(?:[ .,']\\d{3}(?!\\d))+|\\d+)(?:[.,]\\d{1,2})?(?!\\d)";

    private static final Pattern BEFORE = Pattern.compile("(" + CURRENCY + ") ?([-−+]?) ?(" + NUMBER + ")");
    private static final Pattern AFTER = Pattern.compile("(" + NUMBER + ")(?:,-| ?\\.-)? ?(" + CURRENCY + ")");
    private static final Pattern SECOND = Pattern.compile(
        "^ ?\\((?:(" + CURRENCY + ") ?(" + NUMBER + ")|(" + NUMBER + ") ?(" + CURRENCY + "))\\)");
    private static final Pattern DECIMALS = Pattern.compile("[.,]\\d{1,2}$");
    private static final Pattern NEXT_AMOUNT = Pattern.compile("^ ?\\d[\\d .']*[.,]\\d{1,2}(?!\\d)");

    // Money coming in, requests, failures and account messages are not purchases.
    // "løn" and "saldo" must start a word, so that names such as Fløng still count.
    private static final Pattern IGNORE = Pattern.compile(
        "modtaget|modtog|received|refunder|refund|tilbagef|anmod|request|afvist|declined|mislykk|failed"
            + "|har sendt dig|sent you|indbetal|(?<!\\p{L})løn(?!konto)|påmind|reminder",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private static final Set<String> GENERIC_TITLES = new HashSet<>(Arrays.asList(
        "google wallet", "wallet", "google pay", "gpay", "samsung wallet", "mobilepay", "betaling", "betalinger",
        "payment", "køb", "purchase", "kortbetaling", "kortkøb", "transaktion", "transaction", "kvittering",
        "notifikation", "du har betalt", "betaling gennemført", "payment successful"));

    private static final Pattern BANKISH = Pattern.compile(
        "bank|sparekasse|nordea|nykredit|lunar|revolut|arbejdernes|(?<!\\p{L})(?:kort|kortet|konto|visa|mastercard|dankort|betaling|betalt|køb|payment|card)(?!\\p{L})",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    // Tried in this order: "hos X" is the most reliable, "i X" the least.
    private static final String[] PREPOSITIONS = {"hos", "at", "til", "to", "i"};

    private static final Pattern NOT_A_MERCHANT = Pattern.compile(
        "^(?:din|dit|dine|your|the|alt|dag|går|alt\\b|pay|betale)(?!\\p{L})|^\\d{1,2}[:.]\\d{2}",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    // A balance is only a reason to skip when it comes before the amount:
    // "Saldo: 5.000 kr" is no purchase, "Køb 129 kr. Saldo 5.000 kr" is.
    private static final Pattern BALANCE = Pattern.compile(
        "(?<!\\p{L})(?:saldo|balance)", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private PurchaseParser() {}

    private static final class Amount {
        int start = Integer.MAX_VALUE;
        int end;
        String number;
        String symbol;
    }

    public static Parsed parse(String title, String text) {
        String head = clean(title);
        String body = clean(text);
        String all = head + "\n" + body;
        if (IGNORE.matcher(all).find()) return null;

        Amount found = firstAmount(all);
        if (found == null) return null;
        Matcher balance = BALANCE.matcher(all);
        if (balance.find() && balance.start() < found.start) return null;
        double amount = toNumber(found.number);
        if (!(amount > 0) || amount > 100_000_000) return null;

        String currency = currencyOf(found.symbol);
        if (found.symbol.toLowerCase(Locale.ROOT).startsWith("kr")) {
            // "129 kr SEK" and "NOK 129 kr" are not Danish kroner.
            String around = all.substring(Math.max(0, found.start - 4), Math.min(all.length(), found.end + 5));
            Matcher other = Pattern.compile("(?<!\\p{L})(SEK|NOK|ISK)(?!\\p{L})").matcher(around);
            if (other.find()) currency = other.group(1);
        }
        // "530,75 DKK (790,00 SEK)": the bank shows what it charged and the price in the shop's currency.
        double charged = 0;
        Matcher second = SECOND.matcher(all.substring(found.end));
        if (second.find()) {
            boolean codeFirst = second.group(1) != null;
            double other = toNumber(codeFirst ? second.group(2) : second.group(3));
            String otherCurrency = currencyOf(codeFirst ? second.group(1) : second.group(4));
            if (other > 0 && !otherCurrency.equals(currency)) {
                if (currency.equals("DKK")) {
                    charged = amount;
                    amount = other;
                    currency = otherCurrency;
                } else if (otherCurrency.equals("DKK")) {
                    charged = other;
                }
            }
        }
        return new Parsed(amount, currency, merchant(head, body), charged);
    }

    private static String clean(String value) {
        if (value == null) return "";
        // Non-breaking, thin and narrow spaces become plain spaces.
        return value.replaceAll("[\\u00a0\\u2007\\u2009\\u202f\\t]", " ")
            .replaceAll("[\\u200e\\u200f\\u2066-\\u2069]", "")
            .replaceAll("\\s+", " ")
            .trim();
    }

    /** The amount that starts first. Returns null if there is none, or if it is marked as incoming with "+". */
    private static Amount firstAmount(String all) {
        Amount best = new Amount();
        boolean incoming = false;

        Matcher m = BEFORE.matcher(all);
        if (m.find()) {
            best.start = m.start();
            best.end = m.end();
            best.symbol = m.group(1);
            best.number = m.group(3);
            incoming = m.group(2).equals("+");
        }
        m = AFTER.matcher(all);
        while (m.find()) {
            // In "Netto 1234 DKK 45,00" the currency belongs to the number after it.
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

    private static String currencyOf(String symbol) {
        switch (symbol) {
            case "€": return "EUR";
            case "$": return "USD";
            case "£": return "GBP";
            case "฿": return "THB";
            case "¥": return "JPY";
            default:
                return symbol.toLowerCase(Locale.ROOT).startsWith("kr") ? "DKK" : symbol;
        }
    }

    private static boolean hasAmount(String value) {
        return BEFORE.matcher(value).find() || AFTER.matcher(value).find();
    }

    private static String merchant(String title, String body) {
        boolean generic = GENERIC_TITLES.contains(title.toLowerCase(Locale.ROOT)) || BANKISH.matcher(title).find();
        if (!title.isEmpty() && !generic && !hasAmount(title) && hasAmount(body) && !startsWithPreposition(title)) {
            return trim(title);
        }
        for (String word : PREPOSITIONS) {
            Pattern p = Pattern.compile("(?<![\\p{L}\\d])" + word + " (?=[\\p{L}\\d])", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
            for (String part : new String[] {body, title}) {
                Matcher m = p.matcher(part);
                while (m.find()) {
                    String candidate = cut(part.substring(m.end()));
                    if (!candidate.isEmpty() && !NOT_A_MERCHANT.matcher(candidate).find() && !hasAmount(candidate)) {
                        return trim(candidate);
                    }
                }
            }
        }
        return "";
    }

    private static boolean startsWithPreposition(String title) {
        String lower = title.toLowerCase(Locale.ROOT);
        for (String word : PREPOSITIONS) {
            if (lower.startsWith(word + " ")) return true;
        }
        return lower.startsWith("du ");
    }

    // A full stop ends the name, except inside it as in "Booking.com".
    private static final Pattern END = Pattern.compile(
        "\\.(?= |$)|,| exchange rate| valutakurs| vekselkurs| markup | med | with | for | den | on | på (?=\\d|kr|[A-Z]{3} )| kl\\. | - | \\(|[!;:|•*]{1}(?= |$)| ?•", Pattern.CASE_INSENSITIVE);

    private static String cut(String value) {
        Matcher m = END.matcher(value);
        return (m.find() ? value.substring(0, m.start()) : value).trim();
    }

    private static String trim(String value) {
        return value.length() <= MAX_MERCHANT ? value : value.substring(0, MAX_MERCHANT).trim();
    }
}
