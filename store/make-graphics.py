#!/usr/bin/env python3
"""Regenerates every Google Play graphic: `python3 store/make-graphics.py`.

The icon and the feature graphic are rendered from the SVG files in store/graphics. The phone
screenshots are taken from the real app in www/, opened through the browser-test helpers with
made-up data and a fixed clock, and put under a caption band. Needs Playwright and Pillow.
`--only en-US` or `--only da-DK` redoes one language, `--art` only the icon and feature graphic.
"""
import base64
import io
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path

from PIL import Image

STORE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(STORE.parent / "tests" / "smoke"))

import lib  # noqa: E402
from lib import app, expect, finish_setup, notify, seed, stored, tab  # noqa: E402

GRAPHICS = STORE / "graphics"
SHOTS = STORE / "screenshots"

# ---------- Sizes ----------

WIDTH, HEIGHT = 1080, 1920
BAND = 336
VIEW = {"width": 390, "height": 572}
SCALE = WIDTH / VIEW["width"]
BANK = "com.example.bank"
NOW = datetime(2026, 9, 16, 14, 20)  # a Wednesday
TODAY = NOW.date()

# ---------- Words ----------

SETS = {
    "en-US": {
        "locale": "en-US", "home": "EUR", "per_eur": 1.0, "budget": 1900,
        "shops": {"grocer": "Green Basket Market", "bakery": "Sunflower Bakery", "cafe": "Harbour Café",
                  "dinner": "Trattoria Luna", "train": "City Metro Tickets", "cinema": "Star Cinema",
                  "store": "Nordlys Homeware", "gym": "Riverside Gym", "music": "Tunely", "video": "Streamly",
                  "cloud": "Cloudbox"},
        "trip_shops": ["Hotel Eksempel", "Corner Deli", "Museum Eksempel", "Restaurang Exempel",
                       "Kiosken Exempel", "Kafé Exempel"],
        "people": ["Alex", "Sam"],
        "teach": ("Example Bank", "Card *1234: 12.50 EUR, Corner Kiosk. Balance 804.20"),
        "teach_words": ["Corner", "Kiosk"],
        "captions": {
            "home": "See what you spent today and this month",
            "travel": "Your bank's real rate, not a guess",
            "purchases": "Find any purchase by shop or category",
            "insights": "How last week really compared",
            "teach": "Teach it a bank it doesn't know",
            "backup": "Daily backup to a folder you choose",
            "split": "Split the trip and see who owes whom",
            "subscriptions": "See what your subscriptions cost",
        },
    },
    "da-DK": {
        "locale": "da-DK", "home": "DKK", "per_eur": 7.46, "budget": 14000,
        "shops": {"grocer": "Torvets Købmand", "bakery": "Bageriet Solsikken", "cafe": "Café Havnen",
                  "dinner": "Trattoria Luna", "train": "Bybanen Billetter", "cinema": "Stjerne Biografen",
                  "store": "Nordlys Isenkram", "gym": "Å-parkens Motion", "music": "Tunely", "video": "Streamly",
                  "cloud": "Cloudbox"},
        "trip_shops": ["Hotel Eksempel", "Corner Deli", "Museum Eksempel", "Restaurang Exempel",
                       "Kiosken Exempel", "Kafé Exempel"],
        "people": ["Alex", "Sam"],
        "teach": ("Eksempel Bank", "Kort *1234: 89,00 kr, Hjørnets Kiosk. Saldo 6.204,20"),
        "teach_words": ["Hjørnets", "Kiosk"],
        "captions": {
            "home": "Se dagens og månedens forbrug",
            "travel": "Bankens rigtige kurs, ikke et gæt",
            "purchases": "Find et køb på butik eller kategori",
            "insights": "Sådan gik sidste uge",
            "teach": "Lær den en bank, den ikke kender",
            "backup": "Daglig backup til en mappe, du vælger",
            "split": "Del rejsen og se, hvem der skylder hvem",
            "subscriptions": "Se, hvad dine abonnementer koster",
        },
    },
}

ORDER = ["home", "travel", "purchases", "insights", "teach", "backup", "split", "subscriptions"]

# ---------- Made-up data ----------


def purchase(ident, when, merchant, home, category, currency, amount=None, source="same"):
    charged = home if amount is None else amount
    row = {"id": ident, "at": when.astimezone().isoformat(), "amount": charged, "currency": currency,
           "home": home, "homeSource": source, "merchant": merchant, "category": category, "catManual": False,
           "source": None, "pkgs": [], "note": "", "mergedFrom": [f"n-{ident}"], "pending": False}
    if amount is not None:
        row.update(rate=amount / home, rateDate=when.date().isoformat())
    return row


def history(words):
    """Half a year of everyday buying, ending today."""
    shops, unit, home = words["shops"], words["per_eur"], words["home"]
    rows = []

    def add(day, hour, shop, euros, category):
        if day <= TODAY:
            price = round(euros * unit, 2 if home == "EUR" else 0)
            rows.append(purchase(f"p{len(rows)}", datetime(day.year, day.month, day.day, hour, 12),
                                 shops[shop], price, category, home))

    start = date(2026, 4, 1)
    for i in range((TODAY - start).days + 1):
        day = start + timedelta(days=i)
        week, weekday = i // 7, day.weekday()
        # The week before last was a heavier one, so last week has something to say.
        heavy = 1.35 if date(2026, 8, 31) <= day <= date(2026, 9, 6) else 1.0
        if weekday in (0, 3, 5):
            add(day, 17, "grocer", (38 + (week * 7 + weekday * 3) % 26) * heavy, "groceries")
        if weekday in (1, 5):
            add(day, 8, "bakery", 6.4 + week % 3, "dining")
        if weekday == 2:
            add(day, 12, "cafe", 11.5 + week % 4, "dining")
        if weekday == 4:
            add(day, 19, "dinner", (44 + week % 5 * 6) * heavy, "dining")
        if weekday == 0:
            add(day, 7, "train", 23 + week % 3 * 2.5, "transport")
        if weekday == 5 and week % 3 == 1:
            add(day, 20, "cinema", 27, "fun")
        if weekday == 2 and week % 4 == 2:
            add(day, 16, "store", 58 + week % 3 * 17, "shopping")
    for month in range(4, 10):
        add(date(2026, month, 3), 6, "video", 12.99 if month >= 8 else 10.99, "subs")
        add(date(2026, month, 8), 6, "music", 9.99, "subs")
        add(date(2026, month, 12), 6, "cloud", 2.99, "subs")
        add(date(2026, month, 1), 6, "gym", 29.9, "subs")
    add(TODAY, 8, "bakery", 7.2, "dining")
    add(TODAY, 12, "cafe", 13.5, "dining")
    add(TODAY, 13, "grocer", 24.8, "groceries")
    return rows


def trip_rows(words):
    """Six card purchases in Stockholm, charged by the bank in the home currency."""
    home, names = words["home"], words["trip_shops"]
    krona = 11.25 if home == "EUR" else 1.50  # SEK per unit of home currency
    spec = [(3, 16, 0, 1890, "travel"), (2, 12, 1, 245, "dining"), (2, 15, 2, 180, "fun"),
            (1, 19, 3, 790, "dining"), (1, 10, 4, 64, "groceries"), (0, 9, 5, 128, "dining")]
    rows = []
    for n, (back, hour, shop, sek, category) in enumerate(spec):
        day = TODAY - timedelta(days=back)
        rows.append(purchase(f"t{n}", datetime(day.year, day.month, day.day, hour, 5), names[shop],
                             round(sek / krona * 1.0101, 2), category, "SEK", amount=sek, source="bank"))
    reference = {home: {(TODAY - timedelta(days=back)).isoformat(): {"SEK": krona} for back in range(0, 12)}}
    return rows, reference


def base_state(page, words, purchases, **extra):
    state = stored(page)
    state.update(purchases=purchases, trips=[], people=[], splits={}, **extra)
    state["settings"].update(home=words["home"], monthBudget=words["budget"], theme="light")
    seed(page, state)


def trip_state(page, words):
    rows, reference = trip_rows(words)
    trip = {"id": "t1", "name": "Stockholm", "from": (TODAY - timedelta(days=3)).isoformat(),
            "to": (TODAY + timedelta(days=3)).isoformat(), "budget": 700 if words["home"] == "EUR" else 5200,
            "dailyBudget": None, "currency": None}
    older = [p for p in history(words) if p["at"][:10] < trip["from"]]
    state = stored(page)
    state.update(purchases=older + rows, trips=[trip], people=[], splits={}, rates=reference)
    state["settings"].update(home=words["home"], monthBudget=words["budget"], theme="light")
    seed(page, state)


# ---------- Taking the pictures ----------


class Phone:
    """The browser, with every new context given the screenshot size and pixel ratio."""

    def __init__(self, browser):
        self.browser = browser

    def new_context(self, **options):
        options.update(viewport=VIEW, device_scale_factor=SCALE, bypass_csp=True,
                       is_mobile=True, has_touch=True, timezone_id="Europe/Copenhagen")
        return self.browser.new_context(**options)


def settle(page):
    """Android's typeface, no toast, no focus ring, no scrollbar, and everything at rest."""
    page.add_style_tag(content="""
        body, button, input, select, textarea, svg text { font-family: Roboto, sans-serif !important; }
        #toast { display: none !important; }
        ::-webkit-scrollbar { display: none; }
        *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }""")
    page.evaluate("document.activeElement?.blur()")
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(400)


def grab(page):
    lib.no_overflow(page, "screenshot")
    return page.screenshot()


def scroll_to(page, selector, gap=10):
    page.evaluate("([s, gap]) => scrollTo(0, document.querySelector(s).getBoundingClientRect().top + scrollY - gap)",
                  [selector, gap])
    page.wait_for_timeout(150)


def cards(page, parts):
    """Real cards of one page, stacked on the paper background, for what does not fit one screen."""
    page.set_viewport_size({"width": VIEW["width"], "height": 1800})
    page.wait_for_timeout(200)
    pictures = [page.screenshot(clip=page.locator(selector).first.bounding_box()) for selector in parts]
    page.set_viewport_size(VIEW)
    canvas = Image.new("RGB", (WIDTH, HEIGHT - BAND), "#f4f3ee")
    images = [Image.open(io.BytesIO(data)).convert("RGB") for data in pictures]
    gap = 36
    total = sum(i.height for i in images) + gap * (len(images) - 1)
    if total > canvas.height - 2 * gap:
        raise RuntimeError(f"cards are {total}px, the screen holds {canvas.height - 2 * gap}px")
    y = (canvas.height - total) // 2
    for image in images:
        canvas.paste(image, ((WIDTH - image.width) // 2, y))
        y += image.height + gap
    out = io.BytesIO()
    canvas.save(out, "PNG")
    return out.getvalue()


def capture(browser, url, words):
    shots = {}
    with app(Phone(browser), url, locale=words["locale"]) as (page, _):
        page.clock.set_fixed_time(NOW)
        page.reload()
        page.wait_for_function("document.body.dataset.route")
        finish_setup(page)
        page.evaluate("window.__spendFake.setAccess(true)")
        page.evaluate(f"(async () => (await import('./js/native.js')).Spend.setWatched({{ packages: ['{BANK}'] }}))()")

        base_state(page, words, history(words))
        tab(page, "home")
        expect(page.locator("#month-budget")).to_be_visible()
        expect(page.locator(".card.notice")).to_have_count(0)
        settle(page)
        shots["home"] = grab(page)

        tab(page, "purchases")
        expect(page.locator(".purchases li").first).to_be_visible()
        settle(page)
        shots["purchases"] = grab(page)

        tab(page, "insights")
        expect(page.locator(".week .headline")).to_be_visible()
        expect(page.locator(".trend")).to_be_visible()
        settle(page)
        # The headline and the comparison of the week card, so that the month chart fits below it.
        page.add_style_tag(content=".week h3, .week .top-categories, .week .facts { display: none !important; }")
        shots["insights"] = cards(page, [".week", ".trend-card"])

        tab(page, "subscriptions")
        expect(page.locator(".sub")).to_have_count(4)
        settle(page)
        shots["subscriptions"] = grab(page)

        trip_state(page, words)
        tab(page, "home")
        page.locator(".trip-now input.tv-input").fill("349")
        settle(page)
        scroll_to(page, ".trip-now")
        shots["travel"] = grab(page)

        tab(page, "split/t1")
        for name in words["people"]:
            page.locator("input[name=person]").fill(name)
            page.locator("form.row button[type=submit]").click()
            expect(page.locator(".sp-people")).to_contain_text(name)
        da = words["locale"] == "da-DK"
        page.get_by_role("button", name="Del resten ligeligt" if da else "Split the rest equally").click()
        page.get_by_role("button", name="Del dem" if da else "Split them").click()
        expect(page.locator(".sp-balance .sp-transfers li").first).to_be_visible()
        settle(page)
        scroll_to(page, ".sp-balance", gap=6)
        shots["split"] = grab(page)

        base_state(page, words, history(words))
        title, text = words["teach"]
        notify(page, BANK, title, text)
        tab(page, "settings")
        log = page.locator("section.card:has(ul.log)")
        log.locator("summary").click()
        log.locator("a.teach-link").first.click()
        for word in words["teach_words"]:
            page.locator(".tokens.text button.tok", has_text=word).first.click()
        expect(page.locator(".teach-preview .hero-number")).to_be_visible()
        settle(page)
        shots["teach"] = cards(page, [".teach h1", ".teach-step", ".picks", ".teach-tokens"])

        tab(page, "settings/backup")
        page.locator("main button.btn.primary.big").click()
        page.wait_for_function("window.__spendFake.backup.files().length === 1")
        page.locator("input[name=encrypt]").click()
        page.locator("dialog input[name=passphrase]").fill("made up passphrase")
        page.locator("dialog input[name=passphrase2]").fill("made up passphrase")
        page.locator("dialog button[type=submit]").click()
        page.wait_for_function("window.__spendFake.backup.files().some((f) => f.data.includes('PBKDF2'))")
        expect(page.locator("dialog")).to_have_count(0)
        expect(page.locator(".backup-status")).to_be_visible()
        tab(page, "home")
        tab(page, "settings/backup")
        expect(page.locator(".backup-status")).to_be_visible()
        settle(page)
        shots["backup"] = grab(page)
    return shots


# ---------- Composing ----------

FRAME = """<!doctype html><meta charset="utf-8"><style>
html, body {{ margin: 0; width: {w}px; height: {h}px; overflow: hidden; background: #f4f3ee; }}
img {{ position: absolute; left: 0; top: {band}px; width: {w}px; height: {rest}px; }}
.band {{ position: absolute; left: 0; top: 0; width: {w}px; height: {tall}px; box-sizing: border-box; padding: 0 72px 24px;
  display: flex; flex-direction: column; justify-content: center; align-items: center; background: #0f4238; color: #f7f5ec;
  font-family: Roboto, sans-serif; text-align: center;
  -webkit-mask: conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) 50% / 40px 100%; }}
h1 {{ margin: 0; font-size: 68px; line-height: 1.12; font-weight: 800; letter-spacing: -1.5px; text-wrap: balance; }}
i {{ display: block; width: 96px; height: 8px; border-radius: 4px; margin-top: 30px; background: #7fe3c5; }}
</style><img src="data:image/png;base64,{image}"><div class="band"><h1>{caption}</h1><i></i></div>"""


def save(data, path, mode):
    Image.open(io.BytesIO(data)).convert(mode).save(path, "PNG", optimize=True)


def compose(page, picture, caption, path):
    page.set_content(FRAME.format(w=WIDTH, h=HEIGHT, band=BAND, rest=HEIGHT - BAND, tall=BAND + 20,
                                  image=base64.b64encode(picture).decode(), caption=caption), wait_until="load")
    page.evaluate("document.fonts.ready")
    over = page.evaluate("(() => { const h = document.querySelector('h1'); return h.offsetHeight > 160 || h.scrollWidth > h.clientWidth; })()")
    assert not over, f"caption too long: {caption}"
    save(page.screenshot(), path, "RGB")


def artwork(browser):
    for name, source, size, mode in (("icon-512.png", "icon.svg", (512, 512), "RGBA"),
                                     ("feature-1024x500.png", "feature-1024x500.svg", (1024, 500), "RGB")):
        page = browser.new_page(viewport={"width": size[0], "height": size[1]})
        svg = (GRAPHICS / source).read_text(encoding="utf-8")
        page.set_content(f"<style>html,body{{margin:0}}svg{{display:block}}</style>{svg}")
        page.evaluate("document.fonts.ready")
        outside = page.evaluate("""() => [...document.querySelectorAll('text')].filter((t) => {
            const b = t.getBoundingClientRect(); return b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight;
        }).map((t) => t.textContent)""")
        assert not outside, f"{source}: text outside the picture: {outside}"
        save(page.screenshot(), GRAPHICS / name, mode)
        page.close()
        print(f"store/graphics/{name}")


def main():
    args = sys.argv[1:]
    only = args[args.index("--only") + 1] if "--only" in args else None
    server, url = lib.serve()
    try:
        with lib.sync_playwright() as p:
            browser = lib.launch(p)
            artwork(browser)
            for language, words in SETS.items():
                if "--art" in args or (only and language != only):
                    continue
                # The app may be in the middle of being edited: one more try after a pause.
                try:
                    shots = capture(browser, url, words)
                except Exception as error:
                    print(f"{language}: {error}\nTrying again in a minute.")
                    time.sleep(60)
                    shots = capture(browser, url, words)
                folder = SHOTS / language
                folder.mkdir(parents=True, exist_ok=True)
                for old in folder.glob("*.png"):
                    old.unlink()
                page = browser.new_page(viewport={"width": WIDTH, "height": HEIGHT})
                for number, name in enumerate(ORDER, 1):
                    path = folder / f"{number}-{name}.png"
                    compose(page, shots[name], words["captions"][name], path)
                    print(path.relative_to(STORE.parent))
                page.close()
            browser.close()
    finally:
        server.kill()


if __name__ == "__main__":
    main()
