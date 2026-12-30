# Privacy policy

*Last updated: 29 December 2026. Applies to SpendVice 2.3 for Android.*

SpendVice is made by Daniel L. Baldissera, who is the developer responsible for this policy. SpendVice has no server and no account. The developer does not receive your purchases, notifications or any other data from the app.

## What the app reads

With notification access, Android hands SpendVice the notifications on your phone. SpendVice first checks which app a notification comes from and drops it unless you picked that app.

For the apps you picked, it reads the title, the text and the time, on the phone, to find the shop, amount and currency. It does this also while the app is closed. When it fetches earlier purchases, at the end of setup or when you ask, it reads the notifications from those apps that are still showing.

To let you pick apps, it reads the names of the apps that have an icon in your app list.

## What is stored on your phone

Purchases, categories, notes, trips, budgets, subscription marks, cash, goals, settings, and when you agreed to notification reading.

The names you add for splitting costs, who paid, how it was split and settlements. They are included in the backup file.

The last 100 notifications from the picked apps, with title and text, whether or not they were recognised as a purchase. A picked app can also send other messages, such as security codes, so pick only apps you pay with. You can clear this list in Settings.

Purchases waiting until the app has saved them (one handed to the app but never confirmed is removed after 30 days), a short list (up to 80 recent payments: app, amount, currency, shop, time) used to avoid counting a payment twice, and fingerprints of up to 500 recorded notifications (app, time and a hash of the text) so that none is recorded twice.

The apps you picked, budget sums used for warnings, and saved exchange rates.

This is kept in the app’s own storage until you delete it or uninstall the app. SpendVice does not add encryption of its own; the data is protected by Android’s app separation and your phone’s lock.

Message types you’ve taught the app. Each keeps the one notification title and text it was made from, so that you can edit it, and that example is included in backup files. A shared message type file holds only the pattern (the literal words around the amount and shop, which you are asked to check for names), not the example.

Bank statements you import are read on your phone; the file is not stored or sent anywhere. The purchases, the file name and your column choices are kept in the app (and in backups).

If receipts are on, SpendVice shows a notification with the amount and shop of each recorded purchase, which may be readable on your lock screen. If you add the home screen widget, anyone who can see that screen can see your totals for today and this month and, during a trip, its name and what is left for today; you can hide the amounts. This stays on your phone.

Cash withdrawals are recognised on the phone, and your cash is stored with your other data and included in your backups; nothing extra is sent anywhere.

Renewal reminders are off until you turn them on. They are planned and shown by the phone itself; nothing is sent anywhere. A reminder shows the subscription’s name and price, which can be read on the lock screen unless your phone is set to hide sensitive notification content there. The app may start briefly when the phone does, to set the next reminder again.

The tile and shortcuts show no purchase data, and a locked phone must be unlocked first.

You can lock SpendVice with your phone’s own screen lock. Your fingerprint, face, PIN or pattern is checked by Android; SpendVice never sees or stores it and only keeps your choice of lock and screen privacy settings on the phone. For this the app uses the permission to ask for biometric confirmation (USE_BIOMETRIC). The lock does not encrypt your data or your backup files.

## What leaves your phone

**Exchange rates.** To convert foreign purchases, the app asks `api.frankfurter.dev` for the rates of a date. The request contains the date (or “latest”) and your home currency code. It contains no amounts, shop names, names or identifiers of yours. As with any web request, the service receives your IP address and ordinary technical request data. It is run by others, not by the developer.

**Sharing you start.** A CSV export, backup, trip summary, balance text or message type you’ve taught is handed to Android’s share sheet, and you choose where it goes. These can show what you bought, where, and the names you added. CSV files are not encrypted; backup files are encrypted only if you set a passphrase. A copy of the latest exported file can stay in the app’s temporary storage until the next export, until you delete all data, until Android clears it or until you uninstall the app.

There is no advertising in the app, SpendVice has no analytics or crash-reporting service of its own, and data is not sold. Google’s billing library is described under Payments.

Automatic backup is off until you choose a folder. SpendVice then writes backup files there, which hold your purchases, shop names, notes, trips and the names of companions. They are encrypted only if you set a passphrase. The passphrase is not stored; a key made from it is kept on the phone. If the folder is synced by another app, that app can copy the files off the phone. The files remain after you delete all data or uninstall the app.

The year summary leaves the phone only when you share it; shop names are included only if you tick the box, and trip names never.

## Your consent

Before SpendVice leads you to Android’s notification access, it explains what is read and asks you to agree. You can choose “Not now” and add purchases yourself.

You can withdraw your consent at any time under Settings, Notification access. SpendVice then forgets the chosen apps and reads no more notifications. You can also turn off notification access in Android’s settings.

If you set up SpendVice before it asked for consent (version 1.x), it goes on reading notifications from the apps you picked then until you answer the question. If you choose “Not now”, the reading stops, and your choice of apps is remembered so that it can be restored if you agree later.

## Android backup

SpendVice is excluded from Android’s automatic cloud backup. Use the app’s own backup before changing phone.

## Deleting your data

Settings, Delete all data removes everything the app holds: purchases and money back, trips, budgets, names and splits, your cash, goals, planned reminders, settings and your consent, the notification log, waiting purchases, the list against double counting, the fingerprints of recorded notifications, budget sums, saved exchange rates, the choice of apps, message types you’ve taught, the import history and column choices, the chosen backup folder and the key for protected backups, the figures held for receipts and the widget, what is remembered about Google Play, and exported files still in the app’s temporary storage.

Android’s notification access stays switched on until you turn it off in Android’s settings. Files you have already exported or shared, and backup files in a folder you chose, are yours to delete.

## Payments

Nothing is sold in this version. The app includes Google Play’s billing library, which adds the permission com.android.vending.BILLING. When you open the Pro page, the app connects to Google Play’s billing service on your phone to ask whether a Pro product and price exist, and Google’s library may send its own diagnostics to Google. If purchases are enabled later, Google Play handles them.

## Changes and contact

If the app’s handling of data changes, this policy is updated with a new date.

Questions: dbal.itx@gmail.com

## License

SpendVice is covered by the [Vice Tools License](../LICENSE).
