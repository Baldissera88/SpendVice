import dk.baldissera.spendvice.NotWithdrawalCases;
import java.util.List;

/** Checks that nothing innocent is read as a cash withdrawal. */
public class RunNotWithdrawalTests {
    public static void main(String[] args) {
        List<String> failures = NotWithdrawalCases.failures();
        failures.forEach(System.out::println);
        System.out.println(failures.isEmpty() ? "None of " + NotWithdrawalCases.purchases() + " purchases, "
            + NotWithdrawalCases.neither() + " other texts and " + NotWithdrawalCases.corpus()
            + " older inputs was wrongly read as a withdrawal" : failures.size() + " withdrawal false positives or errors");
        if (!failures.isEmpty()) System.exit(1);
    }
}
