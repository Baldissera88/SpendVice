<h1 align="center">SpendVice</h1>

<p align="center">
  An Android app that records what you pay with your phone and shows it in Danish kroner. It reads the payment notifications of the apps you pick. No server, no account.
</p>

**[Download the latest release](../../releases/latest)**: `SpendVice.apk`. It needs Android 8.0 or later.

<p>
  <img alt="Version 1.1.3" src="https://img.shields.io/badge/version-1.1.3-1c7a6b">
  <a href="../../actions/workflows/build.yml"><img alt="Build" src="../../actions/workflows/build.yml/badge.svg"></a>
  <img alt="Android 8.0 or later" src="https://img.shields.io/badge/Android-8.0%2B-3ddc84">
  <a href="LICENSE"><img alt="Vice Tools License" src="https://img.shields.io/badge/license-Vice%20Tools%20License-6b4fbb"></a>
</p>

## Set up on the phone

1. Open **Releases** on the phone, download `SpendVice.apk` and open it. Android asks you to allow installs from the browser or file app the first time.
2. Start SpendVice and follow the three steps.
3. **Notification access.** Press **Åbn indstillinger** and turn SpendVice on in Android's list.
4. **If the switch is greyed out** (Android 13 and later do this to apps installed from a file): try the switch once, go back, press **Åbn appinfo**, open the ⋮ menu, choose **Tillad begrænsede indstillinger**, and then grant the access. The wording differs a little between phones.
5. **Pick the apps** you pay with, for example Google Wallet, MobilePay and your bank's app, and allow SpendVice to send notifications if you want budget warnings.
6. In each of those apps, check that payment notifications are turned on.

If purchases stop appearing, open the phone's battery settings for SpendVice and allow it to run in the background. Some manufacturers stop background services aggressively.

A new APK installs over the old one and keeps your data, as long as both are signed with the same key.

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

The app is in Danish. The page names below are the names in the app.

- **Earlier purchases.** Payment notifications that are still in the phone's notification list are fetched with their own time. Dismissed ones are added by hand, with shortcuts for today and the two days before.
- **Automatic logging.** Shop and amount are read from the notification. When two apps report the same payment, it is stored once: within three hours for exactly the same amount, within ten minutes when one of them is a kroner amount close to the estimate.
- **Kroner.** Purchases in other currencies are converted with the European Central Bank's rate of that day, plus an optional currency fee. When your bank's own kroner notification matches, that amount is used instead.
- **Oversigt.** Today, this month, the month budget, the current trip and the latest purchases.
- **Køb.** Every purchase by day, filtered by month, trip or category. Correct anything, or add cash purchases by hand.
- **Rejser.** Trips with dates and a budget, with totals per day and per category.
- **Kategorier.** The month split by category. Your choice for a shop is remembered.
- **Budget warnings.** A notification at 80 % and 100 % of a month or trip budget, also when the app is closed.
- **Export.** CSV for Danish Excel (`;` and decimal comma), and a backup file with everything.

## Limits

- Android gives an app the notifications that are showing, not the ones already dismissed, so older purchases can only be fetched while their notification is still in the list.
- Only purchases that produce a notification from a picked app are seen. Card payments without a notification and cash must be added by hand.
- Banks and apps word their notifications differently, and they change the wording. Ones that are not recognised appear under **Indstillinger > Seneste notifikationer**.
- Notifications that mention money coming in, refunds, requests, declined payments, or salary are ignored on purpose, and so is a text where the balance comes before any amount.
- Two notifications from the same app with the same shop and amount within two minutes count as one purchase. Two real purchases that alike must be added by hand.
- A plain `kr` is read as Danish kroner. A Swedish or Norwegian amount written as `kr` without `SEK` or `NOK` is therefore read as DKK. Correct the currency on the purchase.
- Kroner amounts for foreign purchases are estimates from ECB reference rates unless the bank's own kroner notification was matched.
- The rates cover about 30 currencies. For others (for example AED, VND, EGP and MAD) type the kroner amount yourself.

## Privacy and data

See [Privacy and data](docs/PRIVACY.md).

## Build from source

The app is a plain web app in `www/`, wrapped for Android with Capacitor, with a small native part in `android/app/src/main/java/`. Every push to `main` runs the tests and builds the APK in GitHub Actions. When the version in `package.json` has no release yet, the workflow publishes one with `SpendVice.apk` and `SHA256SUMS.txt`.

To build on your own PC you need Node.js 24, JDK 21 and the Android SDK:

```
npm ci
npm test
npm run test:java
npx cap sync android
cd android
./gradlew assembleRelease
```

The APK is in `android/app/build/outputs/apk/release/`. `npm run test:java` needs only a JDK and a POSIX shell. `python3 tests/smoke.py` runs the web app in a browser with a stand-in for the phone and needs Python Playwright.

The signing key is not in the repository. The workflow reads it from two repository secrets: `SPENDVICE_KEYSTORE_BASE64` (the keystore file as base64) and `SPENDVICE_STORE_PASSWORD`. `SPENDVICE_KEY_ALIAS` (default `spendvice`) and `SPENDVICE_KEY_PASSWORD` (default: the store password) are only needed when they differ. A local build reads `SPENDVICE_KEYSTORE` (the path to the keystore) and the same variables. Without them the build is signed with a temporary key, and that APK cannot be installed over another build.

## License

SpendVice is covered by the [Vice Tools License](LICENSE). Copyright (c) 2026 Daniel L. Baldissera.
