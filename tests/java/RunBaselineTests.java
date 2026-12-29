import dk.baldissera.spendvice.Baseline20Cases;
import java.util.List;

/** Compares the parser with the frozen results of 2.0.0. */
public class RunBaselineTests {
    public static void main(String[] args) {
        List<String> failures = Baseline20Cases.failures();
        failures.forEach(System.out::println);
        System.out.println((failures.isEmpty() ? "All " + Baseline20Cases.count() + " cases read as by 2.0.0, with "
            + Baseline20Cases.exceptions() + " listed exceptions" : failures.size() + " differences from 2.0.0"));
        if (!failures.isEmpty()) System.exit(1);
    }
}
