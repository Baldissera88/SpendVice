package dk.baldissera.spendvice;

import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.os.Build;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * The API 31 emulator image carries WebView 91, which is too old for the web app. The app has to say
 * so. The workflow runs only this class on that image.
 */
@RunWith(AndroidJUnit4.class)
public class OldWebViewTest {

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    @Test
    public void asksForANewerAndroidSystemWebView() throws Exception {
        assumeTrue("only the API 31 image", Build.VERSION.SDK_INT == 31);
        Device.prepare();
        UiDevice device = UiDevice.getInstance(Device.instrumentation());
        Device.app().startActivity(App.launcherIntent());
        Device.waitFor("the page that asks for a newer WebView", 60_000,
            () -> device.hasObject(By.pkg(Device.APP).textContains("Android System WebView"))
                || device.hasObject(By.pkg(Device.APP).descContains("Android System WebView")));
        Log.i("SVTEST", "shown on " + App.text("navigator.userAgent"));
        Device.waitFor("unsupported.html", 20_000, () -> "/unsupported.html".equals(App.text("location.pathname")));
        // The way back into the app after the update: a link or a button, whatever it is worded.
        App.waitForElement("a[href], button");
        assertTrue("SpendVice is not on screen", App.resumed() != null);
    }
}
