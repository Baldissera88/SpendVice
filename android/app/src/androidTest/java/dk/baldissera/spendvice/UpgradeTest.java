package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assume.assumeTrue;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Data survives an update. Run in two parts by the workflow: "seed" with the 2.0.0 app installed,
 * then "verify" after the new build was installed over it. Uses nothing that 2.0.0 lacks.
 */
@RunWith(AndroidJUnit4.class)
public class UpgradeTest {

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    private static boolean phase(String name) {
        return name.equals(InstrumentationRegistry.getArguments().getString("upgradePhase"));
    }

    @Test
    public void seed() throws Exception {
        assumeTrue(phase("seed"));
        App.setUp();
        Device.bankPosts("Card payment", "You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel");
        App.waitForPurchases(1);
        assertEquals("2.0.0", version());
    }

    @Test
    public void verify() throws Exception {
        assumeTrue(phase("verify"));
        Device.prepare();
        App.open();
        App.waitForRoute("home");
        assertEquals("Hotel Eksempel", App.waitForPurchases(1).getString("merchant"));
        assertEquals(530.75, App.purchases().getJSONObject(0).getDouble("home"), 0.001);
        assertEquals(1, App.plugin("Spend.getWatched()").getJSONArray("packages").length());
        // Notification access and the listener carry over.
        App.waitForListener();
        Device.bankPosts("Card payment", "You paid 30,00 DKK at Kiosk Eksempel");
        App.waitForPurchases(2);
    }

    private static String version() throws Exception {
        return Device.app().getPackageManager().getPackageInfo(Device.APP, 0).versionName;
    }
}
