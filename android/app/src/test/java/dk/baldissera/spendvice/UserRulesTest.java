package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class UserRulesTest {

    @Test
    public void allCases() {
        assertEquals("", String.join("\n", UserRulesCases.failures("../../tests")));
    }
}
