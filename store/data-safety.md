# Play Console: Data safety form

Proposed answers for SpendVice 2.4, derived from the code. The wording of the form and of the definitions changes; **check every point against the current Play Console and help pages at submission.**

Source consulted on 28 December 2026 (read as an automated summary of a stored copy, so re-read the live page): [Provide information for Google Play's Data safety section](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en). As understood from it:

- "Collect" means transmitting data off the user's device.
- Data processed only on the device and not sent off it is out of scope.
- A transfer that the user specifically starts is not counted as "sharing".
- Every developer with an app on Play completes the form and links a privacy policy, also when no data is collected.

## What the code does

| Data | Where it goes |
| --- | --- |
| Notification title and text from picked apps | Read and stored on the device only (with sync on, the one example of a taught message type, and a fingerprint of the message each purchase was made from, not the message itself, are in the encrypted copies; backup files hold the fingerprint too, also with sync off) |
| Purchases, money back, trips, budgets, settings, time of consent | Stored on the device (and, with sync on, in the encrypted copies; the time of consent never) |
| Message types you've taught, with the one notification title and text each was made from | Stored on the device; included in backup files (and, with sync on, in the encrypted copies). A shared message type file holds only the pattern |
| Imported bank statements | Read on the device; the file is not stored. The purchases, the file name (which may contain an account number), the column headings and column choices are kept, also in backups (and, with sync on, in the encrypted copies) |
| Companion names, splits, settlements | Stored on the device; included in backup files (and, with sync on, in the encrypted copies) |
| Names of installed launcher apps (app picker) | Read on the device; only the picked package names are stored |
| Receipt notifications | Shown on the device with amount and shop, possibly on the lock screen |
| Home screen widget | Totals, and during a trip its name and what is left today, on the home screen; amounts can be hidden |
| Automatic backup | Off until the user chooses a folder; then written there, encrypted only with a passphrase. Another app that syncs the folder can copy the files off the device |
| Cash withdrawals, cash, goals | Recognised and stored on the device; included in backup files (and, with sync on, in the encrypted copies) |
| Renewal reminders | The list of planned reminders (subscription name and price) is stored on the device; the notifications can be read on the lock screen unless the phone hides sensitive content |
| App lock and screen privacy | Android checks the fingerprint, face, PIN or pattern; biometric data is neither collected nor accessible to the app. Only the chosen lock and screen privacy settings are kept, on the device, and they are not in backup files |
| Quick Settings tile and launcher shortcuts | Show no purchase data; a locked phone must be unlocked first |
| Year in review summary | Android share sheet, only when the user starts it; shop names only if ticked, trip names never |
| Sync (optional, off by default): records | Purchases, money back, trips, budgets, cash, goals, rules, names and settings, encrypted on the device with a key from the user's passphrase, written to the hidden app folder (`appDataFolder`) of the user's own Google Drive. Neither the developer nor Google can read them. Google does see the number of files, their names (with a random number per device), sizes and times |
| Sync: `meta.svsync` | **Not encrypted**, so Google can read it, same folder: what is needed to check the passphrase, and each device's name (by default the kind of system, such as "Android"; the user can change it), a random number made by the app and the time of its last sync |
| Sync: sign-in | Google Play services (`AuthorizationClient`), single scope `drive.appdata`. The app gets an access token. The account's e-mail address, which stays on the device, is normally the name picked in Android's account chooser; in a web browser (and if the chooser gives none) Drive is asked for it. The app creates no account |
| Rate request to `api.frankfurter.dev` | Date (or `latest`) and home currency code. The server also sees the IP address and ordinary HTTP headers |
| Google Play Billing Library | When the Pro page is opened, the app asks Google Play on the device for the product and price. The library may send its own diagnostics to Google |
| CSV, backup, trip summary, balance text, message type file | Android share sheet, only when the user starts it |

The app declares `INTERNET`, `USE_BIOMETRIC` (for the app lock; a normal permission, so Android shows no prompt for it), `POST_NOTIFICATIONS` and `RECEIVE_BOOT_COMPLETED` (to set the next renewal reminder again after a restart or an update; nothing is read or sent), plus the notification listener service and the Quick Settings tile service. The billing library adds `com.android.vending.BILLING`, and its own manifest may add more: check the merged manifest of the built app. There is no analytics, advertising or crash-reporting SDK of the app's own; the billing library is the one third-party SDK that talks to Google. `allowBackup` is `false`. The network requests in `www/` are the rates (`js/rates.js`) and, with sync on, Google Drive (`js/sync/drive.js`, and the account's address in `js/native/sync.js`); the content security policy limits the web part to the app itself, `api.frankfurter.dev` and `www.googleapis.com`. The app's own native code for sync uses Google Play services (`com.google.android.gms:play-services-auth`): check what that library declares and collects, as for billing.

## Proposed answers

| Question | Answer |
| --- | --- |
| Does the app collect or share any of the required user data types? | **No**, subject to the billing library check below |
| Data types collected | None by the app's own code |
| Data types shared | None |
| Privacy policy URL | The published `privacy.html` (see below) |

Reasoning: with sync off, purchases, notifications and names are not sent off the device by the app, and exports are started by the user. The backup folder is chosen by the user. Sync is off until the user turns it on; what it sends is encrypted on the device before it leaves, with a key the developer never has, and goes to the user's own Drive, not to the developer. As understood from the help page above, data that is end-to-end encrypted need not be declared as collected, and a transfer the user starts is not sharing. **Check both on the live page before submitting.** The rate request carries a date and a currency code, which do not describe the user. The IP address arrives with any web request and is not used by the developer for location or identification.

**To check before submitting:** Google publishes what the Play Billing Library itself collects and how to declare it. Read the current guidance for the library version in `android/app/build.gradle`, and change the answers if it says so.

**Judgement call to confirm:** a home currency code hints at the user's region, and the rate service is a third party. The reading above is that neither makes it one of the form's data types. If Google or a lawyer disagrees, declare it before release.

**Judgement call to confirm (sync):** the unencrypted `meta.svsync` holds device names and a random number per installation. It lies in the user's own Drive and the developer cannot reach it, but it is not end-to-end encrypted. If Google or a lawyer reads "Device or other IDs" or "Other info" as covering it, declare that type as collected, optional, for "App functionality", encrypted in transit, not shared, and point to **Delete synced copies from Google Drive** for deletion.

**Sign-in:** the app has no accounts of its own, so the form's account creation and account deletion questions are expected to be answered "My app does not allow users to create an account" (to verify in the form).

**OAuth:** the Google sign-in also needs the consent screen set up in Google Cloud, with this privacy policy's address: see [google-sign-in-setup.md](google-sign-in-setup.md).

If the answer is "No", the follow-up questions about encryption in transit and data deletion are expected not to apply (to verify in the form). For the record: the rate request and every request to Google use HTTPS.

## Privacy policy

- Publish `docs/` with GitHub Pages and use the address of `privacy.html`. Confirm the page is public before submitting.
- Inside the app the policy is reachable from the consent step of the first run (link **Privacy policy**) and from **Settings**, under notification access. The app holds its own copy, with a link to the web page: check that the address in `www/js/views/setup.js` is the published one.
- Source for the policy requirements: [User Data policy](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en).

## Revisit this form when

- Another SDK is added, the billing library is updated, or selling is switched on.
- Sync changes (a server, another scope, something unencrypted), or crash reporting, analytics or a bank connection is added.
- The exchange-rate service changes or anything else is added to its request.
