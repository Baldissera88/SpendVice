"""Travel mode and splitting: the suggestion, the travel card, the converter, the split editor,
balances, settling up, the after-trip summary and the free tier.
"""
import re
from datetime import date, datetime, timedelta

from lib import PHONE, app, expect, finish_setup, no_overflow, run, seed, shot, stored, tab

TODAY = date.today()


def day(back):
    return (TODAY - timedelta(days=back)).isoformat()


def buy(ident, back, merchant, amount, home, currency="SEK", source="bank", category="dining", hour=8):
    at = datetime.combine(TODAY - timedelta(days=back), datetime.min.time()).replace(hour=hour).astimezone()
    return {"id": ident, "at": at.isoformat(), "amount": amount, "currency": currency, "home": home, "homeSource": source,
            "rate": amount / home, "rateDate": day(back), "merchant": merchant, "category": category, "mergedFrom": [f"n-{ident}"]}


PURCHASES = [
    buy("a", 3, "Hotel Eksempel", 1890, 1269.79, category="travel"),
    buy("b", 2, "Corner Deli", 245, 164.60),
    buy("c", 2, "Museum Eksempel", 180, 120.95, category="fun"),
    buy("d", 1, "Restaurang Exempel", 790, 530.75),
    buy("e", 1, "Kiosken Exempel", 64, 42.67, source="rate", category="groceries"),
    buy("f", 0, "Kafé Exempel", 128, 86.00, hour=0),
]


def rates():
    """The reference rate that makes the bank's markup 1,01 % on every day."""
    sek = 790 / (530.75 / 1.0101)
    return {"DKK": {day(back): {"SEK": sek} for back in range(0, 12)}}


def state_of(page, purchases, trips):
    state = stored(page)
    state.update({"purchases": purchases, "trips": trips, "rates": rates(), "people": [], "splits": {}})
    return state


def trip(**extra):
    return {"id": "t1", "name": "Stockholm", "from": day(3), "to": (TODAY + timedelta(days=3)).isoformat(),
            "budget": 5000, "dailyBudget": None, "currency": None, **extra}


def suggestion(page):
    seed(page, state_of(page, PURCHASES, []))
    tab(page, "home")
    card = page.locator(".tv-suggest")
    expect(card).to_contain_text("Det ser ud til, at du er ude at rejse")
    shot(page, "travel", "suggestion", full=False)
    card.get_by_role("button", name="Start en rejse").click()
    expect(page.get_by_label("Navn")).to_have_value("Rejse (SEK)")
    expect(page.get_by_label("Fra", exact=True)).to_have_value(day(3))
    expect(page.get_by_label("Lokal valuta")).to_have_value("SEK")
    page.get_by_label("Navn").fill("Stockholm")
    page.get_by_label("Til", exact=True).fill((TODAY + timedelta(days=3)).isoformat())
    page.get_by_label("Budget i DKK (valgfrit)").fill("5.000")
    shot(page, "travel", "trip-form", full=False)
    page.get_by_role("button", name="Gem").click()
    expect(page.locator(".trip-now")).to_be_visible()
    expect(page.locator(".tv-suggest")).to_have_count(0)
    saved = stored(page)["trips"][0]
    assert (saved["currency"], saved["budget"]) == ("SEK", 5000), saved


def card(page):
    seed(page, state_of(page, PURCHASES, [trip()]))
    tab(page, "home")
    box = page.locator(".trip-now")
    expect(box).to_contain_text("dag 4 af 7")
    expect(box.locator(".tv-hero")).to_contain_text("Tilbage i dag")
    expect(box.locator(".tv-fee")).to_contain_text("1,01 %")
    expect(box).to_contain_text("Ud fra 5 kortkøb")
    expect(box.locator(".tv-day")).to_have_count(7)
    expect(box.locator(".tv-day").first).to_be_hidden()
    box.get_by_text("Kurser, dage og totaler").click()
    box.locator(".tv-day").nth(0).click()
    expect(box.locator(".tv-readout")).to_contain_text("1.269,79")

    result = box.locator(".tv-result")
    box.get_by_label("Pris der skal omregnes").fill("790")
    real = (1269.79 + 164.60 + 120.95 + 530.75 + 86) / (1890 + 245 + 180 + 790 + 128)
    expect(result).to_have_text(re.compile(f"{790 * real:.2f}".replace(".", ",")))
    box.locator(".tv-chip", has_text="100").first.click()
    expect(result).to_have_text(re.compile(f"{100 * real:.2f}".replace(".", ",")))
    box.get_by_role("button", name="Byt retning").click()
    box.get_by_label("Pris der skal omregnes").fill("100")
    expect(result).to_contain_text("SEK")
    box.get_by_role("button", name="Byt retning").click()
    box.get_by_label("Pris der skal omregnes").fill("349")
    # A redraw keeps what was typed.
    page.evaluate("window.dispatchEvent(new Event('languagechange'))")
    expect(box.get_by_label("Pris der skal omregnes")).to_have_value("349")


def splitting(page):
    tab(page, "split/t1")
    expect(page.get_by_role("heading", name="Fordel udgifter")).to_be_visible()
    shot(page, "travel", "split-empty")
    for name in ("Alex", "Sam"):
        page.get_by_label("Navn på rejsefælle").fill(name)
        page.get_by_role("button", name="Tilføj", exact=True).click()
        expect(page.locator(".sp-people")).to_contain_text(name)
    expect(page.get_by_text("Intet er fordelt endnu")).to_be_visible()

    page.get_by_role("button", name=re.compile("Restaurang")).click()
    sheet = page.get_by_role("dialog", name="Fordel købet")
    shot(page, "travel", "editor-equal", full=False)
    sheet.get_by_role("radio", name="Beløb").check()
    sheet.get_by_label("Beløb for Dig i SEK").fill("300")
    sheet.get_by_label("Beløb for Alex i SEK").fill("290")
    expect(sheet.locator(".sp-status")).to_contain_text("200,00")
    sheet.get_by_role("button", name="Gem fordelingen").click()
    expect(page.locator("dialog .ux-error")).to_have_text("Beløbene skal tilsammen give købet.")
    sheet.get_by_label("Beløb for Sam i SEK").fill("200")
    expect(sheet.locator(".sp-status")).to_have_text("Det går op")
    shot(page, "travel", "editor-exact", full=False)
    sheet.get_by_role("button", name="Gem fordelingen").click()
    expect(sheet).to_have_count(0)

    page.get_by_role("button", name=re.compile("Hotel")).click()
    sheet.get_by_label("Hvem betalte?").select_option(label="Alex")
    sheet.get_by_role("radio", name="Andele").check()
    sheet.get_by_role("button", name="En andel mere til Dig").click()
    shot(page, "travel", "editor-shares", full=False)
    sheet.get_by_role("button", name="Gem fordelingen").click()
    expect(sheet).to_have_count(0)

    page.get_by_role("button", name="Fordel resten ligeligt").click()
    page.get_by_role("button", name="Fordel dem").click()
    expect(page.get_by_role("button", name="Fordel resten ligeligt")).to_have_count(0)
    state = stored(page)
    assert len(state["splits"]) == 6, state["splits"]
    assert len(page.locator(".sp-balance .sp-transfers li").all()) <= 2

    before = page.locator(".sp-balance .sp-transfers li").count()
    page.locator(".sp-balance .sp-transfers li").first.get_by_role("button", name="Gør op").click()
    shot(page, "travel", "settle", full=False)
    page.get_by_role("button", name="Markér som betalt").click()
    expect(page.locator(".sp-balance .sp-transfers li")).to_have_count(before - 1)
    expect(page.get_by_role("heading", name="Betalinger")).to_be_visible()

    page.evaluate("navigator.share = async data => { window.__shared = data; }")
    page.get_by_role("button", name="Del regnskabet").click()
    page.wait_for_function("window.__shared")
    text = page.evaluate("window.__shared.text")
    assert "Stockholm: fælles udgifter" in text and re.search(r"(skylder mig|Jeg skylder|skylder)", text), text


def from_edit_sheet(page):
    tab(page, "home")
    page.get_by_role("button", name=re.compile("Kafé")).click()
    control = page.locator(".sp-control")
    expect(control).to_contain_text("fordelt på 3")
    control.scroll_into_view_if_needed()
    shot(page, "travel", "edit-sheet", full=False)
    control.click()
    page.get_by_role("button", name="Fordel ikke, det er kun mit").click()
    expect(control).to_contain_text("En del af Stockholm")
    page.get_by_role("button", name="Annuller").click()


def pages(page):
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        for route, name in (("home", "home"), ("split/t1", "balances"), ("trips", "trips")):
            tab(page, route)
            if route == "home":
                page.get_by_label("Pris der skal omregnes").fill("790")
            shot(page, "travel", f"{name}-{scheme}")
    page.emulate_media(color_scheme="light")
    page.set_viewport_size({"width": 320, "height": 700})
    for route in ("home", "split/t1", "trips"):
        tab(page, route)
        no_overflow(page, f"{route} at 320px")
    tab(page, "home")
    shot(page, "travel", "home-320")
    tab(page, "split/t1")
    page.get_by_role("button", name=re.compile("Restaurang")).click()
    no_overflow(page, "editor at 320px")
    assert page.evaluate("(() => { const d = document.querySelector('dialog'); return d.scrollWidth - d.clientWidth; })()") <= 0
    shot(page, "travel", "editor-320", full=False)
    page.get_by_role("button", name="Annuller").click()
    page.set_viewport_size(PHONE)


def ended(page):
    seed(page, state_of(page, PURCHASES[:5], [trip(to=day(1))]))
    tab(page, "home")
    expect(page.locator(".tv-ended")).to_contain_text("Velkommen hjem")
    page.locator(".tv-ended").get_by_role("button", name="Se opsummering").click()
    sheet = page.get_by_role("dialog", name="Stockholm i tal")
    expect(sheet).to_contain_text("Betalte valutagebyrer")
    expect(sheet).to_contain_text("Dyreste dag")
    shot(page, "travel", "summary", full=False)
    page.evaluate("navigator.share = async data => { window.__shared = data; }")
    sheet.get_by_role("button", name="Del opsummeringen").click()
    page.wait_for_function("window.__shared")
    assert "Brugt i alt" in page.evaluate("window.__shared.text")


def free(page):
    state = state_of(page, PURCHASES, [trip()])
    state["settings"]["pro"] = False
    seed(page, state)
    tab(page, "home")
    expect(page.locator(".trip-now .tv-result")).to_be_visible()
    tab(page, "split/t1")
    expect(page.locator(".card.locked")).to_be_visible()
    expect(page.locator(".sp-balance")).to_have_count(0)
    tab(page, "home")
    page.get_by_role("button", name=re.compile("Kafé")).click()
    page.locator(".sp-control").click()
    expect(page.get_by_role("dialog", name="SpendVice Pro")).to_be_visible()
    expect(page.get_by_role("dialog", name="Fordel købet")).to_have_count(0)


def scenarios(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        suggestion(page)
        card(page)
        splitting(page)
        from_edit_sheet(page)
        pages(page)
        ended(page)
        free(page)


if __name__ == "__main__":
    run(__file__, scenarios)
