"""The 2.2 review in the browser: withdrawal rows in the import review, a link that arrives while
something is half typed, a withdrawal that was a shop, an implausible estimate, and a restored backup
full of impossible dates."""
import json
import os
import tempfile
import threading
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path

from lib import PHONE, app, expect, finish_setup, no_overflow, run, seed, shot, stored, tab


def day(offset):
    return (date.today() + timedelta(days=offset)).isoformat()


def danish(offset):
    return (date.today() + timedelta(days=offset)).strftime("%d-%m-%Y")


def looks(page, name):
    """The page at 390 and 320, light and dark."""
    for width in (390, 320):
        page.set_viewport_size({"width": width, "height": 700})
        for scheme in ("light", "dark"):
            page.emulate_media(color_scheme=scheme)
            no_overflow(page, f"{name} at {width}")
            shot(page, "review4", f"{name}-{width}-{scheme}")
    page.emulate_media(color_scheme="light")
    page.set_viewport_size(PHONE)


def withdraw(page, **extra):
    item = {"kind": "cash", "pkg": "com.example.bank", "title": "Eksempel Bank", "text": "Kontanthævning",
            "amount": 500, "currency": "DKK", "fee": 0, "place": "", **extra}
    page.evaluate("item => window.__spendFake.notify(item)", item)
    page.wait_for_function("window.__spendFake.data().inbox.length === 0")


def import_rows(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        page.evaluate("window.__spendFake.setAccess(true)")
        withdraw(page)
        csv = ("Dato;Tekst;Beløb\n"
               f"{danish(0)};Kontanthævning Torvet;-500,00\n"
               f"{danish(-1)};Kontanthævning Station;-300,00\n"
               f"{danish(-90)};Kontanthævning Havnen;-700,00\n"
               f"{danish(-2)};ATM Lufthavn;-200,00\n")
        tab(page, "settings/import")
        page.locator("input[name=statement]").set_input_files(files=[{
            "name": "konto.csv", "mimeType": "text/csv", "buffer": csv.encode()}])
        section = page.locator(".imp-cash")
        rows = section.locator("li")
        expect(rows).to_have_count(4)
        expect(page.locator(".imp-old")).to_contain_text("over 30 dage")
        expect(section).to_contain_text("allerede i kontantpungen")
        old = section.locator("li", has_text="Havnen")
        expect(old.locator("input[type=checkbox]")).not_to_be_checked()
        expect(section.locator("li", has_text="Station").locator("input[type=checkbox]")).to_be_checked()
        looks(page, "import-withdrawals")
        section.locator("li", has_text="Station").locator("input[type=checkbox]").uncheck()
        expect(section.locator("li", has_text="Station")).to_contain_text("ignoreres")
        # A shop taken for a machine goes among the purchases instead.
        section.locator("li", has_text="Lufthavn").locator("button[data-purchase]").click()
        expect(page.locator(".imp-new")).to_have_count(1)
        page.locator("button[name=save]").click()
        expect(page.locator(".imp-done")).to_be_visible()
        state = stored(page)
        assert [e["amount"] for e in state["cash"]["entries"]] == [500], state["cash"]
        assert [p["amount"] for p in state["purchases"]] == [200], state["purchases"]


def cash_page(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        page.evaluate("window.__spendFake.setAccess(true)")
        withdraw(page, fee=30, place="Sample Stall")
        state = stored(page)
        state["cash"]["entries"][0]["at"] = f"{day(-60)}T12:00:00.000Z"
        seed(page, state)

        # More is missing than was put in lately: asked once more.
        tab(page, "cash")
        looks(page, "cash")
        page.get_by_role("button", name="Tæl mine kontanter", exact=True).click()
        page.locator("dialog input[name=counted]").fill("0")
        page.locator("dialog [data-mode=spending]").click()
        question = page.locator("dialog").last
        expect(question).to_contain_text("seneste 30 dage")
        shot(page, "review4", "estimate-confirm", full=False)
        question.get_by_role("button", name="Annuller").click()
        assert len(stored(page)["purchases"]) == 1
        page.locator("dialog .dialog-actions .btn").first.click()
        expect(page.locator("dialog")).to_have_count(0)

        # This was a shop.
        page.locator("button.cash-entry").click()
        page.locator("dialog [data-to-purchase]").click()
        page.locator("dialog").last.get_by_role("button", name="Det var en butik, ikke en hævning").click()
        expect(page.locator("dialog input[name=merchant]")).to_have_value("Sample Stall")
        state = stored(page)
        assert not state["cash"]["entries"] and [p["amount"] for p in state["purchases"]] == [530], state


def link_and_dialog(browser, url):
    """A tapped tile must not throw away what is being typed."""
    with app(browser, url) as (page, _):
        finish_setup(page)
        page.locator("main button.btn.big.primary").first.click()
        page.locator("dialog input[name=merchant]").fill("Half typed")
        for _ in range(2):
            page.evaluate("window.__spendFake.quick.open('add')")
            page.wait_for_timeout(300)
            expect(page.locator("dialog input[name=merchant]")).to_have_value("Half typed")
        page.locator("dialog .dialog-actions .btn").first.click()
        expect(page.locator("dialog")).to_have_count(0)
        page.evaluate("window.__spendFake.quick.open('add')")
        expect(page.locator("dialog input[name=amount]")).to_be_focused()


ROUTES = ("home", "purchases", "trips", "insights", "cash", "goals", "subscriptions", "year/2000", "year/2026",
          "year/2100", "settings", "settings/backup", "settings/import")


@contextmanager
def watchdog(seconds, what):
    """A page stuck in a loop can hang even the closing of the browser: end the run instead."""
    def give_up():
        print(f"FAILED: {what} did not finish within {seconds} s", flush=True)
        os._exit(1)

    timer = threading.Timer(seconds, give_up)
    timer.daemon = True
    timer.start()
    try:
        yield
    finally:
        timer.cancel()


def hostile(browser, url):
    """A backup with impossible dates in every date field, restored, and every page opened."""
    for bad in ("0000-01-01", "9999-12-31", "2026-13-45"):
        with watchdog(90, f"the pages after restoring {bad}"), app(browser, url, locale="en-GB") as (page, _):
            finish_setup(page)
            purchase = {"id": "p", "at": bad, "amount": 10, "currency": "DKK", "home": 10, "merchant": "Corner Deli",
                        "category": "dining", "rateDate": bad, "refunds": [{"id": "r", "amount": 1, "at": bad}]}
            state = {
                "v": 4,
                "purchases": [purchase, {**purchase, "id": "q", "at": f"{day(0)}T10:00:00.000Z"}],
                "cash": {"entries": [{"id": "c", "at": bad, "amount": 5, "currency": "DKK"}]},
                "trips": [{"id": "t", "name": "x", "from": bad, "to": bad},
                          {"id": "u", "name": "y", "from": day(-1), "to": bad},
                          {"id": "w", "name": "z", "from": "2000-01-01", "to": "9999-12-31"}],
                "goals": [{"id": "g", "kind": "total", "limit": 5, "from": bad},
                          {"id": "h", "kind": "category", "category": "dining", "limit": 5, "from": "2000-01-01"}],
                "reminders": {"on": True, "daysBefore": 3, "sent": {"a": bad}, "off": []},
                "review": {"seenYear": 9999}, "insights": {"lastSeenWeek": bad},
                "backup": {"last": bad}, "billing": {"checkedAt": bad},
                "rates": {"DKK": {bad: {"SEK": 1.5}}}, "imports": {"mappings": {}, "files": [{"id": "f", "at": bad}]},
                "settings": {"home": "DKK", "travelDismissed": {"SEK": bad}},
            }
            text = json.dumps({"app": "spendvice", "v": 4, "exportedAt": bad, "state": state})
            with tempfile.TemporaryDirectory() as folder:
                file = Path(folder) / "hostile.json"
                file.write_text(text, encoding="utf-8")
                tab(page, "settings/backup")
                page.locator("input[name=import]").set_input_files(str(file))
                page.locator("dialog").get_by_role("button", name="Replace").click(timeout=10_000)
                expect(page.locator("#toast")).to_contain_text("backup is loaded", timeout=10_000)
            for route in ROUTES:
                # A page that loops never answers: each step has its own time limit.
                page.goto(page.url.split("#")[0] + f"#{route}", timeout=10_000)
                page.wait_for_function("r => document.body.dataset.route === r", arg=route.split("/")[0], timeout=10_000)
                expect(page.locator("main > *").first).to_be_visible(timeout=10_000)
                expect(page.locator("main")).not_to_contain_text("NaN", timeout=10_000)


def year_page(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        state = stored(page)
        state["purchases"] = [{"id": f"p{n}", "at": f"{day(-n)}T12:00:00.000Z", "amount": 120 + n, "currency": "DKK",
                               "home": 120 + n, "homeSource": "same", "merchant": "Corner Deli", "category": "dining",
                               "pkgs": [], "mergedFrom": [], "note": ""} for n in range(0, 80, 9)]
        seed(page, state)
        tab(page, f"year/{date.today().year}")
        expect(page.locator("#year-total")).to_be_visible()
        looks(page, "year")


def scenarios(browser, url):
    import_rows(browser, url)
    cash_page(browser, url)
    link_and_dialog(browser, url)
    year_page(browser, url)
    hostile(browser, url)


run(__file__, scenarios)
