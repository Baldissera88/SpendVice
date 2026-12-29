# Selling SpendVice Pro through Google Play

As shipped, nothing is sold. Everything is unlocked, the Pro page shows the price only if Google Play reports one, and there is no buy button. Play is contacted only when the Pro page is opened.

Menu names in the Play Console change now and then. The steps below are written from knowledge of the Console, not checked against the live one.

## Before anything else

1. **Licence.** `LICENSE` says the Software may be used free of charge. Adopt new wording first (see the proposal in `pricing.md`).
2. **Privacy policy and Data safety form.** The app now contains the Google Play Billing Library. It adds the permission `com.android.vending.BILLING`, and Google's library may itself send diagnostic data to Google when it is used. The policy says "The app takes no payments today" and describes what leaves the phone: update it, and answer the Data safety form using Google's current guidance for the library.
3. **GitHub releases.** An APK installed from a file normally cannot buy, and then everything stays unlocked. Decide whether such releases continue.
4. **Payments profile.** Play Console, Setup, Payments profile. Needed for payouts and for creating products.

## 1. Upload a build that contains billing

The Console offers in-app products only after it has received a build with the billing permission.

1. Build an app bundle (`.aab`) signed with the upload key. The current workflow builds an APK; Play needs a bundle for a new app (`bundleRelease`).
2. Play Console, Testing, Internal testing: create a release, upload the bundle, add the testers' Google accounts, and roll out.
3. Testers open the opt-in link and install **from Google Play**.

The package name must be `dk.baldissera.spendvice`. Every later upload needs a higher version number.

## 2. Create the product

1. Monetize with Play, Products, In-app products (also called One-time products), Create.
2. Product ID: `spendvice_pro`. It cannot be changed or reused later.
3. Name and description, for example "SpendVice Pro" and "Unlocks all Pro features".
4. If the Console asks for a purchase option, create one **Buy** option and mark it as the backwards-compatible one. The app buys without choosing an offer, so no rentals, pre-orders or extra offers.
5. Set the price (see `pricing.md`), use the per-country templates, and **activate** it.

It can take some hours before the app receives the product.

## 3. Licence testers

Play Console, Settings, Licence testing: add the testers' Gmail addresses. They get test payment methods and are not charged. Each tester must also be on the internal testing list and use that account in the Play Store on the phone.

## 4. Check on a test device, still with the switch off

- The Pro page shows "Pro will cost …" with the right price and currency.
- There is no buy button, and everything works as before.
- "Restore purchase" says that there is no purchase.
- With mobile data and Wi-Fi off, the page still opens and nothing is locked.

If no price appears: the product is not active, the build was not installed from Play, the account is not a tester, or Play has not caught up yet.

## 5. Decide about early-access users

Anyone who installed while everything was free is an early-access user. This is the owner's decision.

| Choice | Setting | What happens | For | Against |
| --- | --- | --- | --- | --- |
| They keep Pro | `EARLY_USERS = 'keep'` | Installations that ran an unenforced version of 2.1 or later stay unlocked and are told why | Goodwill, no one loses anything | No income from them. It is lost on reinstall, a new phone, or "Delete all data" after the switch |
| They buy it | `EARLY_USERS = 'pay'` | Pro features lock until bought | Simple, one rule for all | People lose something they had. Announce it well ahead |
| Something in between | needs code | For example keep until a date, or give early users promo codes from the Console | Softer | More work. Promo codes must be handed out, and the app has no contact with its users |

Limits of `'keep'`:

- The app remembers early use with a date in its own data (`billing.earlySince`). The date belongs to this phone and is not in backups, so reinstalling and restoring a backup loses it. Someone who can edit the app's storage could add it.
- Someone who goes straight from 2.0 to the enforced version is not recognised. Ship at least one unenforced 2.1 release and give it time to spread.
- A promise that survives a new phone would need Play itself to know (a promo code or a free purchase), or a server.

## 6. Flip the switch

In `www/js/billing.js`:

```js
export const BILLING_ENFORCED = true;
export const EARLY_USERS = 'keep'; // or 'pay'
```

`BILLING_ENFORCED` is the switch. It does nothing while `EARLY_USERS` is `'undecided'`, so that it cannot be flipped without the choice above.

Then:

- Update `tests/billing.test.mjs` (the test "this release sells nothing") and the texts that promise early access.
- Raise the version, build, and release to internal testing first.

## 7. Test with the switch on

With a licence tester, on a phone:

1. A fresh installation shows "free version", the price and "Buy Pro". Subscriptions and export are locked.
2. Buy with the test card that declines: an error, nothing unlocked.
3. Close the payment sheet: "cancelled", nothing unlocked.
4. Buy with the slow test card: "being processed"; it unlocks by itself after a few minutes, at the latest when the app is opened again.
5. Buy with the approving test card: unlocked at once. In Order management the order must be acknowledged; an unacknowledged one is refunded by Google after three days (a few minutes for testers).
6. Delete all data, or reinstall: "Restore purchase" or simply a restart brings Pro back.
7. Refund the order in Order management and revoke the entitlement: Pro is gone after a restart (Play's own cache can delay it).
8. Airplane mode: nothing crashes, and everything is unlocked (see below).

Roll out to production only after all of these.

To switch selling off again, set `BILLING_ENFORCED` back to `false` and release. Everything unlocks; past buyers are not charged again, and refunds are a separate decision in the Console. Deactivating the product in Play also unlocks installations that ask Play afresh.

## How the app decides

- Pro features are locked only when the switch is on **and** Play has, in this session, reported the product and said it was not bought.
- Play unreachable, an app not installed from Play, a library error, or no product: everything is unlocked.
- Nothing about a purchase is read from the app's data or from a backup. The phone keeps only the time Play last confirmed a purchase, for 14 days of showing "Pro is active" while Play cannot be asked. Because everything is unlocked then anyway, this period changes the wording, not what is available.

**The consequence:** someone can use Pro without paying by keeping Play unreachable when the app starts. That is the price of never locking a paying customer out by mistake. Tightening it means remembering on the phone that Pro is sold and was not bought, and locking offline after the 14 days. Decide that with real sales in hand.

## No server-side verification

SpendVice has no server, so purchases are **not verified** outside the phone. The app believes what the Play Billing Library on the phone says. It does not check the purchase signature.

Risks:

- A modified APK can simply remove the lock.
- On a rooted phone, tools can fake the library's answers.
- Refunds are noticed only when the phone next asks Play.

A server would send the purchase token to the Google Play Developer API (`purchases.products.get`), check that it is real, bought and not refunded, acknowledge it, and receive Real-time developer notifications about refunds. It would need a service account, hosting and upkeep, a changed privacy policy (a purchase token leaves the phone) and an answer to what happens when the server is down. A patched app would still bypass it, since the features run on the phone. For a low one-time price that is probably not worth it.

Checking the signature on the phone with the app's public key is a smaller step. It stops the simplest faked answers but not a modified APK.

## A subscription later

The code can also sell `spendvice_pro_yearly`, switched off by `SUBSCRIPTION_ENABLED` in `billing.js`. It is untested against Play. Enabling it shows the subscription **instead of** the one-time price, while either purchase unlocks. It also needs new texts (the page says "once" and "No subscription"), a base plan in the Console, a link to manage or cancel the subscription, and the first offer returned by Play must be the one to sell.

## The library

`com.android.billingclient:billing:8.0.0` in `android/app/build.gradle`. Verify on the first build. Google retires old major versions roughly two years after release, so plan an update to the newest major version during 2027 and check the current deadline in the Play Billing documentation.
