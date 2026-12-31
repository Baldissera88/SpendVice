"""Round 7: the small faults of the walk through the app, each checked where it was seen."""
import re
from datetime import date, timedelta
from lib import PHONE, app, expect, finish_setup, no_overflow, run, seed, shot, stored, tab


TODAY = date.today()


def day(back):
    return (TODAY - timedelta(days=back)).isoformat()


def button(where, name):
    return where.get_by_role("button", name=name, exact=True)


def row(i, merchant, home, back=0, category="other", **extra):
    return {"id": i, "at": f"{day(back)}T12:00:00", "amount": home, "currency": "DKK", "home": home, "homeSource": "same",
            "merchant": merchant, "category": category, "catManual": False, "source": None, "pkgs": [], "note": "",
            "mergedFrom": [], "pending": False, **extra}


def put(page, **patch):
    state = stored(page)
    settings = patch.pop("settings", {})
    state.update(patch)
    state["settings"].update(settings)
    seed(page, state)


def first_run_and_home(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        welcome = page.locator(".welcome-line")
        expect(welcome).to_have_text("Your payment notifications become a spending list, in your own currency.")
        expect(page.locator(".welcome-promise")).to_contain_text("unless you turn on sync")
        shot(page, "ux7", "welcome")
        finish_setup(page)
        tab(page, "home")
        expect(page.locator(".budget-link")).to_have_count(0)
        # Access is given and nothing is here yet: something to do while waiting.
        page.evaluate("window.__spendFake.setAccess(true)")
        page.reload()
        page.wait_for_function("document.body.dataset.route")
        expect(page.locator("[data-key=home-scan]")).to_have_text("Fetch from notifications")
        shot(page, "ux7", "home-empty")
        page.locator("[data-key=home-earlier]").click()
        expect(page.get_by_role("dialog")).to_be_visible()
        assert page.evaluate("window.spendviceBack()")
        expect(page.get_by_role("dialog")).to_have_count(0)
        put(page, purchases=[row("a", "", 25, paidWith="cash"), row("b", "Kiosk Eksempel", 45, note="birthday present")])
        link = page.locator(".budget-link")
        expect(link).to_have_text("Set a monthly budget ›")
        expect(page.locator(".latest")).to_contain_text("Cash purchase")
        shot(page, "ux7", "home")
        link.click()
        expect(page.locator("input[name=monthBudget]")).to_be_focused()

        # Search: shop, note and category.
        tab(page, "purchases")
        search = page.locator("input[name=query]")
        expect(search).to_have_attribute("placeholder", "Search shop, category or note")
        for text, shop in (("birthday", "Kiosk Eksempel"), ("cash pur", "Cash purchase")):
            search.fill(text)
            expect(page.locator(".purchases li")).to_have_count(1)
            expect(page.locator(".purchases li")).to_contain_text(shop)
        search.fill("other")
        expect(page.locator(".purchases li")).to_have_count(2)
        search.fill("")

        # The sheet's Save stands on its own strip and hides nothing under it.
        page.locator(".purchase").filter(has_text="Kiosk").click()
        sheet = page.get_by_role("dialog")
        bar = sheet.locator(".save-bar")
        gap = sheet.evaluate("d => d.getBoundingClientRect().bottom - d.querySelector('.save-bar').getBoundingClientRect().bottom")
        assert abs(gap) <= 1, gap
        assert bar.evaluate("e => getComputedStyle(e).backgroundColor") != "rgba(0, 0, 0, 0)"
        shot(page, "ux7", "sheet", full=False)
        # Another category: the person is told the shop is remembered.
        sheet.locator("select[name=category]").select_option("groceries")
        button(sheet, "Save").click()
        expect(page.locator("#toast")).to_have_text("Saved. Kiosk Eksempel is now always Groceries.")
        put(page, purchases=[row(i, "Kiosk Eksempel", 10) for i in "abcd"], merchantCategory={})
        tab(page, "purchases")
        page.locator(".purchase").first.click()
        sheet.locator("select[name=category]").select_option("shopping")
        button(sheet, "Save").click()
        expect(page.locator("#toast")).to_have_text("Saved. Kiosk Eksempel is now always Shopping (3 earlier changed).")


def lists(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        tab(page, "split")
        expect(button(page, "+ New trip")).to_be_visible()
        button(page, "+ New trip").click()
        expect(page.get_by_role("dialog")).to_be_visible()
        assert page.evaluate("window.spendviceBack()")
        expect(page.get_by_role("dialog")).to_have_count(0)

        tab(page, "subscriptions")
        expect(page.locator(".sub-empty")).to_be_visible()
        expect(page.locator(".reminder-card")).to_have_count(0)

        loose = [row(f"r{i}", "Butik Eksempel", -5, kind="refund") for i in range(40)]
        trips = [{"id": f"t{i}", "name": f"Trip {i}", "from": day(400 - i * 20), "to": day(398 - i * 20),
                  "budget": None, "dailyBudget": None, "currency": None} for i in range(8)]
        trips.append({"id": "now", "name": "Running", "from": day(1), "to": day(-1), "budget": None,
                      "dailyBudget": None, "currency": None})
        put(page, purchases=[*loose, row("a", "Kiosk Eksempel", 45)], trips=trips)
        tab(page, "purchases")
        closed = page.locator("details.refund-unmatched")
        expect(closed.locator("summary")).to_have_text("Money back without a purchase (40)")
        assert not closed.evaluate("e => e.open")
        expect(page.locator("input[name=query]")).to_be_in_viewport()
        closed.locator("summary").click()
        expect(closed.locator("li")).to_have_count(40)

        tab(page, "trips")
        expect(page.locator(".card.trip")).to_have_count(4)
        older = page.locator(".older-trips")
        expect(older.locator("summary")).to_have_text("Older trips (5)")
        older.locator("summary").click()
        expect(page.locator(".card.trip")).to_have_count(9)
        shot(page, "ux7", "trips")


def year_and_insights(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        last = TODAY.year - 1
        put(page, purchases=[row("a", "Kiosk Eksempel", 45), {**row("b", "Kiosk Eksempel", 50), "at": f"{last}-05-05T12:00:00"}])
        tab(page, "year")
        expect(page.locator("#year-total")).to_be_visible()
        expect(page.locator("h1")).to_contain_text(str(TODAY.year))
        # One month of data is not a year to call ready.
        tab(page, "insights")
        expect(page.locator(".year-link.fresh")).to_have_count(0)
        expect(page.locator(".pro-tag")).to_have_count(0)
        stack = page.locator(".breakdown .figure-stack").first
        boxes = stack.evaluate("e => [...e.children].map(c => c.getBoundingClientRect()).map(r => [r.right, r.top])")
        assert abs(boxes[0][0] - boxes[1][0]) <= 1 and boxes[1][1] > boxes[0][1], boxes

        # With Pro sold and not bought: marked rows, and the lock after what is free.
        page.evaluate("p => window.__spendFake.billing.play(p)",
                      {"product": {"price": "59,00 kr."}, "owned": None, "outcome": "success", "service": True})
        page.evaluate("() => window.__spendFake.billing.configure({ enforced: true, earlyUsers: 'pay', confirmedAt: 0 })")
        state = stored(page)
        state["billing"].pop("earlySince", None)
        state["settings"].update({"pro": False, "proSource": None})
        seed(page, state)
        tab(page, "pro")
        expect(page.locator(".pro-head [role=status]")).to_contain_text("free version")
        for text in ("Backup, by hand and automatic", "Sync through your own Google Drive", "Cash"):
            expect(page.locator("main")).to_contain_text(text)
        shot(page, "ux7", "pro")
        tab(page, "insights")
        expect(page.locator(".pro-tag")).to_have_count(3)
        order = page.evaluate("[...document.querySelectorAll('.insights > *')].map(e => e.className)")
        assert "locked" in order[-1], order
        shot(page, "ux7", "insights-free")
        no_overflow(page, "free insights")


def trip_summary(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        trip = {"id": "t", "name": "Example Coast", "from": day(5), "to": day(2), "budget": None,
                "dailyBudget": None, "currency": None}
        put(page, purchases=[row("a", "Kiosk Eksempel", 300, back=3)], trips=[trip],
            people=[{"id": "p1", "tripId": "t", "name": "Alex"}],
            splits={"a": {"tripId": "t", "payer": "me", "method": "equal", "parts": {"me": 1, "p1": 1}, "items": []}})
        tab(page, "trips")
        page.get_by_role("button", name=re.compile("See summary")).first.click()
        expect(page.locator("dialog .tv-owed")).to_have_text(re.compile(r"Alex owes you .*150"))


def scenarios(browser, url):
    first_run_and_home(browser, url)
    lists(browser, url)
    year_and_insights(browser, url)
    trip_summary(browser, url)


run(__file__, scenarios)
