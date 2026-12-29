# Testing

## In the sandbox or on a PC, without Android

- `npm test`: the web app's logic with node.
- `npm run test:java`: the notification parsers, with a JDK only.
- `python3 tests/smoke/run.py`: the web app in a browser with a stand-in for the phone (needs Python Playwright).

## On an Android emulator

`.github/workflows/emulator.yml` runs on every push to a `ci/**` branch and can be started by hand. It builds the debug APK, boots emulators and runs the instrumented tests in `android/app/src/androidTest/`. It does not run on `main`. A run takes about 11 minutes; the API levels run side by side.

| Emulator | Android | WebView of the image |
| --- | --- | --- |
| API 33 | 13 | 109 |
| API 34 | 14 | 113 |
| API 36 | 16 | 133 |
| API 37.0 (16 KB pages) | 17 | 145 |

The app supports Android 8 (API 26), but the web app needs a newer WebView than the older images carry. With the API 26 image (WebView 69) only the header is drawn (`SyntaxError`), and with the API 31 image (WebView 91) the first screen says "Something went wrong" (`Object.hasOwn is not a function`). Phones normally update WebView through Google Play; the emulator images do not, so these levels are not in the matrix.

The test APK is a second app on the phone, a made-up bank called "Eksempel Bank", so the notifications it posts are read by SpendVice the way another app's are. A second sender, the shell, stands in for a wallet. The web app is driven by scripts injected into its own WebView, and every plugin call goes over the real Capacitor bridge. The orchestrator clears the app's data before each test.

| Test | What it proves |
| --- | --- |
| `SetupTest` | The app starts, the WebView renders under the content security policy, the bridge is the native one, the home currency and consent are saved, "Open settings" reaches Android's settings, the access status follows, and the picked app is stored natively. |
| `ListenerTest.paymentFromAnotherApp…` | A bank notification becomes a purchase with the right amount, currency, home amount and shop, shown on Home. |
| `ListenerTest.theSamePaymentFromAWallet…` | The same payment from a second app is stored once (Android 12 and later). |
| `ListenerTest.refundAndCashWithdrawal…` | A refund is taken off its purchase and a withdrawal goes to the cash wallet. |
| `ListenerTest.unrecognisedText…` | An unrecognised text is listed under Latest notifications. |
| `ListenerTest.…NotPickedIsIgnored` | Nothing is read from an app that is not picked. |
| `ListenerTest.…WhileTheAppIsClosed…` | A payment posted while no screen is open is there on the next start. |
| `SystemSurfacesTest` | The receipt with a category button and a tap on it; both widgets bound in a widget host, also updated while the app is closed; the Quick Settings tile clicked (Android 10 and later); the cash shortcut; a due reminder posted and tapped; the boot receiver setting the alarm again. |
| `BackupTest` | A folder picked in Android's picker, a backup written there, all data deleted, the backup restored from the first screen. |
| `UpgradeTest` | Data, the picked apps and notification access survive installing this build over 2.0.0, and payments are still read. Both builds use the machine's debug key. |

`BackupTest` waits ten seconds on the restore preview before confirming. Confirming at once can lose the restored data: see `apply()` in `www/js/views/backup.js`, where `ctx.state` is replaced only after the save, so a sync running at that moment saves the old state over it. Remove the wait when that is fixed.

On a failure the job log has a `RESULT FAIL` line, lines tagged `SVTEST` with the page text and stored state, and the artifact `emulator-api…` holds screenshots, the logcat and the test report.

To run them with your own emulator or phone (this erases SpendVice's data on it):

```
npm ci
npx cap sync android
cd android
./gradlew connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.notClass=dk.baldissera.spendvice.UpgradeTest
```

## Not covered

- Real banks and wallets. The notification texts in the tests are the app's own sample texts.
- Phone makers' battery managers, which may stop the listener, and a real restart of the phone (the boot receiver is called directly).
- The "Allow restricted settings" step for apps installed from a file: the test grants notification access from the shell.
- Android 8 to 12, because of the WebView of their images (above).
- Upgrading from a released APK, which is signed with the release key.
- Release builds, Google Play billing, cloud backup folders, the file share sheet, statement import and passphrase-protected backups.
- The reminder alarm firing by itself after days, and the widget at midnight.
- Looks: sizes, dark mode, large text and launchers. The browser tests take screenshots of the web pages.
