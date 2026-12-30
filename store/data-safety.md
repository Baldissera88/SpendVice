# Play Console: Data safety form

Proposed answers for SpendVice 2.3, derived from the code. The wording of the form and of the definitions changes; **check every point against the current Play Console and help pages at submission.**

Source consulted on 28 December 2026 (read as an automated summary of a stored copy, so re-read the live page): [Provide information for Google Play's Data safety section](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en). As understood from it:

- "Collect" means transmitting data off the user's device.
- Data processed only on the device and not sent off it is out of scope.
- A transfer that the user specifically starts is not counted as "sharing".
- Every developer with an app on Play completes the form and links a privacy policy, also when no data is collected.

## What the code does

| Data | Where it goes |
| --- | --- |
| Notification title and text from picked apps | Read and stored on the device only |
| Purchases, money back, trips, budgets, settings, time of consent | Stored on the device only |
| Message types you've taught, with the one notification title and text each was made from | Stored on the device; included in backup files. A shared message type file holds only the pattern |
| Imported bank statements | Read on the device; the file is not stored. The purchases, file name and column choices are kept, also in backups |
| Companion names, splits, settlements | Stored on the device; included in backup files |
| Names of installed launcher apps (app picker) | Read on the device; only the picked package names are stored |
| Receipt notifications | Shown on the device with amount and shop, possibly on the lock screen |
| Home screen widget | Totals, and during a trip its name and what is left today, on the home screen; amounts can be hidden |
| Automatic backup | Off until the user chooses a folder; then written there, encrypted only with a passphrase. Another app that syncs the folder can copy the files off the device |
| Cash withdrawals, cash, goals | Recognised and stored on the device; included in backup files |
| Renewal reminders | The list of planned reminders (subscription name and price) is stored on the device; the notifications can be read on the lock screen unless the phone hides sensitive content |
| App lock and screen privacy | Android checks the fingerprint, face, PIN or pattern; biometric data is neither collected nor accessible to the app. Only the chosen lock and screen privacy settings are kept, on the device, and they are not in backup files |
| Quick Settings tile and launcher shortcuts | Show no purchase data; a locked phone must be unlocked first |
| Year in review summary | Android share sheet, only when the user starts it; shop names only if ticked, trip names never |
| Rate request to `api.frankfurter.dev` | Date (or `latest`) and home currency code. The server also sees the IP address and ordinary HTTP headers |
| Google Play Billing Library | When the Pro page is opened, the app asks Google Play on the device for the product and price. The library may send its own diagnostics to Google |
| CSV, backup, trip summary, balance text, message type file | Android share sheet, only when the user starts it |

The app declares `INTERNET`, `USE_BIOMETRIC` (for the app lock; a normal permission, so Android shows no prompt for it), `POST_NOTIFICATIONS` and `RECEIVE_BOOT_COMPLETED` (to set the next renewal reminder again after a restart or an update; nothing is read or sent), plus the notification listener service and the Quick Settings tile service. The billing library adds `com.android.vending.BILLING`, and its own manifest may add more: check the merged manifest of the built app. There is no analytics, advertising or crash-reporting SDK of the app's own; the billing library is the one third-party SDK that talks to Google. `allowBackup` is `false`. The only network request in `www/` is the one in `js/rates.js`, and the content security policy limits the web part to the app itself and `api.frankfurter.dev`. The app's own native code makes no network calls.

## Proposed answers

| Question | Answer |
| --- | --- |
| Does the app collect or share any of the required user data types? | **No**, subject to the billing library check below |
| Data types collected | None by the app's own code |
| Data types shared | None |
| Privacy policy URL | The published `privacy.html` (see below) |

Reasoning: purchases, notifications and names are not sent off the device by the app, and exports are started by the user. The backup folder is chosen by the user. The rate request carries a date and a currency code, which do not describe the user. The IP address arrives with any web request and is not used by the developer for location or identification.

**To check before submitting:** Google publishes what the Play Billing Library itself collects and how to declare it. Read the current guidance for the library version in `android/app/build.gradle`, and change the answers if it says so.

**Judgement call to confirm:** a home currency code hints at the user's region, and the rate service is a third party. The reading above is that neither makes it one of the form's data types. If Google or a lawyer disagrees, declare it before release.

If the answer is "No", the follow-up questions about encryption in transit and data deletion are expected not to apply (to verify in the form). For the record: the rate request uses HTTPS.

## Privacy policy

- Publish `docs/` with GitHub Pages and use the address of `privacy.html`. Confirm the page is public before submitting.
- Inside the app the policy is reachable from the consent step of the first run (link **Privacy policy**) and from **Settings**, under notification access. The app holds its own copy, with a link to the web page: check that the address in `www/js/views/setup.js` is the published one.
- Source for the policy requirements: [User Data policy](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en).

## Revisit this form when

- Another SDK is added, the billing library is updated, or selling is switched on.
- Cloud sync, crash reporting, analytics or a bank connection is added.
- The exchange-rate service changes or anything else is added to its request.
