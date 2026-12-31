# Changelog

| Version | Date | Summary |
| --- | --- | --- |
| 2.5.0 | 2026-12-31 | Smaller download, quicker start, lighter and safer sync, easier to find things |
| 2.4.0 | 2026-12-31 | Sync through your own Google Drive, SpendVice on a computer |
| 2.3.0 | 2026-12-30 | App lock and screen privacy, Back inside the app, large text, faster with years of data, safer restore |
| 2.2.0 | 2026-12-29 | Cash, renewal reminders, goals, year in review, quick add |
| 2.1.0 | 2026-12-29 | Teach a bank, statement import, refunds, automatic backup, receipts and widget |
| 2.0.0 | 2026-12-29 | Any home currency, eight languages, travel mode, split, subscriptions, weekly insight |
| 1.1.3 | 2026-12-28 | Fixed signing key |
| 1.1.2 | 2026-12-28 | Wallet and bank paired on the amount |
| 1.1.1 | 2026-12-28 | One purchase when a bank notifies twice |
| 1.1.0 | 2026-12-28 | Purchases from the last few days |
| 1.0.0 | 2026-12-28 | First release |

## 2.5.0

No new features. If you use sync, update SpendVice on all your devices, and do it before you add a new one.

### Changed

- A much smaller download: the APK is 2.2 MB, where 2.4.0 was 5.1 MB. Code of the built-in libraries that the app never uses is no longer included.
- SpendVice starts faster: it only reads the language you use. With 15,000 made-up purchases, in a desktop browser slowed down four times and not on a phone: ready in 673 ms (was 1074). Details: [store/perf-report.md](store/perf-report.md).
- Sync uses much less of your network and battery when nothing has changed: one request to Google Drive (was 3, and 11 every ten minutes).
- Sync waits longer between tries when Google is busy, and tries again by itself after a lost connection. One unreadable copy no longer stops the others from syncing.
- Lighter on the battery while other apps send notifications: a notification from an app you have not picked is dropped at once.
- The first screen now says what SpendVice does.
- Search finds notes and categories too.
- Old trips and money back without a purchase are folded away, so the lists are shorter.
- You are told when a category is remembered for a shop, and how many earlier purchases changed with it.
- Set a monthly budget straight from Home; fetch or add purchases while Home is still empty.
- The trip summary says who owes whom, and the spreadsheet export of a split trip has two new columns at the end: who paid and your share.
- The Pro page lists everything that is free.
- The offer of renewal reminders is shown once a subscription has been found.

### Fixed

- Sync: a withdrawal fee could disappear from the totals when a third device joined.
- Sync: a note written on one device could be lost when both devices had the same payment.
- Sync: a deleted purchase could come back after a device had not synced for half a year.
- Sync: two devices could end with two goals for the same thing.
- Sync: a device with a wrong clock could stop passing on its purchases.
- Sync: a cancelled sign-in no longer signs you out.
- The Save button no longer covers fields in the purchase sheet, a cash purchase without a shop is no longer called "Unknown shop", and tab names fit with large text.
- A backup worker was left behind each time Android recreated the screen.

### Known limits of sync

- If you delete a purchase while offline and another of your devices then lies unused for more than six months, the purchase can come back when you open that device. Delete it again.
- If one device still has 2.4.0, a note you write on an updated device about the same payment can be lost, and a device that joins while still on 2.4.0 can count two equal withdrawal fees as one.
- If the same payment is changed on three devices before they have synced, and deleted on one of them, a corrected shop name can be lost.

### Tested

- About 44,000 made-up histories with two to four devices, among them devices still on 2.4.0, were run against the sync code to find the faults above; they run in short form with every build.
- Run on Android emulators before release, with sync switched off: Android 13, 14, 16 and 17 (as for 2.4.0, and new: changing the app's language, payments that arrive while the app is closed, un-picking an app, and an upgrade from 2.4.0 with payments waiting), the release build itself on Android 14 and 16 (first run and one payment read), and the page for an old WebView on Android 12. Signing in with Google and sync between devices have still been tried only against a stand-in for Google Drive: not with a real Google account, a real phone or two real devices. The new texts in Swedish, Norwegian, German, Spanish, French and Chinese have not been read by native speakers. Details: [docs/TESTING.md](docs/TESTING.md).

## 2.4.0

### Added

- Sync between phones and a computer under **Settings, Sync**, off until you turn it on. You sign in with Google; SpendVice asks only for access to its own hidden app folder in your Google Drive. SpendVice has no server; when you turn sync on, encrypted copies are stored in your own Google Drive and only your passphrase can open them. The passphrase is at least 12 characters, is not stored and cannot be reset; five random words can be suggested.
- A list of synced devices that can be renamed, **Sync now**, **Turn off on this device** (a pause: later changes are sent when it is turned on again; if the copies were deleted or made anew meanwhile, the device joins them as if for the first time) and **Delete synced copies from Google Drive**, also with a forgotten passphrase.
- **I already use SpendVice on another device** on the first screen of a new install.
- A link of the form `#add?amount=…&shop=…` opens SpendVice on a computer or in a browser with a new purchase filled in, to be saved by you; with a [guide for Apple Pay on an iPhone](docs/apple-pay-shortcut.md).
- Restoring a backup on a synced device asks what it means for the others: only this device, combine, or replace everywhere. Copies made on another device or account are only combined with this device's purchases, cash, trips, goals, splits and rules after a question.
- A web edition for computers, where purchases can be seen, edited and added. Reading payment notifications happens on phones. It is built with `npm run build:web` and is not published yet: the address it will live on is chosen first (see the guide below).
- A guide for setting up the Google sign-in: [store/google-sign-in-setup.md](store/google-sign-in-setup.md).

### Changed

- The privacy policy covers sync and the web edition, and the short promises in the app name sync as the one way copies leave by themselves.
- **Delete all data** also turns sync off on the device and signs out of Google. The copies in Google Drive are deleted only from the Sync page.

- Purchases made from a notification keep a fingerprint of the message, not the message itself, so that the same payment seen by two phones can be recognised. Backups hold it too.
- The app includes Google's sign-in library (Google Play services). It is used only when you sign in for sync.
- Password managers are asked not to offer to save what is typed in the app (the sync and backup passphrases).
- Run on Android emulators before release, with sync switched off: Android 13, 14, 16 and 17 (first run, reading notifications from another app, Back, backup and restore, widgets, the tile, reminders, the Sync page in its off state and an upgrade from 2.0.0), the app lock on Android 14 and 16, and the page for an old WebView on Android 12. Signing in with Google and sync between devices have been tried only against a stand-in for Google Drive, in a browser: not with a real Google account, a real phone or two real devices. Details: [docs/TESTING.md](docs/TESTING.md).

## 2.3.0

### Added

- App lock and screen privacy under **Settings**, free for everyone: lock with the phone's own screen lock (fingerprint, face, PIN or pattern), immediately or after 1, 5 or 15 minutes, and an option to hide the app in recent apps and block screenshots. Links from the tile, shortcuts, receipts and reminders wait until the app is unlocked.
- A new permission, `USE_BIOMETRIC` (a normal permission, so there is no prompt). Android checks the fingerprint and the like; the app never sees or stores it and keeps only the chosen lock and screen privacy settings on the phone, not in backups. The lock does not encrypt data or backup files.

### Changed

- Android's Back button and gesture go back inside the app and close sheets, asking before discarding typed text, instead of leaving the app.
- Lists and figures hold up at 150 % and 200 % system font size, the selected state is clearer, and form errors are shown at the field.
- On first run the settings button is the primary one until notification access is given.
- The wording is unified in all eight languages: backup, money back, currency fee, Split costs, summary, monthly budget, ECB rate, estimate, message type you've taught and cash.
- The privacy policy covers the app lock.
- SpendVice needs Android System WebView 98 or newer. On an older one it shows a page that asks you to update it, where 2.2.0 showed a blank or broken screen.
- On Android 12 and later the app's data is left out of cloud backup and of phone-to-phone transfer, so copies leave the phone only if you share them or choose a synced backup folder.
- While a screen says that notification access is missing, the status is checked every two seconds, so the page follows when you come back from Android's settings.
- Statement import: a row that only says "Withdrawal" gets a **This was cash** button.
- Error lines in the system log name the kind of error only, never its text.
- Faster with years of data. With 15,000 made-up purchases over five years, measured in a desktop browser and not on a phone: the Trips page opens in 46 ms (was 664), adding a purchase takes 110 ms (was 557), and reading 50 new notifications takes 134 ms (was 442). The purchases list draws 40 rows at a time. Details: [store/perf-report.md](store/perf-report.md).
- Run on Android emulators before release: Android 13, 14, 16 and 17 (first run, reading notifications from another app, Back, backup and restore, widgets, the tile, reminders and an upgrade from 2.0.0), the app lock on Android 14 and 16, and the page for an old WebView on Android 12. Not run on real phones. Details: [docs/TESTING.md](docs/TESTING.md).

### Fixed

- Splitting by amounts no longer shows a wrong home-currency figure while you type.
- Bank summaries such as "You've spent £12.50 today" or "Du har brugt 450,00 kr. i dag" are no longer recorded as purchases.
- A trailing "today" or German verb no longer ends up in the shop name, for purchases and for money back.
- A purchase added just before the app was closed or reloaded could be lost. Writes are now completed explicitly.
- A restored backup could be overwritten by the data it replaced when exchange rates arrived at the same moment. A purchase that arrives during a restore is kept.
- A purchase that arrived while a restore or **Delete all data** was asking for confirmation could be lost. The phone now holds it until the question is answered.
- A withdrawal already in your cash could be counted again as a purchase when its statement was imported again.
- The currency fee on the Insights page could be missing until the next page change when exchange rates arrived late.

## 2.2.0

### Added

- A cash wallet per currency. Cash withdrawals are recognised in notifications in eight languages (assumed formats) and in imported statements; stated ATM fees become purchases. Add cash purchases in two taps, add money by hand, "Count my cash", and a view of what a trip's cash cost.
- The category Fees.
- Renewal reminders and price-rise notices for subscriptions, with a switch per subscription (Pro). They are off, for new and upgraded installs, until you turn them on on the Subscriptions page, which says first what the lock screen will show.
- Monthly spending goals with suggestions, pace and history (Pro).
- A year in review with a shareable summary, highlighted on Insights from 15 December through January (Pro).
- A Quick Settings tile and app icon shortcuts that open a faster new-purchase sheet.
- A "Paid with" choice on a purchase.

### Changed

- A text such as "Hævet 200,00 kr. i Automaten" is now cash in the wallet, no longer a purchase. Purchases already recorded stay as they are.
- A foreign purchase paid in cash is valued at what the notes used for it cost (oldest first), not at the card rate with a fee, and is worked out again when the bank's amount for a withdrawal becomes known.
- A withdrawal known from a notification is recognised in a statement up to four days later, with or without the fee, also when foreign notes appear there in your home currency.
- In the import review each cash withdrawal can be unticked, or imported as a purchase; rows older than 30 days are ignored unless ticked.
- A cash entry can be turned into a purchase. Counting your cash asks again before booking more than was put in during the last 30 days.
- A bank's separate fee notification after a withdrawal that stated the fee is counted once.
- A link from the tile, a shortcut or a notification no longer closes a sheet with unsaved input.
- The app's own entries (untracked cash, ATM fees) are not listed as shops.
- A card or bank refund is never linked to a cash purchase by itself; you can still link one.
- The teach page says when a notification is read as a cash withdrawal.
- A new permission, run at startup, sets the next reminder again after a restart.
- The privacy policy covers cash, reminders, the tile and the year summary.

### Fixed

- On narrow screens a large amount in a list of purchases no longer runs off the line.
- Statement rows of shops with cash-machine words in their names, cash back at the till and failed or returned withdrawals are no longer taken for withdrawals.
- A restored backup with impossible dates can no longer freeze a page; such dates are dropped or moved into the years 2000 to 2100.
- The months in the year in review add up to the year's total.

## 2.1.0

### Added

- Teach a new bank format by tapping the amount and the shop in a notification; earlier matching notifications are added. Messages can be marked as "Not a purchase". Taught formats can be reordered, edited, deleted, shared and added under **Settings**.
- Bank statement import (CSV) with column detection and a column screen for unknown layouts, duplicate matching, a review before saving and undo per import.
- Refunds, returns and reversals are recognised and deducted from the original purchase. A refund can also be recorded by hand, and one without a purchase can be linked later.
- Automatic backup to a folder you choose, at most once a day, with the newest 7 files kept. Only files this installation wrote are ever deleted, and a folder that holds other backups is asked about first. Restoring a protected backup keeps later backups protected. Optional passphrase encryption. Restore with a preview, also during first setup. A warning on Home if the backup has failed for 3 days. Imported backup files are checked more strictly.
- A receipt notification for each recorded purchase: tap to open it, or set the category from the notification.
- A home screen widget, with an option to hide the amounts.
- Google Play Billing support for a one-time Pro purchase (off in this release). The Pro page can show the price and restore a purchase once the product exists in Play.

### Changed

- Export and import of backups moved to **Settings → Automatic backup**.
- Totals, budgets, trips, splits, subscriptions, the weekly insight and the CSV file count purchases less their refunds.
- A shared "Not a purchase" format, and one restored from a backup, must look for words of its own. The dialog says what it will ignore, and shows the currency a format forces.
- The restore preview names the apps with taught formats and warns about an unencrypted file when this phone protects its backups.
- Teaching a format adds nothing that was already typed in or imported, and warns when a "Not a purchase" format would have skipped recorded purchases.
- The in-app text about what leaves the phone also mentions the backup folder and Google Play.
- The app's content security policy allows only its own scripts and styles.
- The privacy policy covers receipts, the widget, the backup folder, taught formats, statement import and Google Play Billing.

### Fixed

- More refund wordings are no longer at risk of being recorded as purchases.
- Large statements with many refunds import quickly, and a damaged backup can no longer break the import page.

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
