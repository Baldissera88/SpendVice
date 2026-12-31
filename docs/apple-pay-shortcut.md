# SpendVice on an iPhone: record Apple Pay payments with a shortcut

SpendVice has no iPhone app. It runs in Safari as a web page, and the Shortcuts app on the iPhone can
open it with the shop and the amount already filled in when you pay with Apple Pay. This needs
iOS 17 or later.

Menu names differ between iOS versions and languages. The steps below say what to look for.

> **Important on an iPhone:** the shortcut opens **Safari**, and to our knowledge a web app on the
> Home Screen has its own storage, separate from Safari's (this has not been tested on an iPhone).
> So use SpendVice in Safari itself with this shortcut, or turn sync on in both places.

A link only fills in the purchase: nothing is saved until you press **Save**.

## What to expect

- SpendVice **opens on the screen at each payment**. A web page can not run in the background.
- Apple's payment trigger sometimes does not run, or runs late. Check against your bank now and then.
- Only **Apple Pay** payments are covered: not the plastic card, cash, transfers or online payments
  made without Apple Pay.
- A shortcut opens links in **Safari**, not in the Home Screen icon (see above).
- Safari can remove what a website has stored if you have not used it for a while. Turn sync on, or
  save a backup now and then (Settings, Backup).
- The link holds the shop and the amount. The part after `#` is not sent to any server, but it can
  appear in Safari's history.

## Add SpendVice to the Home Screen

1. In Safari, open the address the web edition is published on (written `ADDRESS` below; it ends with
   a slash).
2. Tap the Share button (a square with an arrow pointing up).
3. Choose the entry that adds the page to the Home Screen, and confirm.

To our knowledge this icon has its own purchases unless sync is on (see the top).

## Make the automation

1. Open SpendVice in Safari once and finish the first screen.
2. Open the **Shortcuts** app and go to the **Automation** tab. Add a new automation.
3. Choose the trigger for a payment with a card in Wallet (called **Transaction** or **Wallet**).
4. Choose the cards it should watch, and let it **run immediately** without asking first.
5. Make it a new, empty automation, and add these actions:
   1. **Text**, holding the amount from **Shortcut Input**: tap the variable and pick **Amount**.
   2. **URL Encode**, applied to that text.
   3. **Text** with **Merchant** from **Shortcut Input**, followed by another **URL Encode**.
   4. **Text** with this link, putting the two encoded results where the words in capitals are:

      `ADDRESS#add?amount=AMOUNT&shop=SHOP`

   5. **Open URLs**, applied to that link.
6. Pay something small with Apple Pay and see that SpendVice opens with the amount and the shop.

Without URL Encode, a shop name with `&` or a space can arrive cut off.

## The link

| Part | Meaning |
|---|---|
| `amount` | `45.50` or `45,50`, also with a currency such as `kr 45,50` |
| `shop` | the shop's name, up to 60 characters |
| `currency` | optional, such as `SEK`; your home currency otherwise |
| `note` | optional, up to 200 characters |

`#add/cash?amount=…` records a payment in cash.
