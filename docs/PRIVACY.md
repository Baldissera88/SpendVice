# Privacy and data

SpendVice has no server and no account.

## What it reads

Android's notification access lets an app see all notifications. SpendVice looks only at the package name of a notification first, and drops it unless you picked that app. Title and text are read for picked apps only, on the phone.

## What it stores

All of it in the app's own storage on your phone:

- Purchases, trips, budgets and settings.
- The last 100 notifications from picked apps, recognised or not, so that you can see why a purchase is missing. **Ryd** under **Seneste notifikationer** empties the list.
- Purchases waiting until you next open the app.

## What leaves the phone

- **Currency rates.** SpendVice asks `api.frankfurter.dev` for the rates of a date. The request holds the date and the base currency DKK, no amounts, shops or identifiers. As with any web request, the service sees your IP address.
- **Export and backup.** Only when you start them. Android's share sheet opens and you choose where the file goes. The files are not encrypted and show what you bought and where.

## Android backup

SpendVice is left out of Android's automatic cloud backup. Use the app's own backup before you change phone.

## Deleting

**Indstillinger > Slet alle data** removes purchases, trips, budgets, the notification log and the choice of apps. Uninstalling the app removes everything. You can take back the notification access in Android's settings at any time.

## License

SpendVice is covered by the [Vice Tools License](../LICENSE).
