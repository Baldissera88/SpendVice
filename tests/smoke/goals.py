"""Spending goals and the year in review, with a fixed clock and two years of seeded purchases."""
import re
from datetime import datetime

from lib import PHONE, app, expect, finish_setup, no_overflow, run, seed, shot, stored, tab

NOW = datetime(2026, 12, 20, 10, 0)


def buy(n, date, merchant, home, category="other", **extra):
    return {"id": f"p{n}", "at": f"{date}T12:00:00", "amount": home, "currency": "DKK", "home": home,
            "homeSource": "same", "merchant": merchant, "category": category, "catManual": False,
            "source": None, "pkgs": [], "note": "", "mergedFrom": [], "pending": False, **extra}


def history():
    rows = []

    def add(date, merchant, price, category, **extra):
        rows.append(buy(len(rows), date, merchant, price, category, **extra))

    for year in (2025, 2026):
        for month in range(1, 13):
            if year == 2026 and month == 12:
                break
            d = lambda day: f"{year}-{month:02d}-{day:02d}"
            grow = 1.1 if year == 2026 else 1
            add(d(1), "Streamly", 99, "subs")
            add(d(2), "Netto Eksempel", round((640 + 30 * month) * grow, 2), "groceries")
            add(d(9), "Netto Eksempel", round(510 * grow, 2), "groceries")
            add(d(12), "Trattoria Eksempel", round((380 + (month % 4) * 90) * grow, 2), "dining")
            add(d(16), "Corner Coffee", 42, "dining")
            add(d(18), "Corner Coffee", 42, "dining")
            add(d(21), "Togbilletten Eksempel", 210, "transport")
            if month % 3 == 0:
                add(d(23), "Sports Butik Eksempel", 899, "shopping")
    # December 2026, up to the 20th.
    add("2026-12-01", "Streamly", 99, "subs")
    add("2026-12-03", "Netto Eksempel", 720, "groceries")
    add("2026-12-08", "Trattoria Eksempel", 690, "dining")
    add("2026-12-12", "Netto Eksempel", 655, "groceries", paidWith="cash")
    add("2026-12-14", "Gavehuset Eksempel", 1450, "shopping", refunded=450)
    add("2026-12-18", "Julebod Eksempel", 180, "dining", paidWith="cash")
    add("2025-07-06", "Hotel Eksempel", 2400, "travel")
    add("2026-07-05", "Hotell Exempel", 2860, "travel", amount=4200, currency="SEK", homeSource="bank")
    add("2026-07-06", "Restaurang Exempel", 705.5, "dining", amount=1040, currency="SEK", homeSource="bank")
    add("2026-07-08", "Museum Exempel", 240, "fun", amount=360, currency="SEK", homeSource="bank")
    add("2026-08-14", "Elektro Kæden Eksempel med et meget langt butiksnavn", 3999, "shopping")
    return rows


def open_app(page, scheme="light", **settings):
    page.clock.set_fixed_time(NOW)
    page.reload()
    page.wait_for_function("document.body.dataset.route")
    finish_setup(page)
    state = stored(page)
    state["purchases"] = history()
    state["trips"] = [{"id": "t1", "name": "Sommer i Skåne", "from": "2026-07-05", "to": "2026-07-11",
                       "budget": None, "dailyBudget": None, "currency": "SEK"}]
    state["rates"] = {"DKK": {f"2026-07-{d:02d}": {"SEK": 1.5} for d in range(1, 12)}}
    state["settings"].update({"home": "DKK", **settings})
    seed(page, state)


def money(text):
    """Matches an amount whatever kind of space the formatter used."""
    return re.compile(re.escape(text).replace(r"\ ", r"\s"))


def add_goal(page, what, limit=None):
    page.get_by_role("button", name="Tilføj et mål").click()
    page.get_by_label("Hvad målet gælder").select_option(what)
    if limit:
        page.get_by_label("Højst pr. måned (DKK)").fill(limit)
    else:
        page.locator(".goal-suggest button").click()
    page.get_by_role("button", name="Gem").click()
    expect(page.locator("dialog")).to_have_count(0)


def goals(browser, url):
    with app(browser, url) as (page, _):
        open_app(page)
        expect(page.locator(".goal-home")).to_have_count(0)
        tab(page, "goals")
        expect(page.locator("main")).to_contain_text("Ingen mål endnu")
        shot(page, "goals", "empty")

        page.get_by_role("button", name="Tilføj et mål").click()
        page.get_by_label("Hvad målet gælder").select_option("dining")
        expect(page.locator(".goal-suggest")).to_contain_text("Gennemsnit af de sidste 3 hele måneder")
        shot(page, "goals", "new", full=False)
        page.get_by_role("button", name="Annuller").click()

        add_goal(page, "dining", "1000")
        add_goal(page, "groceries", "1200")
        add_goal(page, "")
        cards = page.locator(".goal")
        expect(cards).to_have_count(3)
        # 690 + 180 of 1 000 on the 20th: more than this month has room for at that pace.
        expect(cards.nth(0).locator(".goal-spent")).to_have_text(money("870,00 kr."))
        expect(cards.nth(0).locator(".goal-pace")).to_have_text(re.compile(r"I det tempo runder du grænsen den 23\. december\."))
        # 720 + 655 in cash, passed on the 12th.
        expect(cards.nth(1).locator(".goal-pace")).to_contain_text("Overskredet den 12. december.")
        state = stored(page)
        assert [g["category"] for g in state["goals"]] == ["dining", "groceries", None]

        # History appears for months since the goal was made.
        for g in state["goals"]:
            g["from"] = "2026-06-01"
        seed(page, state)
        tab(page, "goals")
        past = cards.nth(0).locator(".goal-past")
        expect(past.locator("summary")).to_contain_text("af 6 holdt")
        past.locator("summary").click()
        expect(past.locator("li")).to_have_count(6)
        shot(page, "goals", "page-light")

        tab(page, "home")
        home = page.locator(".goal-home")
        expect(home).to_contain_text("Alt")
        expect(home).to_contain_text(money("3.344,00 kr. af 2.600,00 kr."))
        shot(page, "goals", "home-light")
        home.click()
        page.wait_for_function("document.body.dataset.route === 'goals'")

        # Edit and delete.
        page.get_by_role("button", name="Ret målet for Dagligvarer").click()
        page.get_by_label("Højst pr. måned (DKK)").fill("2500")
        page.get_by_label("Note (valgfri)").fill("Med julemad")
        page.get_by_role("button", name="Gem").click()
        expect(cards.nth(1)).to_contain_text("Med julemad")
        page.get_by_role("button", name="Ret målet for Alt").click()
        page.get_by_role("button", name="Slet mål").click()
        page.get_by_role("dialog", name="Slet målet?").get_by_role("button", name="Slet", exact=True).click()
        expect(cards).to_have_count(2)
        assert len(stored(page)["goals"]) == 2


def year(browser, url):
    with app(browser, url) as (page, _):
        open_app(page)
        tab(page, "insights")
        link = page.locator(".year-link")
        expect(link).to_contain_text("Dit 2026 er klar")
        expect(link).to_have_class(re.compile("fresh"))
        shot(page, "goals", "insights")
        link.click()
        page.wait_for_function("document.body.dataset.route === 'year'")
        assert stored(page)["review"]["seenYear"] == 2026
        expect(page.locator("main h1")).to_have_text("2026 indtil nu")
        expect(page.locator(".year-hero")).to_contain_text("Til og med 20. december.")
        expect(page.locator(".year-hero")).to_contain_text("mere end i samme periode af 2025")
        expect(page.locator(".year-hero")).not_to_contain_text("Opgjort fra")
        expect(page.locator(".year-month")).to_have_count(12)
        page.locator(".year-month").nth(0).click()
        expect(page.locator(".year-readout")).to_contain_text("januar 2026")
        expect(page.locator(".year-categories li")).to_have_count(5)
        shops = page.locator(".year-shops li")
        expect(shops).to_have_count(5)
        expect(shops.first).to_contain_text("Netto Eksempel")
        page.get_by_role("radio", name="Efter besøg").check()
        expect(shops.first.locator(".year-figure strong")).to_have_text(re.compile("besøg"))
        facts = page.locator(".year-facts")
        for label in ("Dyreste dag", "Abonnementer", "Betalte valutagebyrer", "Penge retur", "Betalt kontant"):
            expect(facts).to_contain_text(label)
        expect(page.locator(".year-trips")).to_contain_text("Sommer i Skåne")
        expect(page.locator(".year-trips")).to_contain_text("7 dage")
        shot(page, "goals", "year-light")

        page.evaluate("""() => { window.__shared = []; Object.defineProperty(navigator, 'share', {
            configurable: true, value: async (d) => window.__shared.push(d.text) }); }""")
        button = page.get_by_role("button", name="Del opsummeringen")
        button.click()
        page.get_by_label("Tag butiksnavne med").check()
        button.click()
        plain, named = page.evaluate("window.__shared")
        assert "Mit 2026 i SpendVice" in plain
        for name in ("Netto", "Streamly", "Trattoria", "Skåne"):
            assert name not in plain, name
        assert "Netto Eksempel" in named and "Skåne" not in named

        page.locator(".year-chips a", has_text="2025").click()
        expect(page.locator("main h1")).to_have_text("Dit 2025")
        expect(page.locator(".year-compare")).to_have_count(0)
        for bad, text in (("year/1999", "Der er ingen køb fra 1999."), ("year/nonsense", "Dit år vises her")):
            page.goto(page.url.split("#")[0] + f"#{bad}")
            expect(page.locator("main .empty")).to_contain_text(text)

        # A year whose data starts in the autumn.
        state = stored(page)
        state["purchases"] = [buy(1, "2026-11-14", "Corner Deli", 45, "dining"), buy(2, "2026-11-20", "Corner Deli", 55, "dining")]
        state["trips"] = []
        seed(page, state)
        tab(page, "year/2026")
        expect(page.locator(".year-hero")).to_contain_text("Opgjort fra 14. november, hvor dine data begynder.")
        expect(page.locator(".year-chart")).to_have_count(0)
        shot(page, "goals", "year-little")


def looks(browser, url):
    for locale, scheme in (("da-DK", "dark"), ("en-GB", "light")):
        with app(browser, url, locale=locale, scheme=scheme) as (page, _):
            open_app(page)
            state = stored(page)
            state["goals"] = [
                {"id": "a", "kind": "category", "category": "dining", "period": "month", "limit": 1000, "from": "2026-09-01", "note": ""},
                {"id": "b", "kind": "total", "category": None, "period": "month", "limit": 12000, "from": "2026-09-01", "note": ""},
            ]
            seed(page, state)
            for route in ("home", "goals", "year/2026"):
                tab(page, route)
                name = f"{route.split('/')[0]}-{locale[:2]}-{scheme}"
                shot(page, "goals", name)
                for width in (320, 430):
                    page.set_viewport_size({"width": width, "height": 700})
                    no_overflow(page, f"{route} at {width}px")
                    if width == 320:
                        shot(page, "goals", f"{name}-320")
                        page.set_viewport_size({"width": width, "height": 700})
                page.set_viewport_size(PHONE)


def free(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        open_app(page, pro=False)
        state = stored(page)
        state["goals"] = [{"id": "a", "kind": "total", "category": None, "period": "month", "limit": 100,
                           "from": "2026-09-01", "note": ""}]
        seed(page, state)
        expect(page.locator(".goal-home")).to_have_count(0)
        for route in ("goals", "year/2026"):
            tab(page, route)
            expect(page.locator(".card.locked")).to_have_count(1)
            expect(page.locator(".goal, .year-hero")).to_have_count(0)
        shot(page, "goals", "free")


def scenarios(browser, url):
    goals(browser, url)
    year(browser, url)
    looks(browser, url)
    free(browser, url)


if __name__ == "__main__":
    run(__file__, scenarios)
