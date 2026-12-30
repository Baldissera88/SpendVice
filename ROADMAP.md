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

## 2.1

- Teach a new bank format by tapping the amount and the shop.
- Bank statement import from a CSV file, on the device, with duplicate matching.
- Money back taken off the purchase it belongs to.
- Automatic backup to a chosen folder, optionally encrypted.
- Receipt notifications and a home screen widget.
- Google Play Billing for Pro, built and switched off (see [store/billing-setup.md](store/billing-setup.md)).

## 2.2

- Cash, with withdrawal recognition.
- Renewal reminders, spending goals and a year in review.
- A Quick Settings tile and app icon shortcuts.
- Google Play icon, feature graphic and screenshots.

## Left out of 2.2 on purpose

- **Receipt photos (OCR):** needs Google's ML library.
- **Wear OS:** a separate app.
- **iPhone:** needs an Apple developer account and a Mac build, and could only offer manual entry and file import.
- **A shared household:** needs a server.
- **Automatic bank access:** needs a server and is regulated.
- **A community library of notification formats:** needs hosting and moderation.

## Before the Play release

- Set the signing secrets and settle the signing plan for Play.
- Publish the product site and privacy policy.
- Native review of all translations.
- Closed test and Play Console declarations (see [store/notification-access-declaration.md](store/notification-access-declaration.md)).

## Next

1. **Switch on Pro** once the licence wording and the early-access question are settled (see [store/billing-setup.md](store/billing-setup.md)).
2. **Real-device verification of notification formats, per country:** collect anonymised texts from testers and add them to the parser tests.
3. **Real bank exports:** try statement import on files from several banks and add their layouts.
4. **Wear OS:** today's total and the trip budget on the watch.

## Not planned

- **A server or account.** It would end the promise that SpendVice sends your purchases nowhere.
- **Bank connections** (open banking), for the same reason and because of the regulation involved.
- **Automatic logging on iOS.** iOS does not let an app read other apps' notifications. An iPhone version could only offer manual entry and file import, which is a different product.
