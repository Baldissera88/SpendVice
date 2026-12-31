<h1 align="center">SpendVice</h1>

<p align="center">
  An Android app that records what you pay with your phone and shows it in your own currency. It reads the payment notifications of the apps you pick. No SpendVice server, no SpendVice account.
</p>

**[Download the latest release](../../releases/latest)**: `SpendVice.apk`. It needs Android 8.0 or later.

<p>
  <img alt="Version 2.5.0" src="https://img.shields.io/badge/version-2.5.0-1c7a6b">
  <a href="../../actions/workflows/build.yml"><img alt="Build" src="../../actions/workflows/build.yml/badge.svg"></a>
  <img alt="Android 8.0 or later" src="https://img.shields.io/badge/Android-8.0%2B-3ddc84">
  <a href="LICENSE"><img alt="Vice Tools License" src="https://img.shields.io/badge/license-Vice%20Tools%20License-6b4fbb"></a>
</p>

## Set up on the phone

1. Open **Releases** on the phone, download `SpendVice.apk` and open it. Android asks you to allow installs from the browser or file app the first time.
2. Start SpendVice. **Step 1 of 3:** check the home currency. It is suggested from the phone's region.
3. **Step 2 of 3:** read what SpendVice does with notifications and press **I agree, continue**. **Not now** skips automatic logging: you add purchases yourself and can agree later in **Settings**.
4. **Step 3 of 3:** press **Open settings** and turn SpendVice on in Android's list of notification access. Then tick the apps you pay with, for example Google Wallet and your bank's app, and press **Done**. Allow SpendVice to send notifications if you want budget warnings.
5. **If the switch is greyed out** (Android 13 and later do this to apps installed from a file): try the switch once, go back, press **Open app info**, open the ⋮ menu, choose **Allow restricted settings**, and then grant the access. The wording differs a little between phones.
6. In each of your payment apps, check that payment notifications are turned on.

**If Google Play Protect blocks the installation:** on some phones it stops the APK with "App blocked to protect your device", because SpendVice can read notifications and was not installed from Google Play. Nothing is wrong with the file. The ways forward are to install from Google Play once the app is published there, or to install from a computer with `adb install -r SpendVice.apk`.

If purchases stop appearing, open the phone's battery settings for SpendVice and allow it to run in the background. Some manufacturers stop background services aggressively.

A new APK installs over the old one and keeps your data, as long as both are signed with the same key. Coming from 1.x, SpendVice asks for your consent once when you open it.

## What's new in 2.5.0

No new features: 2.4 made faster, smaller and harder to break.

- **A much smaller download:** the APK is 2.2 MB, where 2.4.0 was 5.1 MB.
- **Quicker to start:** only the language you use is read at start.
- **Sync is lighter and safer:** one request to Google Drive when nothing has changed, longer waits when Google is busy, and fixes for rare cases where a fee, a note, a deletion or a goal was lost or doubled between devices. **Update SpendVice on all your devices**, and do it before you add a new one.
- **Easier to find things:** search also finds notes and categories; old trips and money back without a purchase are folded away; the first screen says what SpendVice does.
- Sync is still tried only against a stand-in for Google Drive, not with a real account or a real phone.

## What's new in 2.4.0

- **Sync between phones and a computer (off until you turn it on):** sign in with Google and your purchases, trips, cash, goals, rules and settings are the same everywhere. SpendVice has no server; when you turn sync on, encrypted copies are stored in your own Google Drive and only your passphrase can open them. Nobody can reset the passphrase, so write it down.
- **SpendVice on a computer:** a web edition of the app, at the address it is published on.
- **A new phone or computer:** **I already use SpendVice on another device** on the first screen fetches your purchases.
- **Owner's setup:** signing in works once the Google Cloud project is set up: [store/google-sign-in-setup.md](store/google-sign-in-setup.md).

## What's new in 2.3.0

- **App lock and screen privacy (free):** lock SpendVice with the phone's own screen lock (fingerprint, face, PIN or pattern), at once or after 1, 5 or 15 minutes, and hide it in recent apps and block screenshots. Android does the checking; the app never sees or stores your fingerprint, face, PIN or pattern. The lock does not encrypt your data or backup files.
- **Back works inside the app:** Android's Back button and gesture go back a page or close a sheet, and ask before discarding text you have typed.
- **Large text:** lists and figures hold up at 150 % and 200 % system font size, the selected state is clearer, and form errors are shown at the field.
- **Clearer first start:** the settings button stands out until notification access is given.
- **Faster and safer:** years of purchases open quickly, a purchase added just before the app is closed is no longer at risk, and a restored backup can no longer be overwritten by the data it replaced.
- **Old phones:** SpendVice needs Android System WebView 98 or newer and says so, where it used to show a blank screen.
- **Fewer wrong entries:** bank summaries such as "You've spent £12.50 today" are no longer recorded as purchases.

## What's new in 2.2.0

- **Cash:** withdrawals the app recognises are kept as cash per currency, not counted as spending. Add cash purchases in two taps, count your cash, and see what your trip cash really cost. Foreign cash you spend is valued at what it cost you.
- **Renewal reminders (Pro, off until you turn them on on the Subscriptions page):** a notification 1, 3 or 7 days before a subscription is charged again (yearly ones also 14 days before) and when a price has gone up. Dates are estimates from earlier charges.
- **Spending goals (Pro):** a monthly limit for a category or for everything, suggested from your recent months, with pace, a card on Home and a kept/missed history.
- **Year in review (Pro):** your year at a glance (months, categories, shops, trips, subscriptions, currency fees and money back), with a text summary you can share.
- **Quick add:** an "Add purchase" tile in Quick Settings, and "Add purchase" and "Add cash purchase" when you hold the app icon. Both open a short sheet with the amount first.

## What's new in 2.1.0

- **Teach a new bank:** if a notification isn't recognised, tap the amount and the shop once, and SpendVice reads that app's messages from then on. Mark messages that aren't purchases, and share a format as a small file.
- **Import bank statements (Pro):** load a CSV export from your bank. Columns are detected (and can be corrected), purchases you already have are recognised, money back is taken off, and every import can be undone.
- **Money back:** it is recognised from notifications and statements and taken off the purchase it belongs to, in part or in full; you can also record money back by hand. Totals, budgets and trips show what you really spent.
- **Automatic backup:** choose a folder once and SpendVice saves a daily backup there, optionally protected with a passphrase; restore on a new phone from the first screen. Old backups are only deleted if this installation wrote them.
- **Purchase receipts:** a quiet notification for each recorded purchase, with category buttons.
- **Home screen widget (Pro, 2×1 and 4×2):** today, this month, and what is left today on a trip; amounts can be hidden.
- **Pro purchase through Google Play** is prepared but switched off: everything stays unlocked during early access. Setup: [store/billing-setup.md](store/billing-setup.md).

## What's new in 2.0.0

- **Any home currency,** with money, numbers and dates written the way your language does it.
- **Eight languages:** English, Danish, Swedish, Norwegian, German, Spanish, French and Simplified Chinese.
- **Travel mode, split costs with companions, subscriptions and a weekly summary.**
- **A new Home:** today and this month on one card, the monthly budget, the trip in progress and the latest purchases.
- **Search and category chips** on **Purchases**, next to the filters for month and trip.
- **A consent step** before notification access, and the privacy policy inside the app.
- **Free and Pro** are prepared. Nothing is sold: in early access everything is unlocked.
- Your data from 1.x is kept, with DKK as the home currency. Backups from 1.x can be imported.

All changes are in the [changelog](CHANGELOG.md).

## What's new in 1.1.3

- **Fixed signing key.** From this version every release is signed with the same key, so a new APK installs over the old one and keeps your data. Coming from 1.1.2 or earlier, uninstall once first.

## What's new in 1.1.2

- **Wallet and bank are paired on the amount.** The two apps can be far apart in time about one payment. With exactly the same amount and currency they are now joined within three hours, not ten minutes.
- **The bank's shop name wins.** It comes from the card terminal. The time is the earliest of the notifications.
- A payment from an account called "Lønkonto" is no longer skipped as salary.

## What's new in 1.1.1

- **No more double purchases from one app.** Some banks post two notifications for a payment, a short one and one with the exchange rate. They are now stored as one purchase.
- **The bank's kroner amount.** A text such as `530,75 DKK (790,00 SEK)` is read as a purchase of 790,00 SEK that cost 530,75 kr., so the kroner amount is the charged one and not an estimate.
- The exchange rate line is no longer part of the shop's name.

## What's new in 1.1.0

- **Purchases from the last few days.** SpendVice picks up the payment notifications that are still in the phone's notification list, at the end of setup and with **Indstillinger > Køb fra de seneste dage > Hent fra notifikationer**.
- **Day shortcuts.** **I dag**, **I går** and **I forgårs** when you add a purchase by hand.
- A purchase notification that also shows the balance is now recorded.

## Features

- **Automatic logging.** Shop and amount are read from the notification. When two apps report the same payment, it is stored once: within three hours for exactly the same amount, within ten minutes when one of them is a home-currency amount close to the estimate.
- **Earlier purchases.** Payment notifications that are still in the phone's notification list are fetched with their own time. Dismissed ones are added by hand, with shortcuts for today and the two days before.
- **Your currency.** Purchases in other currencies are converted with the European Central Bank (ECB) rate of their day, plus an optional currency fee. A purchase made before that day's rate is published (about 16:00 Central European time) uses the latest one and is recalculated afterwards. When your bank's notification states the amount it charged in your home currency, that amount is used instead.
- **Home.** Today and this month on one card with the monthly budget, travel mode and the five latest purchases. While a trip runs, its card comes first.
- **Purchases.** Every purchase by day. Search for a shop, tap a category chip, or filter by month and trip. Correct anything, or add purchases by hand.
- **Trips and travel mode.** A trip has dates, a total and/or daily budget and a local currency. While it runs, the home page shows what is left today, a converter, spending per day, and the rate your bank really gave you with its fee compared with the ECB rate. SpendVice suggests a trip when purchases in a foreign currency appear on two different days. Afterwards there is a summary you can share.
- **Split costs with companions.** Add names to a trip, choose who paid and split equally, by shares or by exact amounts. A balance page shows who owes whom with as few transfers as possible, and you can record settlements. Nobody else needs the app, and SpendVice moves no money.
- **Subscriptions.** Recurring charges are found in your purchases, with their cadence, next expected date, monthly and yearly cost, price increases and ones that seem to have stopped. Mark one yourself, or say that something is not a subscription.
- **Insights.** A weekly summary of the last full week compared with the weeks before, and the month split by category with a trend. Your choice of category for a shop is remembered.
- **Cash.** Kept per currency, filled by recognised withdrawals and by hand. ATM fees become purchases in the category Fees. A withdrawal seen in a notification and again in a bank statement (on the day or up to four days later, with or without the fee) is counted once. A foreign cash purchase costs what the notes it used cost, oldest first; cash the app never saw come in is valued at the day's rate without the card fee.
- **Renewal reminders, goals and the year in review.** Planned and worked out on the phone.
- **Quick add.** A Quick Settings tile and app icon shortcuts.
- **App lock and screen privacy.** Lock the app with the phone's own screen lock, immediately or after 1, 5 or 15 minutes, hide it in recent apps and block screenshots. Links from the tile, shortcuts, receipts and reminders wait until the app is unlocked. While it is locked, purchases are still recorded, and the widget, receipts and reminders can still show names and amounts.
- **Back and large text.** Android's Back button and gesture work inside the app, and lists and figures hold up at 150 % and 200 % system font size.
- **Budget warnings.** A notification at 80 % and 100 % of a monthly or trip budget, also when the app is closed.
- **Money back.** It is taken off the purchase it belongs to, or listed on its own until you link it.
- **Teach a message type.** Show SpendVice where the amount and the shop are in a message it did not recognise. Message types you've taught are listed under **Settings**. A shared or restored "Not a purchase" message type is only accepted if it looks for words of its own.
- **Statement import.** A CSV export from your bank, read on the phone, reviewed before saving.
- **Receipts and widget.** A notification per recorded purchase, and your totals on the home screen.
- **Sync.** Under **Settings, Sync**: sign in with Google, choose a sync passphrase (at least 12 characters; five random words can be suggested) on the first device and type it on the others. A lost passphrase cannot be reset. Use the same payment apps, in the same language, on all your phones. Purchases, trips, cash, goals, rules and settings follow; the choice of payment apps, notification access, the notification log, app lock, backup folder, receipts, widget and reminder switch stay with each device. Delete the copies with **Delete synced copies from Google Drive**; turning sync off on one device pauses it and leaves them, and what you change meanwhile is sent when you turn it on again (if the copies were deleted or made anew meanwhile, the device joins them as if for the first time). When you restore a backup on a synced device you choose: only this device, combine, or replace everywhere. Sync is for one person's own devices.
- **Backup and export.** A backup file with everything, including the names used for splitting, saved by hand or daily to a folder you choose, optionally encrypted. CSV with the decimal mark and field separator of your language, dates as `yyyy-mm-dd`.

SpendVice records payments on Android only; the web edition is for seeing, editing and adding purchases.

## On a computer

Open the address the web edition is published on (see [the owner's guide](store/google-sign-in-setup.md)) in a current browser. It is the same app, kept in that browser's storage.

- **Works there:** seeing, editing and adding purchases, trips and splitting, cash, goals, insights and the year in review, CSV export, backup and restore through downloaded files, statement import, and sync with your phones (when signing in has been set up for the address).
- **Phones only:** reading payment notifications and teaching message types, receipts, the home screen widget, the Quick Settings tile, renewal reminders, app lock and the backup folder.

Without sync, what you type on the computer stays in that browser.

**Apple Pay on an iPhone:** a Shortcut can open SpendVice with the shop and the amount filled in: [how to set it up](docs/apple-pay-shortcut.md) ([dansk](docs/da/apple-pay-shortcut.md)).

### Free and Pro

| Free | Pro |
| --- | --- |
| Automatic logging and conversion | Any number of trips |
| One trip that has not ended, with travel mode | Split costs with companions |
| Categories | Subscriptions |
| Monthly budget without warnings | Weekly summary |
| Backup, by hand and automatic | CSV export and budget warnings |
| Money back, message types you've taught and receipts | Statement import |
| Cash | Home screen widget |
| Quick add (tile and shortcuts) | Renewal reminders |
| App lock and screen privacy | Spending goals |
| | Year in review |

Pro cannot be bought yet. During early access everyone has all of it.

## Limits

- Only purchases that produce a notification from a picked app are seen. Card payments without a notification and cash purchases must be added by hand.
- Android gives an app the notifications that are showing, not the ones already dismissed, so older purchases can only be fetched while their notification is still in the list.
- The notification formats of one Danish bank and Google Wallet come from real use. All others, in every language, are assumed and have not been captured from real devices. Banks also change their wording. Notifications that are not recognised appear under **Settings > Latest notifications**.
- Notifications that mention money coming in, requests, declined payments, or salary are ignored on purpose, and so is a text where the balance comes before any amount. Money back is taken off a purchase.
- Cash withdrawal texts, in every language, are assumed formats. The cash figure is only as right as what has been added to it.
- A statement row in your home currency for a withdrawal of foreign notes is matched on an estimate (within 6 %). If the bank adds a fee the notification did not mention, it may be counted twice: untick the row in the import review.
- Statement rows with a shop-like name, such as a machine called "ATM Café", are read as purchases.
- Withdrawals in a statement that are more than 30 days old are left out of your cash unless you tick them.
- An ATM fee in another currency than the cash is only recorded when the text also gives the home amount. If two apps report one withdrawal differently, both may be kept.
- Only the next charge of each subscription is planned as a reminder, so the app has to be opened now and then. Force-stopping the app cancels reminders until it is opened again. Android may deliver them late.
- The tile, a shortcut or a tapped reminder is ignored while the app has a sheet open with unsaved input.
- Money back does not lower the budget warnings or the widget figures until the app is next opened.
- A message type you've taught anchors on the words as taught. If a bank puts a changing word before the amount, later messages fall back to the built-in parser.
- No real bank export has been tried yet. A statement with an unknown layout opens a screen where you choose the columns.
- Backups are written only while the app is open. A folder on the phone does not protect against losing the phone.
- Two notifications from the same app with the same shop and amount within two minutes count as one purchase. Two real purchases that alike must be added by hand.
- A symbol several currencies share is read in the light of your home currency. `kr` is your own krone or króna, otherwise DKK; `$` your own dollar or peso, otherwise USD; `¥` is read as JPY unless the home currency is CNY. Correct the currency on the purchase if it is wrong.
- Amounts for foreign purchases are estimates from ECB rates unless the bank's own amount was matched. The fee shown by travel mode and the weekly summary can only be worked out for purchases where the bank's amount is known.
- The ECB publishes rates for about 30 currencies. For other purchases (for example in AED, VND, EGP and MAD) type the amount in your home currency yourself. The same goes for every foreign purchase when one of these is your home currency.
- Splitting does not change your own totals: a purchase a companion paid still counts in your spending, budgets and insights. The balance page shows your own share separately.
- Subscriptions are recognised from their pattern, so some are found only after two or three charges (three for a shop in the category Other), and a regular habit can look like one.
- Sync: if you delete a purchase while offline and another of your devices then lies unused for more than six months, the purchase can come back when you open that device. Delete it again.
- Sync: if one device still has 2.4.0, a note you write on an updated device about the same payment can be lost, and a device that joins while still on 2.4.0 can count two equal withdrawal fees as one. Update SpendVice on all your devices.
- Sync: if the same payment is changed on three devices before they have synced, and deleted on one of them, a corrected shop name can be lost. Check the purchase and correct it again.
- The tile in Quick Settings is named in the phone's language, not the language chosen in the app.
- Changing the home currency replaces amounts from the bank or typed by hand with estimates, after you confirm. Budgets are converted at the newest rate; without a network connection they keep their numbers and you are asked to check them.

## Privacy and data

SpendVice sends your purchases nowhere unless you turn on sync. Copies leave the phone only if you share them, choose a synced backup folder, or turn on sync to your own Google Drive, where they are encrypted.

SpendVice has no server; when you turn sync on, encrypted copies are stored in your own Google Drive and only your passphrase can open them.

See [Privacy and data](docs/PRIVACY.md).

## Build from source

The app is a plain web app in `www/`, wrapped for Android with Capacitor, with a small native part in `android/app/src/main/java/`. Every push to `main` runs the tests and builds the APK in GitHub Actions. When the version in `package.json` has no release yet, the workflow publishes one with `SpendVice.apk`, `SpendVice.aab` (for Google Play) and `SHA256SUMS.txt`.

To build on your own PC you need Node.js 24, JDK 21 and the Android SDK:

```
npm ci
npm test
npm run test:java
npx cap sync android
cd android
./gradlew assembleRelease bundleRelease
```

The APK is in `android/app/build/outputs/apk/release/`. `npm run test:java` needs only a JDK and a POSIX shell. `python3 tests/smoke/run.py` runs the web app in a browser with a stand-in for the phone and needs Python Playwright.

The signing key is not in the repository. The workflow reads it from two repository secrets: `SPENDVICE_KEYSTORE_BASE64` (the keystore file as base64) and `SPENDVICE_STORE_PASSWORD`. `SPENDVICE_KEY_ALIAS` (default `spendvice`) and `SPENDVICE_KEY_PASSWORD` (default: the store password) are only needed when they differ. A local build reads `SPENDVICE_KEYSTORE` (the path to the keystore) and the same variables. Without them the build is signed with a temporary key, and that APK cannot be installed over another build.

## License

SpendVice is covered by the [Vice Tools License](LICENSE). Copyright (c) 2026 Daniel L. Baldissera.
