# Changelog

| Version | Date | Summary |
| --- | --- | --- |
| 1.1.3 | 2026-12-28 | Fixed signing key |
| 1.1.2 | 2026-12-28 | Wallet and bank paired on the amount |
| 1.1.1 | 2026-12-28 | One purchase when a bank notifies twice |
| 1.1.0 | 2026-12-28 | Purchases from the last few days |
| 1.0.0 | 2026-12-28 | First release |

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
