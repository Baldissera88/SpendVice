# Play Console: Data safety form

Proposed answers for SpendVice 2.0, derived from the code. The wording of the form and of the definitions changes; **check every point against the current Play Console and help pages at submission.**

Source consulted on 28 December 2026 (read as an automated summary of a stored copy, so re-read the live page): [Provide information for Google Play's Data safety section](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en). As understood from it:

- "Collect" means transmitting data off the user's device.
- Data processed only on the device and not sent off it is out of scope.
- A transfer that the user specifically starts is not counted as "sharing".
- Every developer with an app on Play completes the form and links a privacy policy, also when no data is collected.

## What the code does

| Data | Where it goes |
| --- | --- |
| Notification title and text from picked apps | Read and stored on the device only |
| Purchases, trips, budgets, settings, time of consent | Stored on the device only |
| Companion names, splits, settlements | Stored on the device; included in the backup file the user exports |
| Names of installed launcher apps (app picker) | Read on the device; only the picked package names are stored |
| Rate request to `api.frankfurter.dev` | Date (or `latest`) and home currency code. The server also sees the IP address and ordinary HTTP headers |
| CSV, backup, trip summary, balance text | Android share sheet, only when the user starts it |

The app declares two permissions, `INTERNET` and `POST_NOTIFICATIONS`, plus the notification listener service. It contains no analytics, advertising or crash-reporting SDK. `allowBackup` is `false`. The only network request in `www/` is the one in `js/rates.js` (it asks for the dates of purchases that need a rate, and asks again for a day whose rate was not yet published), and the content security policy limits connections to the app itself and `api.frankfurter.dev`. The native code makes no network calls.

## Proposed answers

| Question | Answer |
| --- | --- |
| Does the app collect or share any of the required user data types? | **No** |
| Data types collected | None |
| Data types shared | None |
| Privacy policy URL | The published `privacy.html` (see below) |

Reasoning: purchases, notifications and names never leave the device through the app, and exports are started by the user. The rate request carries a date and a currency code, which do not describe the user. The IP address arrives with any web request and is not used by the developer for location or identification.

**Judgement call to confirm:** a home currency code hints at the user's region, and the rate service is a third party. The reading above is that neither makes it one of the form's data types. If Google or a lawyer disagrees, declare it before release.

If the answer is "No", the follow-up questions about encryption in transit and data deletion are expected not to apply (to verify in the form). For the record: the rate request uses HTTPS.

## Privacy policy

- Publish `docs/` with GitHub Pages and use the address of `privacy.html`. Confirm the page is public before submitting.
- Inside the app the policy is reachable from the consent step of the first run (link **Privacy policy**) and from **Settings**, under notification access. The app holds its own copy, with a link to the web page: check that the address in `www/js/views/setup.js` is the published one.
- Source for the policy requirements: [User Data policy](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en).

## Revisit this form when

- Play Billing or any other SDK is added.
- Cloud sync, crash reporting, analytics or a bank connection is added.
- The exchange-rate service changes or anything else is added to its request.
