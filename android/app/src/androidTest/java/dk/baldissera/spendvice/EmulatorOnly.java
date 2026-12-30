package dk.baldissera.spendvice;

import org.junit.rules.TestRule;
import org.junit.runner.Description;
import org.junit.runners.model.Statement;

/**
 * The outermost rule of every test class. On a real phone the test is skipped before anything is
 * changed. On an emulator, the settings and the PIN that a test set are put back after it, also
 * after a failure, and before it if an earlier run died.
 */
public final class EmulatorOnly implements TestRule {

    @Override
    public Statement apply(Statement base, Description description) {
        return new Statement() {
            @Override
            public void evaluate() throws Throwable {
                Device.requireEmulator();
                Device.restore();
                try {
                    base.evaluate();
                } finally {
                    Device.restore();
                }
            }
        };
    }
}
