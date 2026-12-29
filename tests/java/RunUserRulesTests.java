import dk.baldissera.spendvice.UserRulesCases;
import java.util.List;

/** Runs the taught-format cases without Gradle or JUnit. */
public class RunUserRulesTests {
    public static void main(String[] args) {
        List<String> failures = UserRulesCases.failures(args[0]);
        failures.forEach(System.out::println);
        System.out.println((UserRulesCases.count() - failures.size()) + " of " + UserRulesCases.count() + " taught-format cases passed");
        if (!failures.isEmpty()) System.exit(1);
    }
}
