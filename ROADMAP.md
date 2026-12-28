# Roadmap

Plans, not promises. No dates.

## 2.0

- Any home currency; amounts, numbers and dates formatted for the user's language.
- Eight languages: English, Danish, Swedish, Norwegian, German, Spanish, French, Simplified Chinese.
- Payment text recognition for those languages (assumed formats, except one Danish bank and Google Wallet).
- Travel mode, subscriptions, split with travel companions, weekly insight.
- Free and Pro, with everything unlocked in early access.
- Disclosure and consent before notification access, and the privacy policy in the app.
- Android App Bundle build, Google Play material and a product site.

## Before the Play release

- Set the signing secrets and settle the signing plan for Play.
- Publish the product site and privacy policy.
- Native review of all translations.
- Closed test and Play Console declarations (see [store/notification-access-declaration.md](store/notification-access-declaration.md)).

## Next

1. **Play Billing** for Pro (see [store/pricing.md](store/pricing.md)).
2. **Real-device verification of notification formats, per country:** collect anonymised texts from testers and add them to the parser tests.
3. **Bank-export import:** read a CSV file from the bank, on the device, to fill the gaps left by payments without a notification, with duplicate matching.
4. **Home screen widgets:** today, the month budget, the active trip.
5. **Wear OS:** today's total and the trip budget on the watch.

## Not planned

- **A server or account.** It would end the promise that purchases stay on the phone.
- **Bank connections** (open banking), for the same reason and because of the regulation involved.
- **Automatic logging on iOS.** iOS does not let an app read other apps' notifications. An iPhone version could only offer manual entry and file import, which is a different product.
