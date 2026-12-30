"""Quick add: the link of the tile and the shortcuts, the short sheet, and its help."""
from datetime import date, timedelta

from lib import app, expect, finish_setup, no_overflow, run, seed, shot, shoot_routes, stored, tab

AMOUNT = "dialog input[name=amount]"


def close(page):
    page.locator("dialog .dialog-actions .btn").first.click()
    expect(page.locator("dialog")).to_have_count(0)


def scenarios(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)

        # A tap on the tile while the app is open.
        tab(page, "settings")
        page.evaluate("window.__spendFake.quick.open('add')")
        expect(page.locator(AMOUNT)).to_be_focused()
        assert page.url.endswith("#home"), page.url
        assert page.locator(AMOUNT).get_attribute("inputmode") == "decimal"
        page.wait_for_function("window.__spendFake.quick.data().keyboard > 0")
        expect(page.locator("dialog button[data-category]")).to_have_count(3)
        expect(page.locator("dialog button[aria-pressed=true]")).to_have_count(0)
        expect(page.locator("dialog select[name=currency]")).to_have_value("DKK")
        expect(page.locator("dialog input[name=day]")).to_have_value(date.today().isoformat())
        shot(page, "quickadd", "sheet-da", full=False)

        # No amount: nothing is saved.
        page.locator("dialog button[type=submit]").click()
        expect(page.locator(AMOUNT)).to_have_attribute("aria-invalid", "true")
        expect(page.locator("dialog .ux-error")).to_be_visible()
        expect(page.locator(AMOUNT)).to_be_focused()
        expect(page.locator(AMOUNT)).to_be_visible()

        # One tap saves, then another can be added.
        page.locator(AMOUNT).fill("45,50")
        page.locator("dialog button[data-category=dining]").click()
        page.locator("dialog button[type=submit]").click()
        expect(page.locator("dialog .quick-done")).to_be_visible()
        expect(page.locator("dialog .quick-done .lead")).to_contain_text("45,50")
        expect(page.locator(AMOUNT)).to_be_hidden()
        page.wait_for_function("document.querySelector('main').textContent.includes('45,50')")
        shot(page, "quickadd", "saved-da", full=False)
        page.locator("dialog .quick-done .btn").click()
        expect(page.locator(AMOUNT)).to_be_focused()
        expect(page.locator(AMOUNT)).to_have_value("")
        expect(page.locator("dialog button[aria-pressed=true]")).to_have_count(0)
        page.locator(AMOUNT).fill("20")
        page.locator(AMOUNT).press("Enter")
        expect(page.locator("dialog .quick-done")).to_be_visible()
        close(page)
        first, second = stored(page)["purchases"]
        assert (first["amount"], first["category"], first["home"], first.get("paidWith")) == (45.5, "dining", 45.5, None)
        assert (second["amount"], second["category"]) == (20, "other")

        # Anything else from the phone is ignored.
        tab(page, "settings")
        page.evaluate("window.__spendFake.quick.open('settings/backup')")
        page.wait_for_function("window.__spendFake.quick.data().link === null")
        assert page.url.endswith("#settings"), page.url
        expect(page.locator("dialog")).to_have_count(0)

        # The cash shortcut on a cold start.
        page.goto("about:blank")
        page.goto(f"{url}#add/cash")
        expect(page.locator(AMOUNT)).to_be_focused()
        page.locator(AMOUNT).fill("30")
        page.locator("dialog button[type=submit]").click()
        expect(page.locator("dialog .quick-done")).to_be_visible()
        close(page)
        assert stored(page)["purchases"][-1]["paidWith"] == "cash"

        # A tap that was waiting when the app started.
        page.wait_for_load_state("networkidle")
        page.evaluate("localStorage.setItem('spendvice-fake-quick', JSON.stringify({ link: 'add' }))")
        page.goto("about:blank")
        page.goto(url)
        expect(page.locator(AMOUNT)).to_be_focused()
        expect(page.locator("dialog")).to_have_count(1)
        close(page)

        # A second tap while an untouched sheet is open gives a fresh sheet, not two. Once something
        # is typed, a tap leaves the sheet alone.
        page.evaluate("window.__spendFake.quick.open('add')")
        expect(page.locator(AMOUNT)).to_be_focused()
        page.evaluate("window.__spendFake.quick.open('add/cash')")
        # The old sheet takes a moment to leave.
        expect(page.locator("dialog")).to_have_count(1)
        expect(page.locator("dialog input[name=paidWith][value=cash]")).to_be_checked()
        page.locator(AMOUNT).fill("9")
        page.evaluate("window.__spendFake.quick.open('add')")
        page.wait_for_timeout(400)
        expect(page.locator(AMOUNT)).to_have_value("9")
        expect(page.locator("dialog")).to_have_count(1)
        close(page)

        # During a trip its currency is preselected.
        state = stored(page)
        today = date.today()
        state["trips"] = [{"id": "t", "name": "Testtur", "from": today.isoformat(),
                           "to": (today + timedelta(days=3)).isoformat(), "currency": "SEK"}]
        seed(page, state)
        page.goto(page.url.split("#")[0] + "#add")
        expect(page.locator("dialog select[name=currency]")).to_have_value("SEK")
        for scheme in ("light", "dark"):
            page.emulate_media(color_scheme=scheme)
            shot(page, "quickadd", f"trip-{scheme}", full=False)
        page.set_viewport_size({"width": 320, "height": 700})
        no_overflow(page, "quick sheet at 320px")
        assert page.evaluate("(d => d.scrollWidth - d.clientWidth)(document.querySelector('dialog'))") <= 0
        shot(page, "quickadd", "sheet-320", full=False)
        close(page)
        page.set_viewport_size({"width": 390, "height": 844})
        page.emulate_media(color_scheme="light")

        tab(page, "settings/receipts")
        expect(page.locator(".quick-help ol li")).to_have_count(3)
        shoot_routes(page, "quickadd", ["settings/receipts"])

    with app(browser, url, locale="en-GB", scheme="dark") as (page, _):
        finish_setup(page)
        tab(page, "settings/receipts")
        page.locator(".quick-help a.btn").click()
        expect(page.locator(AMOUNT)).to_be_focused()
        shot(page, "quickadd", "sheet-en-dark", full=False)


run(__file__, scenarios)
