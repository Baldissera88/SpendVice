"""Android's Back: sheets first, then the app's own pages, and the phone's default on Home."""
from lib import app, expect, finish_setup, run, shot, tab

SHEET = "dialog[open]"
# Open sheets only: a closed one is removed on its `close` event, which the browser delivers with
# the next frame.
AMOUNT = "dialog[open] input[name=amount]"


def back(page):
    """As MainActivity calls it."""
    return page.evaluate("!!window.spendviceBack && window.spendviceBack() === true")


def route(page, name):
    page.wait_for_function("r => location.hash === r && document.body.dataset.route === r.slice(1).split('/')[0]", arg=name)


def settle(page):
    page.wait_for_timeout(200)


def add_sheet(page):
    page.locator("button", has_text="Add purchase").first.click()
    expect(page.locator(AMOUNT)).to_be_visible()


def link(page, name):
    """A new step in the app's history, as a tap on a link makes one."""
    page.evaluate("h => { location.hash = h; }", name)
    route(page, name)


def scenarios(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        # The first run walks its own steps, and is left from the first.
        page.locator(".onboarding > .btn.primary").click()
        expect(page.locator(".onboarding .eyebrow")).to_contain_text("2")
        assert back(page) is True
        expect(page.locator(".onboarding .eyebrow")).to_contain_text("1")
        assert back(page) is False
        finish_setup(page)

        assert back(page) is False

        # An untouched sheet closes at once and the page stays.
        link(page, "#purchases")
        add_sheet(page)
        assert back(page) is True
        expect(page.locator(SHEET)).to_have_count(0)
        route(page, "#purchases")

        # Typed input is asked about; Back on the question keeps editing.
        add_sheet(page)
        page.locator(AMOUNT).fill("123")
        assert back(page) is True
        expect(page.locator(SHEET)).to_have_count(2)
        expect(page.locator(SHEET).last).to_contain_text("Discard what you typed?")
        shot(page, "back", "discard-en", full=False)
        assert back(page) is True
        expect(page.locator(SHEET)).to_have_count(1)
        expect(page.locator(AMOUNT)).to_have_value("123")
        back(page)
        page.get_by_role("button", name="Keep editing").click()
        expect(page.locator(SHEET)).to_have_count(1)
        expect(page.locator(AMOUNT)).to_have_value("123")
        back(page)
        page.get_by_role("button", name="Discard").click()
        expect(page.locator(SHEET)).to_have_count(0)
        route(page, "#purchases")

        # Typed and then removed again is nothing to lose.
        add_sheet(page)
        page.locator(AMOUNT).fill("9")
        page.locator(AMOUNT).fill("")
        back(page)
        expect(page.locator(SHEET)).to_have_count(0)

        # The browser's own step back leaves the page where it is, with and without input.
        add_sheet(page)
        page.go_back()
        settle(page)
        expect(page.locator(SHEET)).to_have_count(0)
        route(page, "#purchases")
        add_sheet(page)
        page.locator(AMOUNT).fill("55")
        page.go_back()
        expect(page.locator(SHEET)).to_have_count(2)
        settle(page)
        route(page, "#purchases")
        expect(page.locator(AMOUNT)).to_have_value("55")
        page.get_by_role("button", name="Discard").click()
        expect(page.locator(SHEET)).to_have_count(0)
        route(page, "#purchases")

        # Two dialogs: only the top one goes.
        add_sheet(page)
        page.locator(AMOUNT).fill("10")
        page.locator("dialog button[type=submit]").click()
        expect(page.locator(SHEET)).to_have_count(0)
        page.locator(".purchase").first.click()
        page.locator("dialog .btn.danger").click()
        expect(page.locator(SHEET)).to_have_count(2)
        assert back(page) is True
        expect(page.locator(SHEET)).to_have_count(1)
        assert back(page) is True
        expect(page.locator(SHEET)).to_have_count(0)

        # The quick sheet stays open after a save: what has been saved is not asked about.
        page.evaluate("location.hash = 'add'")
        expect(page.locator(AMOUNT)).to_be_focused()
        page.locator(AMOUNT).fill("12")
        page.locator("dialog .quick-save").click()
        expect(page.locator("dialog .quick-done")).to_be_visible()
        assert back(page) is True
        expect(page.locator(SHEET)).to_have_count(0)

        # An amount carried over from the cash sheet was typed too.
        tab(page, "cash")
        page.locator(".cash-buy").first.click()
        page.locator(AMOUNT).fill("7")
        page.get_by_role("button", name="More details").click()
        expect(page.locator(SHEET)).to_have_count(1)
        assert back(page) is True
        expect(page.locator(SHEET)).to_have_count(2)
        page.get_by_role("button", name="Discard").click()
        expect(page.locator(SHEET)).to_have_count(0)

        # One step at a time: Backup, Settings, Home.
        tab(page, "home")
        link(page, "#settings")
        link(page, "#settings/backup")
        assert back(page) is True
        route(page, "#settings")
        assert back(page) is True
        settle(page)
        assert page.evaluate("document.body.dataset.route") != "settings"
        while back(page):
            settle(page)
        assert page.evaluate("document.body.dataset.route") == "home"
        assert page.url.startswith(url), page.url

        # A reload keeps the history: Back goes to the page before, in the app.
        tab(page, "settings")
        link(page, "#settings/backup")
        page.reload()
        route(page, "#settings/backup")
        assert back(page) is True
        route(page, "#settings")

        # Started straight on a sub-page: no earlier entry, so up to the parent, without a reload.
        other = page.context.new_page()
        other.goto(url + "#settings/backup")
        route(other, "#settings/backup")
        other.evaluate("window.stillHere = true")
        assert back(other) is True
        route(other, "#settings")
        assert back(other) is True
        route(other, "#home")
        assert back(other) is False
        assert other.evaluate("window.stillHere") is True
        other.close()

        # Locked: the default, and nothing moves.
        tab(page, "settings/lock")
        page.locator("input[name=appLock]").click()
        expect(page.locator("input[name=appLock]")).to_be_checked()
        tab(page, "purchases")
        page.locator(".purchase").first.click()
        page.evaluate("window.__spendFake.lock.away(3600)")
        expect(page.locator("dialog.lock-cover")).to_be_visible()
        assert back(page) is False
        settle(page)
        expect(page.locator("dialog.lock-cover")).to_be_visible()
        expect(page.locator(SHEET)).to_have_count(2)
        route(page, "#purchases")


run(__file__, scenarios)
