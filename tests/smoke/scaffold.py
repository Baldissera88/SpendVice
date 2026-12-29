"""The routes and hooks of 2.1: feature pages, the link to one purchase and refunds from the inbox."""
from lib import app, expect, finish_setup, notify, phone, run, shoot_routes, stored, tab

PAGES = ["settings/teach", "settings/import", "settings/backup", "settings/receipts"]


def scenarios(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        tab(page, "settings")
        for route in PAGES:
            expect(page.locator(f"a.card.link[href='#{route}']")).to_be_visible()
        for route in PAGES + ["settings/teach/unknown"]:
            tab(page, route)
            expect(page.locator("main h1")).to_be_visible()
            expect(page.locator("main a.back")).to_be_visible()
        shoot_routes(page, "scaffold", PAGES + ["settings"])

        page.evaluate("window.__spendFake.setAccess(true)")
        notify(page, "com.example.bank", "Eksempel Bank", "45 kr Corner Deli", amount=45, merchant="Corner Deli")
        page.wait_for_function("window.__spendFake.data().inbox.length === 0")
        purchase = stored(page)["purchases"][0]

        # A refund is acknowledged and does not become a purchase.
        page.evaluate("""() => window.__spendFake.notify({ kind: 'refund', pkg: 'com.example.bank', title: 'Eksempel Bank',
            text: 'Refund 45 kr Corner Deli', amount: 45, currency: 'DKK', merchant: 'Corner Deli' })""")
        page.wait_for_function("window.__spendFake.data().inbox.length === 0")
        assert len(stored(page)["purchases"]) == 1

        # The purchase's own id and the id of its notification both open it, once.
        for ident in (purchase["id"], purchase["mergedFrom"][0]):
            tab(page, "home")
            page.goto(page.url.split("#")[0] + f"#purchases/{ident}")
            expect(page.locator("dialog input[name=merchant]")).to_have_value("Corner Deli")
            assert page.url.endswith("#purchases"), page.url
            page.locator("dialog .dialog-actions .btn").first.click()
            expect(page.locator("dialog")).to_have_count(0)

        # Also when the app is started by the link.
        page.goto("about:blank")
        page.goto(f"{url}#purchases/{purchase['id']}")
        expect(page.locator("dialog input[name=merchant]")).to_have_value("Corner Deli")

        # The pages of 2.2.
        for route in ("cash", "goals", "year/2026"):
            tab(page, route)
            expect(page.locator("main h1")).to_be_visible()
            expect(page.locator("main a.back")).to_be_visible()

        # A cash withdrawal is acknowledged and does not become a purchase.
        page.evaluate("""() => window.__spendFake.notify({ kind: 'cash', pkg: 'com.example.bank', title: 'Eksempel Bank',
            text: 'ATM 500 kr', amount: 500, currency: 'DKK', fee: 0, place: '' })""")
        page.wait_for_function("window.__spendFake.data().inbox.length === 0")
        assert len(stored(page)["purchases"]) == 1

        # '#add' and '#add/cash' open a new purchase on Home, once; so do the tile and the shortcuts.
        for link in ("add", "add/cash", "tile", "cold"):
            tab(page, "settings")
            if link == "tile":
                page.evaluate("window.__spendFake.quick.open('add')")
            elif link == "cold":
                page.goto("about:blank")
                page.goto(f"{url}#add")
            else:
                page.goto(page.url.split("#")[0] + f"#{link}")
            expect(page.locator("dialog input[name=amount]")).to_be_focused()
            expect(page.locator("dialog")).to_have_count(1)
            assert page.url.endswith("#home"), page.url
            page.locator("dialog .dialog-actions .btn").first.click()
            expect(page.locator("dialog")).to_have_count(0)

        # Delete all data also empties the other stand-ins.
        page.evaluate("localStorage.setItem('spendvice-fake-backup', '{}')")
        page.evaluate("async () => (await import('./js/native.js')).Spend.clearAll()")
        assert page.evaluate("localStorage.getItem('spendvice-fake-backup')") is None
        assert phone(page)["inbox"] == []
        for name in ("rules", "backup", "widget", "billing", "reminders", "quick"):
            assert page.evaluate("n => typeof window.__spendFake[n].data", name) == "function", name


run(__file__, scenarios)
