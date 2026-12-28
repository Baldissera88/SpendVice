package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class PurchaseParserTest {

    @Test
    public void allCases() {
        assertEquals("", String.join("\n", ParserCases.failures()));
    }

    @Test
    public void samePayment() {
        assertEquals("", String.join("\n", ParserCases.twinFailures()));
    }
}
