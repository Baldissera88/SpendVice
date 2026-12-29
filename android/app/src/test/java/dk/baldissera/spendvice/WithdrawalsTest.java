package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class WithdrawalsTest {

    @Test
    public void allCases() {
        assertEquals("", String.join("\n", WithdrawalCases.failures()));
    }
}
