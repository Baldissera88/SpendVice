package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class RefundsTest {

    @Test
    public void allCases() {
        assertEquals("", String.join("\n", RefundCases.failures()));
    }
}
