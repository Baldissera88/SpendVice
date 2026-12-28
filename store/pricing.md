# Pricing

## Free and Pro

| Free | Pro |
| --- | --- |
| Automatic logging from notifications | Unlimited trips (`trips_unlimited`) |
| Home-currency conversion | Split with companions (`split`) |
| One active trip | Subscriptions (`subscriptions`) |
| Categories | Weekly insight (`insights`) |
| Month budget without alerts | Export (`export`) |
| | Budget alerts (`budget_alerts`) |

In 2.0 everything is unlocked (`settings.pro = true`, `proSource = 'early'`) and nothing is sold.

Recommendation: keep the full backup file free, even though CSV export is Pro. Users should never have to pay to keep their own data.

## Three price options

All amounts are **assumptions to test**, not market research. No competitor prices were collected. Prices include VAT; the developer receives less after VAT and Google's service fee (check the current rate).

| | A. One-time unlock | B. Yearly subscription | C. Yearly or lifetime |
| --- | --- | --- | --- |
| Assumed price (DKK) | 59 once | 49 a year | 49 a year, or 129 once |
| Assumed price (EUR) | 7.99 once | 6.49 a year | 6.49 a year, or 16.99 once |
| For users | Simplest, fits "no account, no server" | Low first step, but a recurring cost in an app that hunts subscriptions | Free choice |
| Income | Once per user; updates for old buyers are unpaid | Recurring, depends on renewals | Both |
| Work | One product, restore on start | Also renewal, grace period, cancellation and expiry states | Most: all of B plus the one-time product |
| Risk | Low revenue over time | Resistance and churn | Confusing paywall |

**Suggested start: A.** There are no running server costs to cover, it is the smallest thing to build, and it is easy to explain. Move to C later if there is a reason. Use Play's per-country price templates instead of converting by hand.

A trial is not needed: the free tier already does the core job.

## Before selling anything

1. **The licence.** `LICENSE` section 1 says the Software may be used "free of charge". Selling Pro needs a new wording (for example: the free features are free of charge, Pro needs a purchase through Google Play).
2. **The GitHub releases.** A public APK with everything unlocked competes with a paid Play version. Decide whether releases stop, stay as the free tier, or stay unlocked.
3. **Early-access users.** Decide whether they keep Pro for good. Promise nothing until decided.

## Adding Play Billing

- A small native Capacitor plugin around the Google Play Billing Library (use the version Play requires at that time): query products, start purchase, acknowledge, query owned purchases at start and on resume. Unacknowledged purchases are understood to be refunded after three days (verify).
- Create the products in the Play Console; set up a payments profile for payouts.
- Set `settings.pro` from the owned purchases with `proSource = 'play'`, and cache it for offline use.
- A migration that handles `proSource: 'early'` according to decision 3.
- Keep it so that importing a backup never changes `pro` or `proSource` (true today), or a shared backup unlocks Pro.
- Handle pending, refunded and (for subscriptions) expired and paused purchases.
- Without a server, verification happens on the device and can be bypassed. For this price level that is an acceptable trade-off; a server would end the "no server" promise.
- A "Restore purchase" button, and price text taken from Play, never hard-coded.
- Update the privacy policy, re-check the Data safety form, and test with licence testers on a testing track.

## PROPOSAL: licence wording for paid Pro features

**Not adopted.** `LICENSE` is unchanged; the owner decides. Proposed: keep section 1 as it is and add this paragraph to the end of it.

> Some features of SpendVice may be offered as paid Pro features through an app store. Using those features then requires a purchase there, on the store's terms. Everything else remains free of charge, and the rest of this license applies to free and paid features alike.

The first sentence of section 1 says the Software may be used "free of charge", so the added paragraph should be read as the stated exception. To make that explicit, the sentence can begin "Except as said below about paid features, you may ...".

To consider before adopting it:

- The licence text is shared in style with the other Vice tools; the paragraph names SpendVice so that it applies to this product only.
- Releases already published keep the terms they were released with.
- Whether early-access users keep Pro (decision 3 above) is a promise to make in the app or the store listing, not necessarily in the licence.
- Have the wording checked by someone qualified in Danish law before selling.
