import dk.baldissera.spendvice.WithdrawalCases;
import java.util.List;

/** Runs the withdrawal cases without Gradle or JUnit. */
public class RunWithdrawalTests {
    public static void main(String[] args) {
        List<String> failures = WithdrawalCases.failures();
        failures.forEach(System.out::println);
        System.out.println((WithdrawalCases.count() - failures.size()) + " of " + WithdrawalCases.count() + " withdrawal cases passed");
        if (!failures.isEmpty()) System.exit(1);
    }
}
