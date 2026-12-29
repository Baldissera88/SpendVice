# Testing

## In the sandbox or on a PC, without Android

- `npm test`: the web app's logic with node.
- `npm run test:java`: the notification parsers, with a JDK only.
- `python3 tests/smoke/run.py`: the web app in a browser with a stand-in for the phone (needs Python Playwright).

## On an Android emulator

`.github/workflows/emulator.yml` runs on every push to a `ci/**` branch and can be started by hand. It builds the debug APK, boots emulators and runs the instrumented tests in `android/app/src/androidTest/`. It does not run on `main`.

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
| `SystemSurfacesTest` | The receipt with its category buttons and tap; both widgets bound in a widget host, also updated while the app is closed; the Quick Settings tile clicked (Android 10 and later); the cash shortcut; a due reminder posted and tapped; the boot receiver setting the alarm again. |
| `BackupTest` | A folder picked in Android's picker, a backup written there, all data deleted, the backup restored from the first screen. |
| `UpgradeTest` | Data, the picked apps and notification access survive installing this build over 2.0.0, and payments are still read. Both builds use the machine's debug key. |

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
- Upgrading from a released APK, which is signed with the release key.
- Release builds, Google Play billing, cloud backup folders, the file share sheet, statement import and passphrase-protected backups.
- The reminder alarm firing by itself after days, and the widget at midnight.
- Looks: sizes, dark mode, large text and launchers. The browser tests take screenshots of the web pages.
