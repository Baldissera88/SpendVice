# Google Play graphics

Everything here and in `store/screenshots/` is made by one script:

    python3 store/make-graphics.py              # everything
    python3 store/make-graphics.py --art        # icon and feature graphic only
    python3 store/make-graphics.py --only da-DK # art plus one language

It needs Python 3, Playwright for Python with Chromium, Pillow and the Roboto typeface.

| File | Size | Use in the store listing |
|---|---|---|
| `graphics/icon.svg` | vector | source of the icon |
| `graphics/icon-512.png` | 512×512, RGBA, fully opaque | app icon |
| `graphics/feature-1024x500.svg` | vector | source of the feature graphic (English text) |
| `graphics/feature-1024x500.png` | 1024×500, RGB | feature graphic |
| `screenshots/en-US/*.png` | 1080×1920, RGB | phone screenshots, English listing |
| `screenshots/da-DK/*.png` | 1080×1920, RGB | phone screenshots, Danish listing |

Screenshots, in upload order: 1 home with today, month and budget; 2 trip with "left today" and the converter;
3 purchases with search and categories; 4 last week and month by month; 5 teaching a bank format;
6 automatic backup with a passphrase; 7 splitting a trip; 8 subscriptions.

## How the screenshots are made

The real app in `www/` runs in Chromium with the stand-in phone of the browser tests, a fixed clock
(16 September 2026) and made-up shops, people and amounts. A caption band is added on top; captions are in
`SETS` in the script. Screens 4 and 5 show real cards of their page placed together so that they fit: on
screen 4 the week card shows its headline and comparison only. Look at every picture after regenerating.

Screens 4, 7 and 8 show features that are Pro. They are unlocked during early access; check the captions and
the listing text again when payment is switched on.

## Play Console requirements relied on: to verify in the Play Console at upload

None of these have been confirmed against current Google documentation.

- App icon: 512×512, 32-bit PNG, at most 1 MB. Google applies its own rounded mask.
- Feature graphic: 1024×500, PNG or JPEG without transparency.
- Phone screenshots: 2 to 8 per language, PNG or JPEG without transparency, each side 320 to 3840 px,
  the longer side at most twice the shorter; 1080×1920 (9:16) is expected to qualify for promotion.
- Caption text on screenshots is allowed; rules on promotional wording may apply.
- A language without its own screenshots is expected to fall back to the default language's.
