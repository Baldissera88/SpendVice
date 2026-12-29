package dk.baldissera.spendvice;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads a notification with the formats the user has taught the app. Plain Java with no Android
 * imports, so it can be tested on any JDK. The rules are loaded by RuleStore.
 *
 * <p>The same matcher as in www/js/rules.js, which also describes the slots of a pattern;
 * tests/fixtures/rules-cases.txt is run against both. A pattern is data: it is split into
 * literal text and slots, never made into a regular expression. Matching fills a table from the
 * end of the pattern, so it never backtracks.
 */
public final class UserRules {

    public static final int MAX_RULES = 50;
    public static final int MAX_PATTERN = 500;
    private static final int MAX_ELEMENTS = 40;
    private static final int MAX_TITLE = 200;
    private static final int MAX_TEXT = 1000;
    private static final int MAX_SHOP = 60;
    private static final int MAX_BRACKET = 40;

    /** One taught format, for one app. */
    public static final class Rule {
        public final String id;
        public final String pkg;
        /** "purchase" or "ignore". */
        public final String kind;
        public final String title;
        public final String text;
        /** The currency the user picked, or "" to read it from the notification. */
        public final String currency;
        /** Taught on this device. A shared or restored rule is not, and is held to a stricter rule. */
        public final boolean own;

        public Rule(String id, String pkg, String kind, String title, String text, String currency, boolean own) {
            this.id = id;
            this.pkg = pkg;
            this.kind = kind;
            this.title = title;
            this.text = text;
            this.currency = currency;
            this.own = own;
        }
    }

    /** The rule that matched and what it read. */
    public static final class Match {
        public final String ruleId;
        /** The purchase, or null when the rule says that this is not one. */
        public final PurchaseParser.Parsed parsed;

        Match(String ruleId, PurchaseParser.Parsed parsed) {
            this.ruleId = ruleId;
            this.parsed = parsed;
        }
    }

    private UserRules() {}

    /**
     * The first rule of this app that matches, or null. A rule never matches another app's
     * notification.
     *
     * @param home the user's home currency (ISO 4217)
     */
    public static Match match(List<Rule> rules, String pkg, String title, String text, String home) {
        String head = limit(clean(title), MAX_TITLE);
        String body = limit(clean(text), MAX_TEXT);
        String own = home == null || home.isEmpty() ? "DKK" : home;
        for (Rule rule : rules) {
            if (rule.pkg == null || !rule.pkg.equals(pkg)) continue;
            Compiled compiled = compile(rule);
            if (compiled == null) continue;
            Match match = read(compiled, head, body, own);
            if (match != null) return match;
        }
        return null;
    }

    /** Whether the rule can be used at all. */
    public static boolean valid(Rule rule) {
        return compile(rule) != null;
    }

    // ---------- Text ----------

    private static final Pattern SPACES =
        Pattern.compile("[\\t\\n\\x0B\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]+");
    private static final Pattern MARKS = Pattern.compile("[\\u200b\\u200e\\u200f\\u2066-\\u2069\\ufeff]");
    private static final Pattern SWISS = Pattern.compile("([0-9])\\u2019(?=[0-9]{3})");

    private static String clean(String value) {
        if (value == null) return "";
        String out = MARKS.matcher(value).replaceAll("")
            .replace('（', '(').replace('）', ')').replace('：', ':')
            .replace("，", ", ").replace("！", "! ").replace("；", "; ");
        // Swiss thousands separator: 1’250.00
        out = SWISS.matcher(out).replaceAll("$1'");
        out = SPACES.matcher(out).replaceAll(" ");
        int from = out.startsWith(" ") ? 1 : 0;
        int to = out.endsWith(" ") && out.length() > from ? out.length() - 1 : out.length();
        return out.substring(from, to);
    }

    private static String limit(String value, int max) {
        return value.length() <= max ? value : value.substring(0, max);
    }

    // Lower case one UTF-16 unit at a time, so that positions stay the same.
    private static String fold(String value) {
        char[] out = value.toCharArray();
        for (int i = 0; i < out.length; i++) out[i] = Character.toLowerCase(out[i]);
        return new String(out);
    }

    /** The character at i, or 0 outside the string. */
    private static char at(String s, int i) {
        return i >= 0 && i < s.length() ? s.charAt(i) : 0;
    }

    private static boolean isDigit(char c) {
        return c >= '0' && c <= '9';
    }

    private static boolean isLatin(char c) {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= 0x00c0 && c <= 0x024f);
    }

    private static boolean isWordUnit(char c) {
        return isDigit(c) || isLatin(c);
    }

    // ---------- Currencies ----------

    private static final List<String> KRONE = Arrays.asList("DKK", "SEK", "NOK", "ISK");
    private static final List<String> DOLLAR = Arrays.asList("USD", "CAD", "AUD", "NZD", "SGD", "HKD", "MXN");
    private static final List<String> RUPEE = Arrays.asList("INR", "PKR", "LKR", "NPR", "MUR");

    // "KR", "$", "¥" and "RS" depend on the home currency.
    private static final Map<String, String> SYMBOLS = new HashMap<>();
    private static final int LONGEST_SYMBOL = 6;

    private static void symbols(String code, String... symbols) {
        for (String symbol : symbols) SYMBOLS.put(symbol, code);
    }

    static {
        String codes = "DKK SEK NOK ISK EUR USD GBP CHF PLN CZK HUF RON BGN RSD UAH RUB TRY GEL JPY CNY HKD TWD MOP KRW SGD "
            + "THB MYR IDR PHP VND INR PKR LKR NPR BDT AUD NZD CAD MXN BRL ARS CLP COP PEN UYU AED SAR QAR KWD BHD OMR JOD "
            + "ILS EGP MAD TND ZAR KES NGN GHS TZS MUR";
        for (String code : codes.split(" ")) symbols(code, code);
        symbols("USD", "US$", "美元");
        symbols("CAD", "CA$", "C$");
        symbols("AUD", "AU$", "A$", "澳元");
        symbols("NZD", "NZ$");
        symbols("HKD", "HK$", "港元", "港币");
        symbols("SGD", "SG$", "S$");
        symbols("TWD", "NT$");
        symbols("MXN", "MX$");
        symbols("BRL", "R$");
        symbols("CNY", "CN¥", "CN￥", "RMB", "yuan", "Yuan", "人民币", "元");
        symbols("JPY", "JP¥", "yen", "Yen", "日元", "日圆", "円");
        symbols("KR", "kr.", "Kr.", "kr", "Kr", "KR", "kroner", "kronor");
        symbols("PLN", "zł");
        symbols("CZK", "Kč");
        symbols("HUF", "Ft");
        symbols("CHF", "SFr.", "Fr.");
        symbols("RS", "Rs.", "Rs");
        symbols("EUR", "euros", "euro", "Euros", "Euro", "EUROS", "EURO", "欧元", "€");
        symbols("GBP", "英镑", "£");
        symbols("KRW", "韩元", "₩");
        symbols("THB", "泰铢", "฿");
        symbols("$", "$");
        symbols("¥", "¥", "￥");
        symbols("INR", "₹");
        symbols("TRY", "₺");
        symbols("RUB", "₽");
        symbols("UAH", "₴");
        symbols("ILS", "₪");
        symbols("VND", "₫");
        symbols("PHP", "₱");
    }

    private static final class Money {
        final int end;
        final String symbol;
        final double value;

        Money(int end, String symbol, double value) {
            this.end = end;
            this.symbol = symbol;
            this.value = value;
        }
    }

    private static Money scanCurrency(String s, int p) {
        for (int length = Math.min(LONGEST_SYMBOL, s.length() - p); length > 0; length--) {
            String symbol = s.substring(p, p + length);
            if (!SYMBOLS.containsKey(symbol)) continue;
            if (isLatin(symbol.charAt(0)) && isLatin(at(s, p - 1))) continue;
            if (isLatin(symbol.charAt(length - 1)) && isLatin(at(s, p + length))) continue;
            return new Money(p + length, symbol, 0);
        }
        return null;
    }

    private static String currencyOf(String symbol, String home) {
        String code = symbol == null ? null : SYMBOLS.get(symbol);
        if (code == null) return "";
        switch (code) {
            case "KR": return KRONE.contains(home) ? home : "DKK";
            case "$": return DOLLAR.contains(home) ? home : "USD";
            case "¥": return home.equals("CNY") ? "CNY" : "JPY";
            case "RS": return RUPEE.contains(home) ? home : "INR";
            default: return code;
        }
    }

    // ---------- Numbers ----------

    private static boolean digitsAt(String s, int p, int n) {
        for (int i = p; i < p + n; i++) {
            if (!isDigit(at(s, i))) return false;
        }
        return true;
    }

    private static boolean startsNumber(String s, int p) {
        char before = at(s, p - 1);
        return isDigit(at(s, p)) && !isDigit(before) && !((before == '.' || before == ',') && isDigit(at(s, p - 2)));
    }

    private static int digitRun(String s, int p) {
        while (isDigit(at(s, p))) p++;
        return p;
    }

    /** "49,-", "49.-" and "49.–" all mean a whole amount. */
    private static int wholeMark(String s, int p) {
        char first = at(s, p);
        char second = at(s, p + 1);
        return (first == ',' || first == '.') && (second == '-' || second == '–') ? p + 2 : p;
    }

    /** A price starting at p, or null. The same forms as PurchaseParser reads. */
    private static Money scanAmount(String s, int p) {
        if (!startsNumber(s, p)) return null;
        int i = digitRun(s, p);
        boolean indian = false;
        if (i - p <= 2) {
            int j = i;
            while (at(s, j) == ',' && digitsAt(s, j + 1, 2) && !isDigit(at(s, j + 3))) j += 3;
            if (j > i && at(s, j) == ',' && digitsAt(s, j + 1, 3) && !isDigit(at(s, j + 4))) {
                i = j + 4;
                indian = true;
            }
        }
        if (!indian && i - p <= 3) {
            while (i < s.length() && " .,'".indexOf(s.charAt(i)) >= 0 && digitsAt(s, i + 1, 3) && !isDigit(at(s, i + 4))) i += 4;
        }
        int whole = i;
        String fraction = "";
        if ((at(s, i) == '.' || at(s, i) == ',') && isDigit(at(s, i + 1))) {
            int end = digitRun(s, i + 1);
            if (end - i - 1 > 2) return null;
            fraction = "." + s.substring(i + 1, end);
            whole = i;
            i = end;
        }
        // "12.03.2026" is a date.
        if (isDigit(at(s, i)) || ((at(s, i) == '.' || at(s, i) == ',') && isDigit(at(s, i + 1)))) return null;
        StringBuilder digits = new StringBuilder();
        for (int k = p; k < whole; k++) {
            if (isDigit(s.charAt(k))) digits.append(s.charAt(k));
        }
        double value = Double.parseDouble(digits.append(fraction).toString());
        return new Money(fraction.isEmpty() ? wholeMark(s, i) : i, null, value);
    }

    /** Any number, such as a card's last digits, a date or a time: the end, or -1. */
    private static int scanNumber(String s, int p) {
        if (!isDigit(at(s, p)) || isDigit(at(s, p - 1))) return -1;
        int i = digitRun(s, p);
        while (true) {
            if (i < s.length() && ".,:/-'".indexOf(s.charAt(i)) >= 0 && isDigit(at(s, i + 1))) {
                i = digitRun(s, i + 1);
            } else if (at(s, i) == ' ' && digitsAt(s, i + 1, 3) && !isDigit(at(s, i + 4))) {
                i += 4;
            } else {
                return wholeMark(s, i);
            }
        }
    }

    // ---------- Patterns ----------

    private enum Kind { LIT, AMOUNT, CURRENCY, SHOP, OTHER, NUMBER, CUR, ANY, END, STOP }

    private static final class Element {
        final Kind kind;
        String value = "";
        String stop = "";

        Element(Kind kind, String value) {
            this.kind = kind;
            this.value = value;
        }
    }

    private static boolean isMoney(Element e) {
        return e != null
            && (e.kind == Kind.AMOUNT || e.kind == Kind.CURRENCY || e.kind == Kind.CUR || e.kind == Kind.OTHER);
    }

    private static Kind slot(String name) {
        switch (name) {
            case "amount": return Kind.AMOUNT;
            case "currency": return Kind.CURRENCY;
            case "shop": return Kind.SHOP;
            case "other": return Kind.OTHER;
            case "number": return Kind.NUMBER;
            case "cur": return Kind.CUR;
            case "any": return Kind.ANY;
            case "end": return Kind.END;
            case "stop": return Kind.STOP;
            default: return null;
        }
    }

    /** The elements of a pattern, or null when it is not one. */
    private static List<Element> parsePattern(String pattern) {
        if (pattern == null || pattern.length() > MAX_PATTERN) return null;
        List<Element> out = new ArrayList<>();
        StringBuilder literal = new StringBuilder();
        for (int i = 0; i < pattern.length(); i++) {
            char c = pattern.charAt(i);
            if (c == '{' && at(pattern, i + 1) == '{') {
                literal.append('{');
                i++;
            } else if (c == '}' && at(pattern, i + 1) == '}') {
                literal.append('}');
                i++;
            } else if (c == '{') {
                int close = pattern.indexOf('}', i);
                Kind kind = close < 0 ? null : slot(pattern.substring(i + 1, close));
                if (kind == null) return null;
                if (literal.length() > 0) out.add(new Element(Kind.LIT, literal.toString()));
                literal.setLength(0);
                out.add(new Element(kind, ""));
                i = close;
            } else if (c == '}') {
                return null;
            } else {
                literal.append(c);
            }
        }
        if (literal.length() > 0) out.add(new Element(Kind.LIT, literal.toString()));
        // The price's slots take the spaces around them, so "45kr" and "45 kr" are alike.
        for (int i = 0; i < out.size(); i++) {
            Element e = out.get(i);
            if (e.kind != Kind.LIT) continue;
            if (i > 0 && isMoney(out.get(i - 1)) && e.value.startsWith(" ")) e.value = e.value.substring(1);
            if (i + 1 < out.size() && isMoney(out.get(i + 1)) && e.value.endsWith(" ")) {
                e.value = e.value.substring(0, e.value.length() - 1);
            }
        }
        List<Element> list = new ArrayList<>();
        for (Element e : out) {
            if (e.kind != Kind.LIT || !e.value.isEmpty()) list.add(e);
        }
        // "{stop}text" belongs to the shop right before it and ends the pattern.
        for (int i = 0; i < list.size(); i++) {
            if (list.get(i).kind != Kind.STOP) continue;
            if (i == 0 || list.get(i - 1).kind != Kind.SHOP || list.size() != i + 2 || list.get(i + 1).kind != Kind.LIT) {
                return null;
            }
            list.get(i - 1).stop = list.get(i + 1).value;
            list = new ArrayList<>(list.subList(0, i));
            break;
        }
        return list.size() <= MAX_ELEMENTS ? list : null;
    }

    private static boolean restIsPunctuation(String s, int p) {
        for (int i = p; i < s.length(); i++) {
            if (" .!。".indexOf(s.charAt(i)) < 0) return false;
        }
        return true;
    }

    /** Whether a shop name that is the last thing in a pattern ends at q. */
    private static boolean genericStop(String s, int q) {
        char c = s.charAt(q);
        char next = at(s, q + 1);
        if (c == ',' || c == '。') return next == ' ' || next == 0 || c == '。';
        if (c == ' ') {
            return (next != 0 && "-–|·•".indexOf(next) >= 0 && at(s, q + 2) == ' ') || next == '(' || next == '·' || next == '•';
        }
        if (".!?;".indexOf(c) < 0 || !(next == ' ' || next == 0)) return false;
        if (c != '.') return true;
        // "St. Eksempel" goes on.
        int from = q;
        while (isLatin(at(s, from - 1))) from--;
        return q - from == 0 || q - from > 2;
    }

    private static final Pattern LEADING_MARKS = Pattern.compile("^[^\\p{L}\\p{N}]+");
    private static final String TRAILING_MARKS = " .,;:!?|·•(-–—。";

    private static String shopText(String s, int from, int to) {
        if (from >= to) return "";
        // A scan from the end: a "$" pattern would be slow on a long run of punctuation.
        int end = to;
        while (end > from && TRAILING_MARKS.indexOf(s.charAt(end - 1)) >= 0) end--;
        String name = LEADING_MARKS.matcher(s.substring(from, end)).replaceFirst("");
        name = limit(name, MAX_SHOP);
        int a = name.startsWith(" ") ? 1 : 0;
        int b = name.endsWith(" ") && name.length() > a ? name.length() - 1 : name.length();
        return name.substring(a, b);
    }

    private static final class Found {
        Double amount;
        String symbol;
        String other;
        String shop;
        int shopFrom = -1;
        int shopTo = -1;
    }

    private static int space(String s, int p) {
        return at(s, p) == ' ' ? 1 : 0;
    }

    private static int sign(String s, int p) {
        char c = at(s, p);
        return c == '-' || c == '−' ? p + (at(s, p + 1) == ' ' ? 2 : 1) : p;
    }

    /** What one side of a rule reads in s into found; false when it does not match. */
    private static boolean matchElements(List<Element> elements, String s, String low, Found found) {
        int n = s.length();
        int m = elements.size();
        int[][] ends = new int[m][];
        boolean[] ok = new boolean[n + 1];
        Arrays.fill(ok, true);
        for (int i = m - 1; i >= 0; i--) {
            Element e = elements.get(i);
            boolean[] next = ok;
            int[] end = new int[n + 1];
            Arrays.fill(end, -1);
            boolean terminal = i == m - 1 || (e.kind == Kind.SHOP && elements.get(i + 1).kind == Kind.END);
            String literal = e.kind == Kind.LIT ? fold(e.value) : "";
            String stop = fold(e.stop);
            int nearest = -1;
            int stopAt = n;
            for (int p = n; p >= 0; p--) {
                int skipped = p + space(s, p);
                switch (e.kind) {
                    case LIT:
                        if (low.startsWith(literal, p) && next[p + literal.length()]) end[p] = p + literal.length();
                        break;
                    case AMOUNT: {
                        // A "+" means money coming in.
                        int from = sign(s, skipped);
                        Money hit = at(s, from - 1) == '+' ? null : scanAmount(s, from);
                        if (hit != null) {
                            int after = hit.end + space(s, hit.end);
                            if (next[after]) end[p] = after;
                            else if (next[hit.end]) end[p] = hit.end;
                        }
                        break;
                    }
                    case CURRENCY:
                    case CUR: {
                        Money hit = scanCurrency(s, skipped);
                        if (hit != null) {
                            int after = hit.end + space(s, hit.end);
                            if (next[after]) end[p] = after;
                            else if (next[hit.end]) end[p] = hit.end;
                        }
                        break;
                    }
                    case NUMBER: {
                        int to = scanNumber(s, skipped);
                        if (to >= 0 && next[to]) end[p] = to;
                        break;
                    }
                    case OTHER: {
                        if (at(s, skipped) == '(') {
                            int close = s.indexOf(')', skipped);
                            if (close >= 0 && close - skipped <= MAX_BRACKET) {
                                int after = close + 1 + space(s, close + 1);
                                if (next[after]) end[p] = after;
                            }
                        }
                        if (end[p] < 0 && next[p]) end[p] = p;
                        break;
                    }
                    case ANY:
                        if (next[p]) nearest = p;
                        end[p] = nearest;
                        break;
                    case END:
                        if (restIsPunctuation(s, p)) end[p] = n;
                        break;
                    default:
                        if (terminal) {
                            // The last shop name: up to the taught ending, a natural break or the end.
                            if (p < n) {
                                if (p + 1 < n && (genericStop(s, p + 1) || (!stop.isEmpty() && low.startsWith(stop, p + 1)))) {
                                    stopAt = p + 1;
                                }
                                int to = i == m - 1 ? stopAt : n;
                                // A break right where the name would start belongs to what came before.
                                if (to <= skipped) to = n;
                                if (!shopText(s, skipped, to).isEmpty()) end[p] = to;
                            }
                        } else {
                            int q = p + 2;
                            // A name does not end in the middle of a word or a number.
                            if (q <= n && next[q] && !(isWordUnit(at(s, q - 1)) && isWordUnit(at(s, q)))) nearest = q;
                            int single = p + 1;
                            int first = single <= n && next[single] && at(s, p) != ' '
                                && !(isWordUnit(at(s, p)) && isWordUnit(at(s, single))) ? single : nearest;
                            if (first >= 0 && first - p <= MAX_SHOP + 2 && !shopText(s, p, first).isEmpty()) end[p] = first;
                        }
                        break;
                }
            }
            ok = new boolean[n + 1];
            for (int p = 0; p <= n; p++) ok[p] = end[p] >= 0;
            ends[i] = end;
        }
        if (!ok[0]) return false;
        int p = 0;
        for (int i = 0; i < m; i++) {
            Element e = elements.get(i);
            int to = ends[i][p];
            int from = p + space(s, p);
            if (e.kind == Kind.AMOUNT) {
                found.amount = scanAmount(s, sign(s, from)).value;
            } else if (e.kind == Kind.CURRENCY) {
                found.symbol = scanCurrency(s, from).symbol;
            } else if (e.kind == Kind.OTHER && to > p) {
                found.other = s.substring(from + 1, s.indexOf(')', from));
            } else if (e.kind == Kind.SHOP) {
                found.shop = shopText(s, from, to);
                found.shopFrom = from;
                found.shopTo = to;
            }
            p = to;
        }
        return true;
    }

    /** The first price with its currency in "790,00 SEK", "≈ € 12" and the like, or null. */
    private static Money moneyIn(String value) {
        for (int i = 0; i < value.length(); i++) {
            Money before = scanCurrency(value, i);
            if (before != null) {
                Money amount = scanAmount(value, before.end + space(value, before.end));
                if (amount != null) return new Money(amount.end, before.symbol, amount.value);
            }
            Money amount = scanAmount(value, i);
            if (amount != null) {
                Money after = scanCurrency(value, amount.end + space(value, amount.end));
                if (after != null) return new Money(after.end, after.symbol, amount.value);
            }
        }
        return null;
    }

    // Words that say money did not leave. A purchase format never reads such a message, unless
    // the word is part of what the format itself looks for.
    private static final String[] VETO = {"declined", "rejected", "failed", "refund", "reimburs", "cancelled", "canceled",
        "reversed", "received", "afvist", "annuller", "refunder", "tilbagef", "modtaget", "nekad", "återbetal", "mottagit",
        "avvist", "avslått", "refusjon", "mottatt", "abgelehnt", "fehlgeschlagen", "storniert", "rückerstatt", "rechazad",
        "denegad", "reembols", "refusé", "rembours", "échoué", "拒绝", "失败", "退款"};
    private static final String[] NOT_A_SHOP = {"saldo", "balance"};

    // ---------- Rules ----------

    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,40}");
    private static final Pattern PACKAGE = Pattern.compile("[A-Za-z0-9_.]{1,200}");
    private static final Pattern CODE = Pattern.compile("([A-Z]{3})?");
    private static final Pattern LETTER = Pattern.compile("\\p{L}");
    private static final Pattern HAN = Pattern.compile("[\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff]");

    // A "not a purchase" format that was not taught on this device must look for something of its
    // own, or it could silence every purchase of a bank. The same words as in www/js/rules.js.
    private static final List<String> GENERIC = Arrays.asList(("a an and are as at been by card cards debit credit for from "
        + "has have in is it of on or the this that to was were "
        + "will with you your account amount bank paid pay payment purchase purchased transaction used "
        + "new notification alert visa mastercard kort kortet kortkøb kortköp kortkjøp køb köp kjøp betaling "
        + "betalingen betalt betalning konto beløb belopp beløp hos på med fra från til till "
        + "din ditt dit dine du har er en et den det karte kartenzahlung zahlung "
        + "bezahlt kauf einkauf betrag bei mit ihre ihrer ihr der die das im am "
        + "von carte paiement achat montant chez avec votre vous de la le les un "
        + "une tarjeta pago compra pagado importe en con su tu el los las por "
        + "del ").trim().split(" +"));
    private static final String[] HAN_GENERIC = {"人民币", "消费", "支付", "付款", "收款", "交易", "支出", "账户", "尾号", "余额", "成功", "使用", "商户", "银行", "提醒", "通知", "信用卡", "储蓄卡", "金额", "您", "卡", "元", "的", "在", "向", "了"};
    private static final Pattern ANCHOR_RUNS = Pattern.compile(
        "[\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff]+|[\\p{L}&&[^\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff]]+");

    private static boolean currencyWord(String word) {
        for (String symbol : SYMBOLS.keySet()) {
            String folded = fold(symbol);
            if (folded.endsWith(".")) folded = folded.substring(0, folded.length() - 1);
            if (folded.equals(word)) return true;
        }
        return false;
    }

    private static boolean genericPiece(String word) {
        if (GENERIC.contains(word)) return true;
        // A piece of a generic word finds that word.
        if (word.length() < 4) return false;
        for (String generic : GENERIC) {
            if (generic.contains(word)) return true;
        }
        return false;
    }

    /**
     * Whether the text pattern has at least two distinctive words with six letters together, or
     * eight letters. A Han character counts as two letters.
     */
    private static boolean anchored(List<Element> body) {
        StringBuilder literals = new StringBuilder();
        for (Element e : body) literals.append(e.kind == Kind.LIT ? e.value : e.stop).append(' ');
        Matcher runs = ANCHOR_RUNS.matcher(fold(literals.toString()));
        int words = 0;
        int total = 0;
        while (runs.find()) {
            String run = runs.group();
            int weight = 0;
            if (HAN.matcher(run).find()) {
                for (String generic : HAN_GENERIC) run = run.replace(generic, "");
                weight = run.length() * 2;
            } else if (run.length() >= 2 && !currencyWord(run) && !genericPiece(run)) {
                weight = run.length();
            }
            if (weight > 0) {
                words++;
                total += weight;
            }
        }
        return total >= 8 || (words >= 2 && total >= 6);
    }

    private static final class Compiled {
        Rule rule;
        List<Element> head;
        List<Element> body;
        String written;
    }

    private static int count(Pattern pattern, String value) {
        Matcher m = pattern.matcher(value);
        int n = 0;
        while (m.find()) n++;
        return n;
    }

    /** A rule with its parsed patterns, or null when it is not a usable rule. */
    private static Compiled compile(Rule rule) {
        if (rule == null || rule.id == null || !ID.matcher(rule.id).matches()) return null;
        if (rule.pkg == null || !PACKAGE.matcher(rule.pkg).matches()) return null;
        boolean purchase = "purchase".equals(rule.kind);
        if (!purchase && !"ignore".equals(rule.kind)) return null;
        if (rule.currency == null || !CODE.matcher(rule.currency).matches()) return null;
        Compiled out = new Compiled();
        out.rule = rule;
        out.head = parsePattern(rule.title);
        out.body = parsePattern(rule.text);
        if (out.head == null || out.body == null) return null;
        List<Element> all = new ArrayList<>(out.head);
        all.addAll(out.body);
        int[] counts = new int[Kind.values().length];
        StringBuilder written = new StringBuilder();
        for (Element e : all) {
            counts[e.kind.ordinal()]++;
            if (written.length() > 0) written.append(' ');
            written.append(e.kind == Kind.LIT ? e.value : e.stop);
        }
        int amounts = counts[Kind.AMOUNT.ordinal()];
        int shops = counts[Kind.SHOP.ordinal()];
        int currencies = counts[Kind.CURRENCY.ordinal()];
        if (purchase) {
            if (amounts != 1 || shops > 1 || currencies > 1) return null;
            // Something must tell these notifications from the app's others.
            if (count(LETTER, written.toString()) < 2 && counts[Kind.END.ordinal()] == 0) return null;
        } else {
            if (amounts + shops + currencies > 0 || !rule.currency.isEmpty()) return null;
            if (count(LETTER, written.toString()) < 3 && count(HAN, written.toString()) < 2) return null;
            if (!rule.own && !anchored(out.body)) return null;
        }
        out.written = fold(written.toString());
        return out;
    }

    private static String without(String value, int from, int to) {
        return from < 0 ? value : value.substring(0, from) + " " + value.substring(to);
    }

    private static Match read(Compiled c, String title, String text, String home) {
        Found head = new Found();
        Found body = new Found();
        if (!matchElements(c.head, title, fold(title), head)) return null;
        if (!matchElements(c.body, text, fold(text), body)) return null;
        if (c.rule.kind.equals("ignore")) return new Match(c.rule.id, null);

        Double value = body.amount != null ? body.amount : head.amount;
        String symbol = body.symbol != null ? body.symbol : head.symbol;
        String brackets = body.other != null ? body.other : head.other;
        String merchant = body.shop != null ? body.shop : head.shop != null ? head.shop : "";
        String rest = fold(without(title, head.shopFrom, head.shopTo) + "\n" + without(text, body.shopFrom, body.shopTo));
        String name = fold(merchant);
        // A "name" that begins or ends with such a word is not a shop: "Refund from …".
        for (String word : VETO) {
            if ((rest.contains(word) || name.startsWith(word) || name.endsWith(word)) && !c.written.contains(word)) return null;
        }
        for (String word : NOT_A_SHOP) {
            if (name.contains(word)) return null;
        }
        if (value == null || !(value > 0) || value > 100_000_000) return null;

        double amount = value;
        String currency = !c.rule.currency.isEmpty() ? c.rule.currency : currencyOf(symbol, home);
        if (currency.isEmpty()) currency = home;
        double charged = 0;
        // "530,75 DKK (790,00 SEK)": what the bank charged and the price in the shop.
        Money other = brackets == null ? null : moneyIn(brackets);
        if (other != null && other.value > 0) {
            String otherCurrency = currencyOf(other.symbol, home);
            if (!otherCurrency.equals(currency)) {
                if (currency.equals(home)) {
                    charged = amount;
                    amount = other.value;
                    currency = otherCurrency;
                } else if (otherCurrency.equals(home)) {
                    charged = other.value;
                }
            }
        }
        return new Match(c.rule.id, new PurchaseParser.Parsed(amount, currency, merchant, charged));
    }
}
