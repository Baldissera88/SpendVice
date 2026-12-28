import dk.baldissera.spendvice.ParserCases;
import java.util.List;

/** Runs the parser cases without Gradle or JUnit. */
public class RunParserTests {
    public static void main(String[] args) {
        List<String> failures = ParserCases.failures();
        failures.forEach(System.out::println);
        System.out.println((ParserCases.count() - failures.size()) + " of " + ParserCases.count() + " parser cases passed");
        List<String> twins = ParserCases.twinFailures();
        twins.forEach(System.out::println);
        System.out.println(twins.isEmpty() ? "Same-payment cases passed" : "Same-payment cases failed");
        if (!failures.isEmpty() || !twins.isEmpty()) System.exit(1);
    }
}
