# Notification access: justification, disclosure and Play checklist

SpendVice uses a `NotificationListenerService`. This is sensitive access, and a reviewer may question it.

## Status of the policy (checked 28 December 2026)

- **No Play policy text naming notification listeners or `BIND_NOTIFICATION_LISTENER_SERVICE` was found.** The two pages read, [User Data](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en) and a preview version of [Permissions and APIs that Access Sensitive Information](https://support.google.com/googleplay/android-developer/answer/16909972), do not mention it. The [current version of the permissions page](https://support.google.com/googleplay/android-developer/answer/16558241) could not be read.
- So it is **not confirmed** whether there is a dedicated declaration form. None is listed on the preview page. Check *Play Console > Policy and programs > App content* after uploading the first bundle.
- The User Data policy does set rules for a prominent disclosure and consent. Assume they apply, because notification text is personal and financial data, even though the app does not send it anywhere.
- Both pages were read as automated summaries of stored copies. Re-read the live pages before submitting.

## Justification text (for review notes, an appeal or a form)

> SpendVice is a purchase log. Its core function is to record the user's own purchases automatically from the payment notifications that wallet and banking apps show on the phone. The notification listener is the only way to do this without asking for bank credentials. The user picks which apps are read. SpendVice checks the sending package of each notification and ignores it unless that app was picked. From picked apps it reads title, text and time, and extracts shop, amount and currency on the device. Notification content is never sent off the device by the app, with one exception that the user controls: if they turn on the optional sync, what was read from notifications (shop, amount, time, the payment app and a fingerprint of the message, not the message itself, which backup files hold too), and the one notification title and text kept with a message type they taught, are part of the copies, which are encrypted on the device and stored in the user's own Google Drive. The app has no server, no account of its own, no analytics and no advertising. The last 100 notifications from picked apps are kept on the device so that the user can see why a purchase was missed, and can be cleared at any time. The user can teach the app the wording of a message it did not recognise; that one example is kept with the format. Messages about money back are read the same way and the amount is deducted from the purchase, and cash withdrawals are kept as cash instead of being counted as spending. If the user turns them on, the app shows its own notification for each recorded purchase, and writes backup files to a folder the user chooses, which include those examples. Without this access the app still works for manually entered purchases.

## In-app disclosure (built into setup)

As understood from the User Data policy: the disclosure is shown inside the app during normal use, before the access is requested; it says what is read and how it is used; consent needs an affirmative action; leaving the screen is not consent; a privacy policy or terms alone are not enough.

SpendVice shows this as step 2 of the first run, before anything leads to Android's settings. The texts are the `consent.*` strings in `www/js/i18n/en.js`:

> **SpendVice reads payment notifications**
>
> Android’s notification access lets an app see all your notifications.
>
> **What is read**
> The title, text and time of notifications from the apps you choose, also while SpendVice is closed. Notifications from other apps are ignored.
>
> **Why**
> To record your purchases automatically: the shop, the amount and the currency.
>
> **Where it stays**
> The shop, the amount and the last 100 notifications from your chosen apps are stored on this phone. They are not sent to us or anyone else.
>
> **What is sent out**
> Only a date and your home currency code, to the exchange-rate service, so that foreign amounts can be converted.
>
> Link: **Privacy policy**. Buttons: **I agree, continue** / **Not now**.
>
> Without this you add purchases yourself. You can turn it on later in Settings.

- **Not now** leaves a usable app with manual entry. No apps are watched.
- Consent is stored with its time and version. It can be withdrawn in **Settings** (**Withdraw consent**), which makes SpendVice forget the chosen apps.
- Someone who set up version 1.x is shown the same disclosure the next time the app is opened. Until they answer, the listener keeps reading the apps chosen earlier.
- Before submitting, check that every language has its own `consent.*` text.

## Demo video (prepare in case it is asked for)

Fresh install, disclosure, "I agree, continue", Android's access screen, choosing one app, a test payment notification, the purchase appearing, the receipt notification, clearing the log, turning access off.

## Checklist

"Seen" means read on a Google page on 28 December 2026 (as a summary). Everything marked "verify" must be confirmed in the Play Console at submission.

| Item | What to do | Status |
| --- | --- | --- |
| Prominent disclosure and consent | Built, see above; check it on a real phone | Seen ([User Data](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en)) |
| Privacy policy URL | In the app already. Publish `docs/` and enter the address in the Console; public, not a PDF, naming developer and contact | Seen (same page) |
| Data safety form | See [data-safety.md](data-safety.md) | Seen ([help page](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en)) |
| Permissions declaration | `com.android.vending.BILLING` comes with the billing library. `INTERNET`, `USE_BIOMETRIC` (the optional app lock; a normal permission; Android does the check, and biometric data is neither collected nor accessible to the app), `POST_NOTIFICATIONS` and `RECEIVE_BOOT_COMPLETED` (renewal reminders after a restart) are not on the preview page's list; no `QUERY_ALL_PACKAGES`, SMS, exact alarms or accessibility. The Quick Settings tile is a service guarded by the system's bind permission | Verify ([preview page](https://support.google.com/googleplay/android-developer/answer/16909972)) |
| Target API level | New apps and updates from 31 August 2026 need API 36 or higher; the project targets 37 | Seen ([target API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en)) |
| Financial features declaration | Required from all developers with a Play app, also testing tracks. Proposed: "My app doesn't provide any financial features": no payments, lending, transfers or advice; splitting only calculates, and statement import reads a file the user picks. The one-time Pro purchase is an in-app purchase through Google Play, not a financial feature. Budgeting is not named in the list | Form seen ([help page](https://support.google.com/googleplay/android-developer/answer/13849271?hl=en)); the answer: verify |
| Content rating | Fill in the IARC questionnaire truthfully (no user-generated content shared in the app, no ads) | Verify ([help](https://support.google.com/googleplay/android-developer/answer/9898843?hl=en)) |
| Target audience | Adults; not designed for children | Verify |
| Ads declaration | No ads | Verify |
| In-app purchases | Selling is off. Before switching it on, follow [billing-setup.md](billing-setup.md) | Verify |
| App access | No login needed; tell reviewers that manual entry works without any payment app, and how to trigger a capture | Verify |
| Closed testing before production | New personal developer accounts are expected to need a closed test (12 testers for 14 days) first | Verify ([help](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en); title and link only, not read) |
| Developer account verification | Identity and contact details; some are shown publicly | Verify |
| Upload format | Android App Bundle (`.aab`) with Play App Signing. The workflow builds `SpendVice.aab`; it must be signed with the real key, so the signing secrets have to be set | Verify |
| Listing assets | Icon 512x512 PNG, feature graphic 1024x500 PNG or JPEG, phone screenshots. Export from `graphics/*.svg` | Verify |
| Listing text limits | Title 30, short 80, full 4000 characters; checked by `check-listing.py` | Verify ([help](https://support.google.com/googleplay/android-developer/answer/13393723?hl=en)) |
| Play Protect | Warnings or blocks for sideloaded apps with notification access may apply to the GitHub APK in some countries | Verify ([guidance](https://developers.google.com/android/play-protect/warning-dev-guidance), not read) |
| Mainland China | Google Play is understood not to be available there, so the Chinese listing reaches Chinese speakers elsewhere | Verify |
