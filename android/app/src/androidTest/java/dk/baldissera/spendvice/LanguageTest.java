package dk.baldissera.spendvice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetHostView;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.os.SystemClock;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Only English is read at start; another language is fetched by the real WebView when it is needed.
 * The Quick Settings tile is not here: its name is an Android resource and follows the phone.
 */
@RunWith(AndroidJUnit4.class)
public class LanguageTest {

    /** Words of the first screens in English that no German or Danish text there has. */
    private static final String[] ENGLISH = {"welcome to", "today", "purchases", "latest", "add purchase", "settings"};

    @Rule(order = 0)
    public final EmulatorOnly emulator = new EmulatorOnly();

    @Rule(order = 1)
    public final FailureReport report = new FailureReport();

    private static void choose(String code, String heading) throws Exception {
        App.go("settings");
        App.fill("select[name=language]", code, "change");
        App.waitForText("#region h2", heading);
        Log.i("SVTEST", "language " + code + ": settings say " + heading);
    }

    /**
     * Starts the app and reads the page over and over from the moment its web view can be asked, so
     * that English shown before the other language has arrived is seen.
     */
    static void openReadingEverything(String awaited) throws Exception {
        Device.app().startActivity(App.launcherIntent());
        List<String> seen = new ArrayList<>();
        AtomicReference<String> last = new AtomicReference<>("");
        long end = SystemClock.uptimeMillis() + 60_000;
        int reads = 0;
        while (!last.get().contains(awaited.toLowerCase(Locale.ROOT))) {
            assertTrue("no '" + awaited + "' after " + reads + " reads: " + last.get(), SystemClock.uptimeMillis() < end);
            if (App.resumed() == null) {
                SystemClock.sleep(10);
                continue;
            }
            // Lower case: the style sheet writes some labels in capitals.
            last.set(App.text("document.body ? document.body.innerText : ''").toLowerCase(Locale.ROOT));
            reads++;
            if (seen.isEmpty() || !seen.get(seen.size() - 1).equals(last.get())) seen.add(last.get());
        }
        Log.i("SVTEST", "start: " + reads + " reads, " + seen.size() + " different pages");
        for (String page : seen) {
            Log.i("SVTEST", "start page: " + page.replace('\n', '|'));
            for (String english : ENGLISH) assertFalse("'" + english + "' was shown: " + page, page.contains(english));
        }
        App.waitForPage();
    }

    private static Notification receipt(String titlePart) throws Exception {
        AtomicReference<Notification> found = new AtomicReference<>();
        Device.waitFor("a receipt with '" + titlePart + "'", 30_000, () -> {
            Notification posted = SystemSurfacesTest.posted("receipt:");
            if (posted == null) return false;
            String title = String.valueOf(posted.extras.getCharSequence(Notification.EXTRA_TITLE));
            Log.i("SVTEST", "receipt title: " + title);
            found.set(posted);
            return title.contains(titlePart);
        });
        return found.get();
    }

    private static String channelName() {
        NotificationChannel channel = Device.app().getSystemService(NotificationManager.class)
            .getNotificationChannel("receipts");
        return channel == null ? null : String.valueOf(channel.getName());
    }

    private static void widgetShows(AtomicReference<AppWidgetHostView> widget, String... parts) throws Exception {
        for (String part : parts) {
            Device.waitFor("the widget to show " + part, 30_000, () -> SystemSurfacesTest.onMain(widget, part));
        }
    }

    @Test
    public void germanChosenInTheAppIsThereAtOnceAndAfterARestart() throws Exception {
        App.setUp();
        assumeTrue("the emulator is not in English", App.text("navigator.language").startsWith("en"));

        choose("de", "Währung und Sprache");
        App.waitForText("#main h1", "Einstellungen");
        App.waitForText("nav.tabs", "Käufe");
        // Pages that are not on the first screen.
        App.go("settings/sync");
        App.waitForText("#main h1", "Synchronisierung");
        App.go("settings/backup");
        App.waitForText("#main h1", "Automatisches Backup");
        App.go("home");
        App.waitForText("#today-total", "Heute");

        App.close();
        openReadingEverything("Heute");
        App.waitForText("nav.tabs", "Käufe");
        App.waitForListener();

        // Recorded by the listener with no screen open: the words are those the phone was given.
        App.close();
        Device.bankPosts("Card payment", "You paid 45,00 DKK at Corner Deli");
        Notification german = receipt("Erfasst: ");
        String title = String.valueOf(german.extras.getCharSequence(Notification.EXTRA_TITLE));
        assertTrue(title, title.contains("45,00") && title.contains("Corner Deli"));
        assertEquals("Kaufbelege", channelName());

        Device.shell("appwidget grantbind --package " + Device.APP + " --user 0");
        AppWidgetHost host = new AppWidgetHost(Device.app(), 78);
        AtomicReference<AppWidgetHostView> widget = new AtomicReference<>();
        try {
            Device.instrumentation().runOnMainSync(host::startListening);
            AppWidgetManager manager = AppWidgetManager.getInstance(Device.app());
            int id = host.allocateAppWidgetId();
            assertTrue("could not bind the widget", manager.bindAppWidgetIdIfAllowed(id,
                new ComponentName(Device.app(), SpendWidgetWideProvider.class)));
            AppWidgetProviderInfo info = manager.getAppWidgetInfo(id);
            Device.instrumentation().runOnMainSync(() -> widget.set(host.createView(Device.app(), id, info)));
            widgetShows(widget, "Heute", "Dieser Monat", "45,00");

            App.open();
            App.waitForPurchases(1);
            choose("zh", "货币和语言");
            widgetShows(widget, "今天", "本月");
            Device.app().getSystemService(NotificationManager.class).cancelAll();
            Device.bankPosts("Card payment", "You paid 30,00 DKK at Kiosk Eksempel");
            receipt("已记录");
            assertEquals("记账回执", channelName());

            choose("en", "Currency and language");
            App.waitForText("nav.tabs", "Home");
            widgetShows(widget, "Today", "This month");
            App.go("home");
            App.waitForText("#today-total", "Today");
        } finally {
            host.deleteHost();
            Device.shell("appwidget revokebind --package " + Device.APP + " --user 0");
        }
    }

    /** Each test starts with no data, so this is a first run. */
    @Test
    public void theFirstRunIsInDanishWhenTheAppsLanguageIsDanish() throws Exception {
        Device.prepare();
        try {
            assumeTrue("this image cannot give one app its own language (API 33)", Device.setAppLocale("da-DK"));
            openReadingEverything("Velkommen til SpendVice");
            String asked = App.text("navigator.languages.join()");
            Log.i("SVTEST", "Danish: navigator.languages " + asked);
            assertTrue("the web view asks for " + asked, asked.startsWith("da"));
            App.waitForRoute("setup");
            App.waitForText(App.PRIMARY, "Næste");
            App.waitForText(".onboarding h1", "Velkommen til SpendVice");
        } finally {
            Device.removeOurAppLocale();
        }
    }
}
