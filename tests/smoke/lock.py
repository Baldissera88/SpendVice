"""App lock and screen privacy: turning it on, locking, unlocking, and links that wait."""
from lib import PHONE, app, expect, finish_setup, no_overflow, run, shot, tab

COVER = "dialog.lock-cover"
TOGGLE = "input[name=appLock]"


def phone(page):
    return page.evaluate("window.__spendFake.lock.data()")


def away(page, seconds):
    page.evaluate("s => window.__spendFake.lock.away(s)", seconds)


def answer(page, value):
    page.evaluate("v => window.__spendFake.lock.answer(v)", value)


def scenarios(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        tab(page, "settings")
        page.locator("a[href='#settings/lock']").click()
        expect(page.locator(TOGGLE)).not_to_be_checked()
        expect(page.locator("select[name=lockTimeout]")).to_have_count(0)
        shot(page, "lock", "settings-off-da")

        # Cancelling the system prompt leaves it off.
        answer(page, "cancel")
        page.locator(TOGGLE).click()
        expect(page.locator("#toast")).to_contain_text("Ikke ændret")
        expect(page.locator(TOGGLE)).not_to_be_checked()
        answer(page, "ok")
        page.locator(TOGGLE).click()
        expect(page.locator(TOGGLE)).to_be_checked()
        expect(page.locator("select[name=lockTimeout]")).to_have_value("60")
        page.locator("select[name=lockTimeout]").select_option("300")
        page.wait_for_function("window.__spendFake.lock.data().timeout === 300")
        page.locator("input[name=secureScreen]").click()
        page.wait_for_function("window.__spendFake.lock.data().secureScreen")
        assert phone(page)["texts"]["title"] == "SpendVice er låst"
        shot(page, "lock", "settings-on-da")

        # Weakening the lock asks the phone too: cancelled, the page shows what still applies.
        answer(page, "cancel")
        page.locator("select[name=lockTimeout]").select_option("900")
        expect(page.locator("#toast")).to_contain_text("Ikke ændret")
        expect(page.locator("select[name=lockTimeout]")).to_have_value("300")
        prompts = phone(page)["prompts"]
        page.locator("input[name=secureScreen]").click()
        page.wait_for_function("n => window.__spendFake.lock.data().prompts === n", arg=prompts + 1)
        expect(page.locator("input[name=secureScreen]")).to_be_checked()
        assert phone(page)["timeout"] == 300 and phone(page)["secureScreen"]
        answer(page, "ok")

        # A short absence does not lock; a long one does.
        away(page, 60)
        expect(page.locator(COVER)).to_have_count(0)
        away(page, 301)
        expect(page.locator(COVER)).to_be_visible()

        # Escape does not close the cover, also not twice.
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
        expect(page.locator(COVER)).to_be_visible()
        shot(page, "lock", "cover-da", full=False)

        # A tile tap waits; a cancelled prompt leaves the lock screen.
        page.evaluate("window.__spendFake.quick.open('add')")
        page.wait_for_function("window.__spendFake.quick.data().link === null")
        expect(page.locator("input[name=amount]")).to_have_count(0)
        assert page.url.endswith("#settings/lock"), page.url
        answer(page, "cancel")
        page.locator(f"{COVER} button").click()
        expect(page.locator(COVER)).to_be_visible()
        answer(page, "ok")
        page.locator(f"{COVER} button").click()
        expect(page.locator(COVER)).to_have_count(0)
        expect(page.locator("input[name=amount]")).to_be_focused()
        page.locator("dialog .dialog-actions .btn").first.click()

        # A reminder's link waits the same way; a sheet that was open is still there.
        tab(page, "settings/lock")
        away(page, 301)
        page.evaluate("window.__spendFake.reminders.tap()")
        page.wait_for_function("window.__spendFake.reminders.data().link === null")
        assert page.url.endswith("#settings/lock"), page.url
        page.locator(f"{COVER} button").click()
        page.wait_for_function("document.body.dataset.route === 'subscriptions'")

        # A new process starts locked.
        page.reload()
        expect(page.locator(COVER)).to_be_visible()
        page.locator(f"{COVER} button").click()
        expect(page.locator(COVER)).to_have_count(0)

        # The screen lock is removed from the phone: the app lock turns itself off and says so.
        tab(page, "settings/lock")
        page.evaluate("window.__spendFake.lock.deviceSecure(false)")
        away(page, 301)
        expect(page.get_by_role("dialog")).to_contain_text("slået fra")
        expect(page.locator(COVER)).to_have_count(0)
        shot(page, "lock", "turned-off-da", full=False)
        page.get_by_role("dialog").locator("button").click()
        tab(page, "settings")
        tab(page, "settings/lock")
        expect(page.locator(TOGGLE)).to_be_disabled()
        expect(page.locator(".lock-unavailable")).to_be_visible()
        shot(page, "lock", "no-screen-lock-da")

    for scheme in ("light", "dark"):
        with app(browser, url, locale="en-GB", scheme=scheme) as (page, _):
            finish_setup(page)
            tab(page, "settings/lock")
            page.locator(TOGGLE).click()
            expect(page.locator(TOGGLE)).to_be_checked()
            shot(page, "lock", f"settings-{scheme}")
            page.set_viewport_size({"width": 320, "height": 640})
            no_overflow(page, "lock settings at 320px")
            shot(page, "lock", f"settings-320-{scheme}")
            away(page, 61)
            expect(page.locator(COVER)).to_be_visible()
            shot(page, "lock", f"cover-320-{scheme}", full=False)
            page.set_viewport_size(PHONE)


run(__file__, scenarios)
