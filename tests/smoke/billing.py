"""Pro: nothing for sale as shipped, and buying with the switch simulated through the stand-in."""
from lib import PHONE, app, expect, finish_setup, no_overflow, run, seed, shot, stored, tab

PRICE = "59,00 kr."


def play(page, **patch):
    page.evaluate("p => window.__spendFake.billing.play(p)", patch)


def billing(page):
    return page.evaluate("window.__spendFake.billing.data()")


def restart(page):
    page.reload()
    page.wait_for_function("document.body.dataset.route")


def enforce(page, early="pay", **patch):
    play(page, product={"price": PRICE}, owned=None, outcome="success", service=True, **patch)
    page.evaluate("e => window.__spendFake.billing.configure({ enforced: true, earlyUsers: e, confirmedAt: 0 })", early)
    restart(page)
    tab(page, "pro")


def status(page):
    return page.locator(".pro-head [role=status]")


def scenarios(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        # As shipped: Play is not contacted outside the Pro page and the page is as in 2.0.
        assert billing(page)["calls"] == []
        tab(page, "pro")
        expect(status(page)).to_contain_text("Early access")
        page.wait_for_function("window.__spendFake.billing.data().calls.includes('purchases')")
        expect(page.locator(".card.billing")).to_have_count(0)
        assert stored(page)["billing"]["earlySince"]

        # A product in Play shows its price, and still nothing to buy.
        play(page, product={"price": PRICE})
        restart(page)
        tab(page, "pro")
        expect(page.locator(".billing")).to_contain_text(f"Pro will cost {PRICE}")
        expect(page.locator("button[name=buy]")).to_have_count(0)
        page.locator("button[name=restore]").click()
        expect(page.locator(".billing-message")).to_contain_text("no purchase")
        shot(page, "billing", "early-price")

        # Enforced: cancel, fail, pending, then paid.
        state = stored(page)
        state["billing"].pop("earlySince")
        state["settings"].update({"pro": False, "proSource": None})
        seed(page, state)
        enforce(page)
        expect(status(page)).to_have_text("You are using the free version.")
        expect(page.locator(".billing-price")).to_contain_text(PRICE)
        buy = page.locator("button[name=buy]")
        for scheme in ("light", "dark"):
            page.emulate_media(color_scheme=scheme)
            shot(page, "billing", f"free-{scheme}")
        page.emulate_media(color_scheme="light")
        page.set_viewport_size({"width": 320, "height": 700})
        no_overflow(page, "pro at 320px")
        page.set_viewport_size(PHONE)
        tab(page, "subscriptions")
        expect(page.locator(".card.locked")).to_be_visible()

        tab(page, "pro")
        for outcome, text in (("cancel", "Nothing was charged"), ("error", "could not complete"), ("pending", "being processed")):
            play(page, outcome=outcome)
            buy.click()
            expect(page.locator(".billing-message")).to_contain_text(text)
        expect(buy).to_be_disabled()
        shot(page, "billing", "pending")
        page.evaluate("window.__spendFake.billing.completePending()")
        expect(status(page)).to_have_text("Pro is active.")
        expect(buy).to_have_count(0)
        page.wait_for_function("window.__spendFake.billing.data().play.acknowledged")
        tab(page, "subscriptions")
        expect(page.locator(".card.locked")).to_have_count(0)

        # Refunded in Play: gone at the next start.
        page.evaluate("window.__spendFake.billing.revoke()")
        restart(page)
        tab(page, "subscriptions")
        expect(page.locator(".card.locked")).to_be_visible()

        # Bought on another day: restore brings it back.
        tab(page, "pro")
        play(page, owned="purchased")
        page.locator("button[name=restore]").click()
        expect(page.locator(".billing-message")).to_contain_text("restored")
        expect(status(page)).to_have_text("Pro is active.")

        # Play unreachable: nothing is locked.
        enforce(page)
        play(page, service=False)
        restart(page)
        tab(page, "pro")
        expect(status(page)).to_contain_text("cannot be reached")
        page.wait_for_timeout(500)
        assert billing(page)["calls"].count("connect") <= 2, billing(page)["calls"]
        tab(page, "subscriptions")
        expect(page.locator(".card.locked")).to_have_count(0)

    with app(browser, url, locale="da-DK", scheme="dark") as (page, _):
        finish_setup(page)
        enforce(page, early="keep")
        expect(status(page)).to_contain_text("tidlig adgang")
        enforce(page, early="pay")
        expect(page.locator("button[name=buy]")).to_have_text("Køb Pro")
        shot(page, "billing", "free-da-dark")
        page.set_viewport_size({"width": 320, "height": 700})
        no_overflow(page, "Danish pro at 320px")


run(__file__, scenarios)
