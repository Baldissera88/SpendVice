package dk.baldissera.spendvice;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Cases for UserRules, shared by the JUnit test and by tests/java/RunUserRulesTests. All names are made up. */
public final class UserRulesCases {

    private UserRulesCases() {}

    private static int total;

    public static int count() {
        return total;
    }

    /**
     * One line per failing case; empty when everything passes.
     *
     * @param tests the repository's tests folder, for fixtures shared with the web tests
     */
    public static List<String> failures(String tests) {
        total = 0;
        List<String> out = new ArrayList<>();
        check(out, "no rules, no match",
            UserRules.match(new ArrayList<>(), "com.example.bank", "Eksempel Bank", "You paid 45 kr at Corner Deli", "DKK") == null);
        fixture(out, tests);
        limits(out);
        hostile(out);
        return out;
    }

    /** The table that tests/rules.test.mjs runs too: blocks of "key value" lines. */
    private static void fixture(List<String> out, String tests) {
        List<String> lines;
        try {
            lines = Files.readAllLines(Paths.get(tests, "fixtures", "rules-cases.txt"), StandardCharsets.UTF_8);
        } catch (IOException error) {
            throw new UncheckedIOException(error);
        }
        lines.add("== end");
        Map<String, String> block = new HashMap<>();
        for (String line : lines) {
            if (line.startsWith("== ")) {
                if (block.containsKey("expect")) run(out, block);
                block.clear();
                block.put("name", line.substring(3));
            } else if (!line.isEmpty() && !line.startsWith("#")) {
                int space = line.indexOf(' ');
                if (space < 0) block.put(line, "");
                else block.put(line.substring(0, space), line.substring(space + 1));
            }
        }
    }

    private static void run(List<String> out, Map<String, String> block) {
        String[] rule = block.get("rule").split(" ");
        List<UserRules.Rule> rules = new ArrayList<>();
        rules.add(new UserRules.Rule(rule[0], rule[1], rule[2], block.get("rtitle"), block.get("rtext"),
            rule[3].equals("-") ? "" : rule[3], !(rule.length > 4 && rule[4].equals("shared"))));
        // A "teach" block has no pkg line: its example comes from the rule's own app.
        String pkg = block.containsKey("pkg") ? block.get("pkg") : rule[1];
        UserRules.Match match = UserRules.match(rules, pkg, block.get("title"), block.get("text"), block.get("home"));
        String got = describe(match);
        check(out, block.get("name") + ": expected " + block.get("expect") + ", got " + got, got.equals(block.get("expect")));
    }

    private static String describe(UserRules.Match match) {
        if (match == null) return "none";
        if (match.parsed == null) return match.ruleId + " ignore";
        PurchaseParser.Parsed p = match.parsed;
        String home = p.home > 0 ? String.format(Locale.ROOT, "%.2f", p.home) : "-";
        return match.ruleId + " " + String.format(Locale.ROOT, "%.2f", p.amount) + " " + p.currency + " " + home + " |" + p.merchant;
    }

    private static boolean valid(String kind, String title, String text) {
        return UserRules.valid(new UserRules.Rule("r", "com.example.bank", kind, title, text, "", true));
    }

    private static void limits(List<String> out) {
        check(out, "a plain rule is valid", valid("purchase", "", "Paid {amount} at {shop}"));
        check(out, "a pattern of 501 characters is refused",
            !valid("purchase", "", "Paid {amount}" + repeat("x", 489)));
        check(out, "a purchase needs one amount", !valid("purchase", "", "Paid at {shop}"));
        check(out, "a rule that would take anything is refused", !valid("purchase", "", "{shop} {amount} {currency}"));
        check(out, "an ignore rule needs words", !valid("ignore", "", "{any}{number}"));
        check(out, "too many slots are refused", !valid("ignore", "", "abc" + repeat("{any}", 41)));
        check(out, "a lone brace is refused", !valid("ignore", "", "abc {"));
    }

    private static void hostile(List<String> out) {
        String run = repeat("a", 100_000);
        String digits = repeat("1", 100_000);
        String marks = repeat(". ", 50_000);
        List<UserRules.Rule> rules = new ArrayList<>();
        String[] patterns = {
            "{any}" + repeat("a", 400) + "b{any}{amount}",
            repeat("{any}a", 19) + "{any}b{amount}",
            "{any}{number}{any}{number}{any}{number}{any}zz{amount}",
            "{any}{amount} {currency}{other} at {shop}{stop} zz",
            "{any}{shop} zz{any}{amount}",
        };
        for (int i = 0; i < 50; i++) {
            rules.add(new UserRules.Rule("r" + i, "com.example.bank", "purchase", "", patterns[i % patterns.length], "", true));
        }
        long start = System.nanoTime();
        for (String text : new String[] {run, digits, marks, "1 kr at " + marks, repeat("(", 100_000), repeat("1 kr ", 20_000)}) {
            UserRules.match(rules, "com.example.bank", text, text, "DKK");
        }
        long ms = (System.nanoTime() - start) / 1_000_000;
        check(out, "hostile input is read in time (" + ms + " ms for 50 rules)", ms < 5000);
    }

    private static String repeat(String value, int times) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < times; i++) out.append(value);
        return out.toString();
    }

    private static void check(List<String> out, String name, boolean ok) {
        total++;
        if (!ok) out.add(name);
    }
}
