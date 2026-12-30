"""The cash wallet: withdrawals, cash purchases, counting, a trip and the end of it."""
from datetime import date, timedelta

from lib import app, expect, finish_setup, no_overflow, run, seed, shot, stored, tab, PHONE


def withdraw(page, **extra):
    item = {"kind": "cash", "pkg": "com.example.bank", "title": "Eksempel Bank", "text": "Kontanthævning",
            "amount": 500, "currency": "DKK", "fee": 0, "place": "", **extra}
    page.evaluate("item => window.__spendFake.notify(item)", item)
    page.wait_for_function("window.__spendFake.data().inbox.length === 0")


def buttons(page):
    return page.locator("main button.cash-buy")


def press(page, name):
    page.get_by_role("button", name=name, exact=True).click()


def closed(page):
    expect(page.locator("dialog")).to_have_count(0)


def pictures(page, name, routes=("cash", "home")):
    """Light and dark at 390, and both again at 320."""
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        for route in routes:
            tab(page, route)
            shot(page, "cash", f"{name}-{route}-{scheme}")
    page.set_viewport_size({"width": 320, "height": 640})
    for route in routes:
        tab(page, route)
        no_overflow(page, f"{name} {route} at 320px")
        whole_amounts(page, f"{name} {route} at 320px")
        shot(page, "cash", f"{name}-{route}-320")
    page.emulate_media(color_scheme="light")
    page.set_viewport_size(PHONE)


# An amount on one line and inside its card: never "SE / K" and never a few pixels too wide.
AMOUNTS = (".cash-wallet .hero-number, .cash-wallet .slip-row strong, .cash-page .sum strong, "
           ".cash-cost dd, .cash-line strong")


def whole_amounts(page, where):
    broken = page.evaluate("""(selector) => [...document.querySelectorAll(selector)].flatMap((node) => {
        const text = [...node.childNodes].find((n) => n.nodeType === 3) ?? node.firstElementChild?.firstChild ?? node.firstChild;
        const range = document.createRange();
        range.selectNodeContents(text);
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
        const card = node.closest('.card, .slip').getBoundingClientRect();
        const rect = range.getBoundingClientRect();
        const row = node.closest('.purchase, .kv, .slip-row');
        const wide = row && row.scrollWidth > row.clientWidth;
        return lines > 1 || rect.right > card.right || rect.left < card.left || wide ? [node.textContent] : [];
    })""", AMOUNTS)
    assert not broken, f"{where}: amounts broken or too wide: {broken}"


def large_amounts(browser, url):
    """Large amounts in another currency on a narrow phone, in the languages with the longest rows."""
    for locale in ("da-DK", "sv-SE", "de-DE", "fr-FR", "en-GB"):
        with app(browser, url, locale=locale) as (page, _):
            finish_setup(page)
            state = stored(page)
            state["settings"]["home"] = "DKK"
            state["trips"] = [{"id": "t1", "name": "Stockholm", "from": day(-1), "to": day(2), "budget": None,
                               "dailyBudget": None, "currency": "SEK"}]
            seed(page, state)
            withdraw(page, amount=125000, currency="SEK", home=85250, homeCurrency="DKK", fee=35, place="Central Station")
            withdraw(page, amount=1500, currency="SEK", home=1023, homeCurrency="DKK", place="Automaten på Torvet")
            withdraw(page, amount=20000, currency="JPY", home=861, homeCurrency="DKK", place="Flughafen")
            page.set_viewport_size({"width": 320, "height": 640})
            for route in ("cash", "home"):
                tab(page, route)
                no_overflow(page, f"large {route} {locale}")
                whole_amounts(page, f"{route} {locale}")
                shot(page, "cash", f"large-{route}-{locale}")


def statement_and_teach(browser, url):
    """A withdrawal in an imported statement, and what the teach page says about one."""
    with app(browser, url) as (page, _):
        finish_setup(page)
        page.evaluate("window.__spendFake.setAccess(true)")
        today = date.today().strftime("%d-%m-%Y")
        tab(page, "settings/import")
        page.locator("input[name=statement]").set_input_files(files=[{
            "name": "konto.csv", "mimeType": "text/csv",
            "buffer": f"Dato;Tekst;Beløb\n{today};Kontanthævning Torvet;-500,00\n".encode()}])
        expect(page.locator(".imp-counts")).to_contain_text("1 til kontantpungen")
        expect(page.locator(".imp-cash")).to_contain_text("kontanthævning: går i kontantpungen")
        shot(page, "cash", "import-review")
        page.locator("button[name=save]").click()
        expect(page.locator(".imp-done")).to_contain_text("lagt i kontantpungen: 1")
        state = stored(page)
        assert not state["purchases"] and [e["source"] for e in state["cash"]["entries"]] == ["import"], state["cash"]

        withdraw(page, text="Kontanthævning 200,00 kr.", amount=200)
        tab(page, "settings")
        page.locator("section.card:has(ul.log) summary").click()
        page.locator("ul.log li", has_text="200,00").locator("a.teach-link").click()
        expect(page.locator(".teach-cash")).to_be_visible()
        shot(page, "cash", "teach-withdrawal")


def day(offset):
    return (date.today() + timedelta(days=offset)).isoformat()


def everyday(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        page.evaluate("window.__spendFake.setAccess(true)")
        # Someone who starts with cash gets to the cash page from Home.
        expect(page.locator("main a.cash-home")).to_be_visible()
        pictures(page, "empty")

        tab(page, "home")
        withdraw(page, fee=30, place="Automaten på Torvet")
        state = stored(page)
        assert [e["amount"] for e in state["cash"]["entries"]] == [500], state["cash"]
        assert [(p["category"], p["amount"], p.get("paidWith")) for p in state["purchases"]] == [("fees", 30, None)]

        # Two taps from the cash page: the button, then Save, with the amount typed in between.
        tab(page, "cash")
        press(page, "Tilføj kontantkøb")
        expect(page.locator("dialog input[name=amount]")).to_be_focused()
        page.locator("dialog input[name=amount]").fill("65")
        expect(page.locator("dialog .cash-after")).to_contain_text("435,00")
        page.locator("dialog [data-category=dining]").click()
        shot(page, "cash", "quick-sheet", full=False)
        page.set_viewport_size({"width": 320, "height": 640})
        shot(page, "cash", "quick-sheet-320", full=False)
        page.set_viewport_size(PHONE)
        page.locator("dialog input[name=amount]").press("Enter")
        closed(page)
        bought = [p for p in stored(page)["purchases"] if p.get("paidWith") == "cash"]
        assert [(p["amount"], p["category"]) for p in bought] == [(65, "dining")], bought

        # "More details" carries the amount over to the ordinary sheet.
        press(page, "Tilføj kontantkøb")
        page.locator("dialog input[name=amount]").fill("12")
        press(page, "Flere detaljer")
        expect(page.locator("dialog")).to_have_count(1)
        expect(page.locator("dialog input[name=amount]")).to_have_value("12,00")
        expect(page.locator("dialog input[name=paidWith][value=cash]")).to_be_checked()
        page.locator("dialog .dialog-actions .btn").first.click()
        closed(page)

        # The ordinary sheet has the choice, and '#add/cash' presets it.
        tab(page, "home")
        page.goto(page.url.split("#")[0] + "#add/cash")
        expect(page.locator("dialog input[name=paidWith][value=cash]")).to_be_checked()
        shot(page, "cash", "paid-with", full=False)
        page.locator("dialog .dialog-actions .btn").first.click()
        closed(page)
        page.locator("main button.btn.big.primary").first.click()
        expect(page.locator("dialog input[name=paidWith][value='']")).to_be_checked()
        page.locator("dialog input[name=amount]").fill("20")
        page.locator("dialog label:has(input[name=paidWith][value=cash])").click()
        page.locator("dialog button[type=submit]").click()
        closed(page)
        assert sum(p["amount"] for p in stored(page)["purchases"] if p.get("paidWith") == "cash") == 85

        # Money added by hand.
        tab(page, "cash")
        press(page, "Tilføj penge")
        page.locator("dialog input[name=amount]").fill("40")
        page.locator("dialog input[name=note]").fill("Byttepenge fra skuffen")
        shot(page, "cash", "money-sheet", full=False)
        page.locator("dialog button[type=submit]").click()
        closed(page)
        expect(page.locator(".cash-wallet .hero-number")).to_contain_text("455,00")

        # Counting: what is missing becomes one entry marked as an estimate.
        press(page, "Tæl mine kontanter")
        page.locator("dialog input[name=counted]").fill("400")
        expect(page.locator("dialog .cash-verdict")).to_contain_text("55,00")
        shot(page, "cash", "count-sheet", full=False)
        page.locator("dialog [data-mode=spending]").click()
        closed(page)
        expect(page.locator(".cash-wallet .hero-number")).to_contain_text("400,00")
        assert any("skøn" in p["merchant"] for p in stored(page)["purchases"])
        pictures(page, "home-money")

        # Deleting a withdrawal also removes its fee.
        tab(page, "cash")
        page.locator("button.cash-entry", has_text="Hævning").click()
        shot(page, "cash", "entry-sheet", full=False)
        press(page, "Slet")
        page.locator("dialog").last.get_by_role("button", name="Slet", exact=True).click()
        closed(page)
        assert not [p for p in stored(page)["purchases"] if p["category"] == "fees"]
        expect(page.locator(".card.warning")).to_be_visible()
        shot(page, "cash", "negative")


def travelling(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        page.evaluate("window.__spendFake.setAccess(true)")
        state = stored(page)
        state["settings"]["home"] = "DKK"
        trip = {"id": "t1", "name": "Stockholm weekend", "from": day(-1), "to": day(2), "budget": 4000,
                "dailyBudget": None, "currency": "SEK"}
        state["trips"] = [trip]
        seed(page, state)
        withdraw(page, amount=800, currency="SEK", home=545.6, homeCurrency="DKK", fee=35, place="Central Station")
        tab(page, "home")
        expect(page.locator(".trip-now .cash-trip")).to_contain_text("800.00")
        page.locator(".trip-now .cash-buy").click()
        page.locator("dialog input[name=amount]").fill("560")
        page.locator("dialog input[name=amount]").press("Enter")
        closed(page)
        expect(page.locator(".trip-now .cash-trip")).to_contain_text("240.00")
        pictures(page, "trip")

        # The trip is over: the card asks what happened to the rest.
        state = stored(page)
        state["trips"][0].update({"from": day(-5), "to": day(-1)})
        for purchase in state["purchases"]:
            purchase["at"] = f"{day(-2)}T12:00:00.000Z"
        for entry in state["cash"]["entries"]:
            entry["at"] = f"{day(-3)}T12:00:00.000Z"
        seed(page, state)
        tab(page, "home")
        expect(page.locator(".tv-ended .cash-end")).to_contain_text("240.00")
        pictures(page, "ended")

        tab(page, "cash")
        page.locator("[data-end=count]").click()
        page.locator("dialog input[name=counted]").fill("100")
        page.locator("dialog [data-mode=spending]").click()
        closed(page)
        expect(page.locator(".cash-end")).to_have_count(0)
        state = stored(page)
        assert [e["source"] for e in state["cash"]["entries"]] == ["atm", "kept"], state["cash"]
        estimate = [p for p in state["purchases"] if p["amount"] == 140]
        assert estimate and estimate[0]["at"][:10] == day(-1), state["purchases"]

        # Or: mark it all as spent.
        state["cash"]["entries"] = [e for e in state["cash"]["entries"] if e["source"] == "atm"]
        seed(page, state)
        tab(page, "home")
        page.locator(".tv-ended [data-end=spent]").click()
        page.locator("dialog").get_by_role("button", name="Mark it spent", exact=True).click()
        closed(page)
        expect(page.locator(".cash-end")).to_have_count(0)


def scenarios(browser, url):
    everyday(browser, url)
    travelling(browser, url)
    large_amounts(browser, url)
    statement_and_teach(browser, url)


run(__file__, scenarios)
