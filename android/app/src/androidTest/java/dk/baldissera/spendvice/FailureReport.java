package dk.baldissera.spendvice;

import android.util.Log;
import androidx.test.uiautomator.UiDevice;
import java.io.ByteArrayOutputStream;
import org.junit.rules.TestWatcher;
import org.junit.runner.Description;

/** A screenshot and the app's state when a test fails. The workflow pulls the pictures. */
public final class FailureReport extends TestWatcher {

    static final String FOLDER = "/data/local/tmp/sv-fail";

    @Override
    protected void starting(Description description) {
        Log.i("SVTEST", "Start " + description.getDisplayName());
    }

    @Override
    protected void failed(Throwable error, Description description) {
        Log.e("SVTEST", "FAILED " + description.getDisplayName(), error);
        String name = description.getTestClass().getSimpleName() + "_" + description.getMethodName();
        try {
            Device.shell("mkdir -p " + FOLDER);
            Device.shell("screencap -p " + FOLDER + "/" + name + ".png");
            ByteArrayOutputStream windows = new ByteArrayOutputStream();
            UiDevice device = UiDevice.getInstance(Device.instrumentation());
            device.dumpWindowHierarchy(windows);
            StringBuilder words = new StringBuilder(device.getCurrentPackageName() + ":");
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("(?:text|content-desc)=\"([^\"]+)\"")
                .matcher(windows.toString("UTF-8"));
            while (m.find() && words.length() < 1500) words.append(" [").append(m.group(1)).append(']');
            Log.e("SVTEST", "on screen " + words);
        } catch (Exception problem) {
            Log.e("SVTEST", "Could not take a screenshot: " + problem);
        }
        App.describe();
    }
}
