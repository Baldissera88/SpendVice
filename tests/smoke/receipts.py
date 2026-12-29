"""Receipts and widget: what the phone is told, category buttons, tapped receipts and the settings page."""
from lib import app, expect, finish_setup, notify, run, shoot_routes, stored, tab

ROUTE = "settings/receipts"


def widget(page):
    return page.evaluate("window.__spendFake.widget.data()")


def scenarios(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        page.wait_for_function("window.__spendFake.widget.data().data !== null")
        page.evaluate("window.__spendFake.setAccess(true)")
        notify(page, "com.example.bank", "Eksempel Bank", "86 kr Corner Deli", amount=86, merchant="Corner Deli")
        page.wait_for_function("window.__spendFake.widget.data().data.today === 86")
        data = widget(page)["data"]
        assert data["monthTotal"] == 86 and data["text"] == "Registreret: {amount} · {shop}", data
        assert len(data["categories"]) == 3 and data["receipts"] and data["pro"] and not data["hide"], data

        # A category button pressed while the app is open.
        purchase = stored(page)["purchases"][0]
        page.evaluate("id => window.__spendFake.widget.choose(id, 'transport')", purchase["mergedFrom"][0])
        page.wait_for_function("window.__spendFake.widget.data().corrections.length === 0")
        state = stored(page)
        assert state["purchases"][0]["category"] == "transport" and state["purchases"][0]["catManual"]
        assert state["merchantCategory"]["corner deli"] == "transport"

        # One pressed while it was closed, applied at the next start.
        page.evaluate("id => window.__spendFake.widget.choose(id, 'dining', true)", purchase["id"])
        page.reload()
        page.wait_for_function("window.__spendFake && window.__spendFake.widget.data().corrections.length === 0")
        assert stored(page)["purchases"][0]["category"] == "dining"

        # A tapped receipt, while the app is open and when it starts it.
        tab(page, "home")
        page.evaluate("id => window.__spendFake.widget.tap(id)", purchase["mergedFrom"][0])
        expect(page.locator("dialog input[name=merchant]")).to_have_value("Corner Deli")
        page.locator("dialog .dialog-actions .btn").first.click()
        expect(page.locator("dialog")).to_have_count(0)
        page.evaluate("""id => localStorage.setItem('spendvice-fake-widget',
            JSON.stringify({ ...window.__spendFake.widget.data(), link: id }))""", purchase["id"])
        page.reload()
        expect(page.locator("dialog input[name=merchant]")).to_have_value("Corner Deli")
        page.locator("dialog .dialog-actions .btn").first.click()

        # The settings page, with notifications not yet allowed.
        page.evaluate("""() => localStorage.setItem('spendvice-fake',
            JSON.stringify({ ...window.__spendFake.data(), alerts: false }))""")
        page.reload()
        tab(page, ROUTE)
        state_line = page.locator(".receipt-card .state")
        expect(state_line).to_have_class("state off")
        page.locator(".receipt-card button.primary").click()
        expect(state_line).to_have_class("state on")
        page.locator("input[name=receipts]").uncheck()
        page.wait_for_function("window.__spendFake.widget.data().data.receipts === false")
        page.locator("input[name=receipts]").check()
        page.wait_for_function("window.__spendFake.widget.data().data.receipts === true")
        page.locator("input[name=widgetHide]").check()
        page.wait_for_function("window.__spendFake.widget.data().data.hide === true")
        shoot_routes(page, "receipts", [ROUTE])

    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        tab(page, ROUTE)
        expect(page.locator("main h1")).to_have_text("Receipts and widget")
        shoot_routes(page, "receipts-en", [ROUTE])


run(__file__, scenarios)
