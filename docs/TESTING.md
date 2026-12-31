# Testing

## In the sandbox or on a PC, without Android

- `npm test`: the web app's logic with node.
- `npm run test:java`: the notification parsers, and the listener's list of picked apps and inbox file, with a JDK only.
- `python3 tests/smoke/run.py`: the web app in a browser with a stand-in for the phone (needs Python Playwright).

## On an Android emulator

`.github/workflows/emulator.yml` runs on every push to a `ci/**` branch and can be started by hand. It builds the debug APK, boots emulators and runs the instrumented tests in `android/app/src/androidTest/`. A push to `main` does not start it; started by hand (`workflow_dispatch`), it can run on any branch, `main` included. A run takes about 11 minutes; the API levels run side by side.

| Emulator | Android | WebView of the image |
| --- | --- | --- |
| API 33 | 13 | 109 |
| API 34 | 14 | 113 |
| API 36 | 16 | 133 |
| API 37.0 (16 KB pages) | 17 | 145 |

The app supports Android 8 (API 26), but the web app needs a newer WebView than the older images carry. With the API 26 image (WebView 69) only the header is drawn (`SyntaxError`), and with the API 31 image (WebView 91) the first screen says "Something went wrong" (`Object.hasOwn is not a function`). Phones normally update WebView through Google Play; the emulator images do not. So API 26 is not in the matrix, and API 31 runs only `OldWebViewTest`, which checks that the app asks for a newer Android System WebView.

The test APK is a second app on the phone, a made-up bank called "Eksempel Bank", so the notifications it posts are read by SpendVice the way another app's are. A second sender, the shell, stands in for a wallet. The web app is driven by scripts injected into its own WebView, and every plugin call goes over the real Capacitor bridge. The orchestrator clears the app's data before each test.

| Test | What it proves |
| --- | --- |
| `SetupTest` | The app starts, the WebView renders under the content security policy, the bridge is the native one, the home currency and consent are saved, "Open settings" reaches Android's settings, the access status follows, and the picked app is stored natively. |
| `ListenerTest.paymentFromAnotherApp…` | A bank notification becomes a purchase with the right amount, currency, home amount and shop, shown on Home. |
| `ListenerTest.theSamePaymentFromAWallet…` | The same payment from a second app is stored once (Android 12 and later). |
| `ListenerTest.refundAndCashWithdrawal…` | A refund is taken off its purchase and a withdrawal goes to the cash wallet. |
| `ListenerTest.unrecognisedText…` | An unrecognised text is listed under Latest notifications. |
| `ListenerTest.aShopInTheTitle…` | A day's spending with a shop as the title is recorded as a purchase at that shop. |
| `ListenerTest.aSpendingSummary…` | "You have spent this much today" is listed as not recognised; a payment at a named shop "today" is one purchase with the shop's name. |
| `ListenerTest.…NotPickedIsIgnored` | Nothing is read from an app that is not picked. |
| `ListenerTest.…WhileTheAppIsClosed…` | A payment posted while no screen is open is there on the next start. |
| `SystemSurfacesTest` | The receipt with a category button and a tap on it; both widgets bound in a widget host, also updated while the app is closed; the Quick Settings tile clicked (Android 10 and later); the cash shortcut; a due reminder posted and tapped; the boot receiver setting the alarm again. |
| `BackTest` | With Android's Back: a sheet with typed text asks before it is discarded; Back goes from Settings → Backup to Settings, to the page before and to Home, and from Home out of the app, which keeps reading; with the keyboard open the first Back only hides it; Back while the page is too busy to answer loses nothing typed. |
| `LockTest` | With a PIN set on the emulator (API 34 and 36): after leaving, nothing can be read until the PIN is entered; Back on the lock screen leaves without unlocking; a new start is covered before the first frame; a shortcut opens the add sheet only after unlocking; removing the PIN turns the lock off and says so; an open drop-down or date picker does not show over the lock; a cancelled prompt does not come straight back. On every level: screen privacy keeps the window secure while paused. |
| `SyncTest` | Sync is off: Settings → Sync explains it and offers Google sign-in, or says that Google Play services are needed; the first run's "I already use SpendVice on another device" opens the sign-in step and Back returns with nothing changed; the page asks Google for nothing during a first run and a purchase. |
| `ListenerTest.…Fingerprint…` | A purchase from a notification is stored with its fingerprint, and the same notification again makes no second purchase. |
| `SystemSurfacesTest` (link) | A `spendvice://` address with an amount and a shop fills in nothing, and other apps cannot open it. |
| `OldWebViewTest` | On the API 31 image the app says it needs a newer Android System WebView. |
| `LanguageTest.german…` | With the phone in English, German chosen in the settings is shown without a restart (settings, tabs, Sync, Backup, Home) and at once on the next start, with no English page on the way; the receipt, its channel and the widget are German, then Chinese, then English again. |
| `LanguageTest.theFirstRun…Danish` | With SpendVice's own language set to Danish (Android 13 and later), a first run is in Danish from the first page shown. |
| `LockTest.…LanguageChosenInTheApp` | The native lock screen and its button are in the language chosen in the app (API 34 and 36). |
| `ListenerTest.threePayments…` | Three payments posted while the app is closed, one with a line break and quotes, are each there once on the next start. |
| `ListenerTest.anAppUnpickedInSettings…` | An app that is un-picked in the settings is ignored at once, and read again when it is picked again. |
| `BackupTest` | A folder picked in Android's picker, a backup written there, all data deleted, the backup restored from the first screen. |
| `UpgradeTest` | Data, the picked apps and notification access survive installing this build over 2.0.0, and payments are still read. Both builds use the machine's debug key. |
| `UpgradeTest` (from 2.4.0) | Installed over 2.4.0: purchases read and typed, a refund, cash, the budget, a taught message type and German as the app's language survive; the first screen is German; two payments that waited in the old inbox file and one that arrives before the app is opened are each there once. |

On a failure the job log has a `RESULT FAIL` line, lines tagged `SVTEST` with the page text and stored state, and the artifact `emulator-api…` holds screenshots, the logcat and the test report.

### Emulator only

Never run these with a phone connected. The tests themselves refuse: unless at least two of three signs say "emulator" (hardware name, build fingerprint, the `qemu` system property), every test is reported as skipped and changes nothing. **Gradle does not refuse.** Before any test can skip, it installs the debug build, and afterwards it uninstalls the app. With the `clearPackageData` argument below, the orchestrator also erases SpendVice's data before every test. So name the emulator:

```
npm ci
npx cap sync android
cd android
ANDROID_SERIAL=emulator-5554 ./gradlew connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.clearPackageData=true -Pandroid.testInstrumentationRunnerArguments.notClass=dk.baldissera.spendvice.UpgradeTest
```

What a run changes on the emulator:

| Change | Afterwards |
| --- | --- |
| SpendVice and the "Eksempel Bank" test app are installed; SpendVice's data is erased before every test | Both are uninstalled by Gradle |
| The PIN 1234 is set (lock tests, API 34 and 36) | Removed, also after a failure. If the emulator already has a screen lock, these tests are skipped and the lock is left alone |
| Error dialogs hidden, screen kept on while charging, on-screen keyboard shown | Put back to what they were |
| The folder `Documents/SpendViceTest` is emptied and created | Deleted, with what is in it |
| Notification access and permission to post notifications, granted from the shell; widget binding; a Quick Settings tile | Binding and tile are removed again; the rest goes with the app |
| SpendVice gets its own language, Danish (`LanguageTest`, API 33 and later) | Taken away again, also after a failure |
| Animations off while Gradle runs the tests | Turned on again by Gradle |
| Screenshots of failed tests in `/data/local/tmp/sv-fail` | Left there |

If a run is killed, the next test on that emulator removes the PIN and the app's own language and puts the settings back.

A slow emulator may say that the launcher or System UI "isn't responding", which takes every tap and key until it is closed. The workflow hides such dialogs for the whole run, and each test closes one that is still up. The job log's "Cursor in a new purchase" lines say where the app put the cursor when the sheet was opened.

## The release build

R8 shrinks the release build only (`shrinkRelease` in `android/app/build.gradle`), so the tests above never run the code it has changed. `android/release-smoke.py` does, with adb alone: it installs the release APK and the test APK (for the made-up bank), taps through the first run, lets the bank post a payment, checks that it shows and that the log has no missing class or method, and prints `COLDSTART api=… median_ms=…` (the median `TotalTime` of five starts after a force-stop). It erases the app's data and refuses anything but an emulator.

```
cd android && ./gradlew assembleRelease assembleDebugAndroidTest
python3 -I release-smoke.py app/build/outputs/apk/release/app-release.apk app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
```

Without the signing key the release build is signed with the machine's debug key. `python3 -I android/release-smoke.py --self-test` checks the script's own reading of adb's output without a device. Times from an emulator compare one build with another; they say nothing about a phone.

## When Google Play services die on the emulator

On some runs Android kills the app with `depends on provider com.google.android.gms/.fonts.provider.FontsProvider in dying proc com.google.android.gms.persistent`: the WebView asks that provider for fonts, and Android stops the clients of a provider whose process dies. The app has no setting for it, and no rule inside the tests can rerun one, because the tests run in the process that is killed. It is not a fault of the app. The job finds that line in the log of a failed test and runs that test once more; a second failure counts. Switching the provider off on the emulator (`pm disable`) was tried and did not stop it.

## Not covered

- The name of the Quick Settings tile in another language: it is an Android resource, so it follows the phone's language (or the app's own, chosen in Android's settings), not the choice in SpendVice's settings. The phone's language itself cannot be changed by a test.

- Google sign-in and real sync: the emulators have no Google account. They must be tried on a phone, between two devices.
- What Google Play services sends by itself; only the requests of the app's own page are looked at.
- Real banks and wallets. The notification texts in the tests are the app's own sample texts.
- Phone makers' battery managers, which may stop the listener, and a real restart of the phone (the boot receiver is called directly).
- The "Allow restricted settings" step for apps installed from a file: the test grants notification access from the shell.
- Android 8 to 12, because of the WebView of their images (above), apart from the one check on API 31.
- The app lock with a fingerprint or face, its 1, 5 and 15 minute timeouts, a force-stopped app (the test shares its process), the Quick Settings tile on a locked app (the shortcut is used), and what screenshots and the recent apps show (only the window flag is checked). The PIN tests do not run on API 33 and 37.
- Upgrading from a released APK, which is signed with the release key.
- Release builds (except by `release-smoke.py`, see above), Google Play billing, cloud backup folders, the file share sheet, statement import and passphrase-protected backups.
- The reminder alarm firing by itself after days, and the widget at midnight.
- Looks: sizes, dark mode, large text and launchers. The browser tests take screenshots of the web pages.
