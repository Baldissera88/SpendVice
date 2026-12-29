"""Refunds: from the phone, by hand, and one that belongs to no purchase."""
from lib import app, expect, finish_setup, notify, run, shot, stored, tab

PKG = "com.example.bank"


def money_back(page, amount, merchant):
    page.evaluate("item => window.__spendFake.notify(item)", {
        "kind": "refund", "pkg": PKG, "title": "Eksempel Bank", "text": "Refundering", "amount": amount,
        "currency": "DKK", "merchant": merchant})


def rows(page, name):
    return page.locator(".purchase", has_text=name)


def scenarios(browser, url):
    for locale, scheme in (("da-DK", "light"), ("da-DK", "dark"), ("en-DK", "light")):
        with app(browser, url, locale=locale, scheme=scheme) as (page, _):
            finish_setup(page)
            notify(page, PKG, "Eksempel Bank", "Køb", 250, merchant="Sample Store")
            notify(page, PKG, "Eksempel Bank", "Køb", 80, merchant="Corner Deli")
            expect(rows(page, "Corner Deli")).to_have_count(1)
            money_back(page, 80, "Corner Deli")
            expect(rows(page, "Corner Deli").locator(".refund-badge.full")).to_have_count(1)
            expect(page.locator("#today-total")).to_contain_text("250")

            # By hand, part of it.
            rows(page, "Sample Store").click()
            dialog = page.locator("dialog[open]")
            dialog.locator(".refund-open").click()
            dialog.locator("input[name=refund-amount]").fill("999")
            dialog.locator(".refund-save").click()
            expect(page.locator("#toast")).to_have_class("toast show")
            expect(dialog).to_have_count(1)
            dialog.locator("input[name=refund-amount]").fill("100")
            dialog.locator("input[name=refund-amount]").press("Enter")
            expect(dialog).to_have_count(0)
            expect(rows(page, "Sample Store").locator(".refund-badge")).to_contain_text("100")
            expect(page.locator("#today-total")).to_contain_text("150")

            money_back(page, 35, "Sample Kiosk With A Rather Long Name")
            expect(rows(page, "Sample Kiosk").locator(".refund-badge.loose")).to_have_count(1)
            name = f"{locale[:2]}-{scheme}"
            shot(page, "refunds", f"home-{name}")

            rows(page, "Sample Store").click()
            expect(dialog.locator(".refund-list li")).to_have_count(1)
            dialog.locator(".refund-open").click()
            shot(page, "refunds", f"edit-{name}", full=False)
            page.set_viewport_size({"width": 320, "height": 700})
            dialog.locator(".refund-box").scroll_into_view_if_needed()
            shot(page, "refunds", f"edit-320-{name}", full=False)
            tab(page, "purchases")
            shot(page, "refunds", f"purchases-320-{name}")
            page.set_viewport_size({"width": 390, "height": 844})

            # Link the loose one to the shop that is left.
            rows(page, "Sample Kiosk").click()
            expect(dialog.locator("input[name=amount]")).to_have_value("35,00")
            shot(page, "refunds", f"loose-{name}", full=False)
            dialog.locator(".refund-link").click()
            expect(rows(page, "Sample Kiosk")).to_have_count(0)
            state = stored(page)
            store = next(p for p in state["purchases"] if p["merchant"] == "Sample Store")
            assert store["refunded"] == 135 and len(store["refunds"]) == 2, store

            # Remove the one typed by hand.
            rows(page, "Sample Store").click()
            dialog.locator(".refund-list li", has_text="100").locator("button").click()
            expect(dialog).to_have_count(0)
            expect(rows(page, "Sample Store").locator(".refund-badge")).to_contain_text("35")


run(__file__, scenarios)
