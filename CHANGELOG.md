# Changelog

| Version | Date | Summary |
| --- | --- | --- |
| 2.0.0 | 2026-12-29 | Any home currency, eight languages, travel mode, split, subscriptions, weekly insight |
| 1.1.3 | 2026-12-28 | Fixed signing key |
| 1.1.2 | 2026-12-28 | Wallet and bank paired on the amount |
| 1.1.1 | 2026-12-28 | One purchase when a bank notifies twice |
| 1.1.0 | 2026-12-28 | Purchases from the last few days |
| 1.0.0 | 2026-12-28 | First release |

## 2.0.0

### Added

- Any home currency. It is suggested from the phone's region and can be changed later.
- Eight languages: English, Danish, Swedish, Norwegian, German, Spanish, French and Simplified Chinese. The language follows the phone or is picked in **Settings**.
- Travel mode: what is left today, a converter, spending per day, the rate the bank really gave with its fee, a suggestion to start a trip and a summary to share. Trips can have a daily budget and a local currency.
- Split a trip's costs with companions, see who owes whom and record settlements.
- Subscriptions: found in the purchases or marked by hand, with monthly and yearly cost and price increases.
- A weekly insight and a monthly trend.
- A new Home with today, this month, the month budget, the trip in progress and the latest purchases.
- Search and category chips on the purchase list.
- A disclosure with consent before notification access, which can be withdrawn, and the privacy policy inside the app and as web pages.
- Payment texts in more languages and from more countries are recognised. These formats are assumed, not captured from real devices.
- Free and Pro tiers are prepared. Nothing is sold, and everything is unlocked in early access.
- The release also has an Android App Bundle for Google Play.

### Changed

- A refreshed design. The Categories tab is now Insights.
- Money, numbers, dates and the CSV file follow the language. Dates in the CSV file are `yyyy-mm-dd`.
- A bare `kr`, `$` or `¥` in a notification is read in the light of the home currency.
- Category rules know shops and words from more countries.
- Data from 1.x is moved to the new format with every purchase kept and DKK as the home currency. Those who set the app up before are asked for consent once. Backups from 1.x can be imported.
- Importing a backup leaves Pro and consent as they are on the phone.

### Fixed

- A purchase made before the day's reference rate was published is no longer left on the previous day's rate, neither in the estimate nor in the comparison with what the bank charged. Rates stored by 1.x are fetched again.
- **Delete all data** also clears the list against double counting and exported files still in the app's cache.
- Amounts can be typed with a decimal comma or a decimal point.
- Choosing a home currency without reference rates asks first, because amounts in other currencies cannot be converted. Which currencies have rates follows the rate service's latest answer.
- Two visits to a shop in the category Other are no longer taken for a subscription; three are needed.
- **Not now** on the consent question after an update stops the reading but remembers the chosen apps, and agreeing later takes them up again.
- Money coming in, such as "Peter har betalt dig 200 kr.", and payment codes are no longer recorded as purchases.
- A purchase is no longer lost when the app is closed while saving: the listener keeps it until the app has confirmed it.
- Fetching earlier purchases no longer doubles one after the notification log was cleared.
- Budget warnings keep working over a month change and for a trip that starts while the app is closed.
- Two payments of the same amount from two apps are only joined more than ten minutes apart when one of them is a wallet app.
- A release is only published when it is signed with the fixed key.

## 1.1.3

- Releases are signed with a fixed key from now on, so later versions install over this one and keep the data. Uninstall 1.1.2 or earlier once before installing.
- The build needs two signing secrets instead of four.

## 1.1.2

- Notifications from two apps with exactly the same amount and currency are joined within three hours. An estimate against a kroner amount is still joined within ten minutes.
- The joined purchase takes the bank's shop name and the earliest time.
- A notification that names the account "Lønkonto" is no longer skipped as salary.
- Fetching old notifications no longer counts a payment twice in the budget.

## 1.1.1

- Two notifications from the same app about one payment (same shop and amount within two minutes) are stored as one purchase.
- A text with both amounts, such as `530,75 DKK (790,00 SEK)`, is read as the foreign purchase with the charged kroner amount.
- Exchange rate and markup lines are kept out of the shop's name.

## 1.1.0

- Fetches purchases from the payment notifications that are still in the phone's notification list, at the end of setup and from **Indstillinger > Køb fra de seneste dage**. They keep the time the notification was posted.
- **I dag**, **I går** and **I forgårs** shortcuts when adding a purchase by hand.
- A purchase notification that also shows the balance after the amount is now recorded.

## 1.0.0

First release.

- Records purchases from the payment notifications of the apps you pick.
- Shows every amount in Danish kroner, from the bank's own notification or the European Central Bank's rates.
- Joins the notifications that different apps send about the same payment.
- Overview, purchase list with editing and manual entry, trips, and categories.
- Month and trip budgets with warnings at 80 % and 100 %.
- CSV export and backup.
