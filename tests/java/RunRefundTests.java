import dk.baldissera.spendvice.RefundCases;
import java.util.List;

/** Runs the refund cases without Gradle or JUnit. */
public class RunRefundTests {
    public static void main(String[] args) {
        List<String> failures = RefundCases.failures();
        failures.forEach(System.out::println);
        System.out.println((RefundCases.count() - failures.size()) + " of " + RefundCases.count() + " refund cases passed");
        if (!failures.isEmpty()) System.exit(1);
    }
}
