"""Notification access given in Android's settings without the app hearing of the return: the pages
that say it is missing find out by themselves, without disturbing what is being typed."""
from lib import app, expect, finish_setup, run, tab

COUNT = """() => {
  window.__draws = 0;
  new MutationObserver(() => window.__draws++).observe(document.getElementById('main'), { childList: true });
}"""


def set_access(page, value):
    page.evaluate("v => window.__spendFake.setAccess(v)", value)


def step_three(browser, url):
    with app(browser, url) as (page, _):
        page.locator(".onboarding > .btn.primary").click()
        page.locator(".onboarding > .btn.primary").click()
        state = page.locator(".onboarding .state")
        expect(state).to_have_class("state off")
        search = page.locator("input[name=app-search]")
        search.fill("Wall")
        search.evaluate("n => n.setSelectionRange(2, 2)")

        # Nothing changed: nothing is drawn again.
        page.evaluate(COUNT)
        page.wait_for_timeout(4500)
        assert page.evaluate("window.__draws") == 0
        expect(search).to_be_focused()

        set_access(page, True)
        expect(state).to_have_class("state on", timeout=3000)
        expect(search).to_be_focused()
        expect(search).to_have_value("Wall")
        assert search.evaluate("n => n.selectionStart") == 2

        # Once it is given, the phone is not asked again.
        page.wait_for_timeout(500)
        draws = page.evaluate("window.__draws")
        set_access(page, False)
        page.wait_for_timeout(4500)
        assert page.evaluate("window.__draws") == draws
        expect(state).to_have_class("state on")
        # A focus or pageshow is enough to notice that it was taken back.
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(state).to_have_class("state off", timeout=3000)


def home_and_settings(browser, url):
    with app(browser, url) as (page, _):
        page.locator(".onboarding > .btn.primary").click()
        page.locator(".onboarding > .btn.primary").click()
        page.locator(".onboarding > .ux-finish").click()
        page.wait_for_function("document.body.dataset.route === 'home'")
        warning = page.locator('.notice.warning[href="#settings"]')
        expect(warning).to_be_visible()
        set_access(page, True)
        # No visibility event: the page finds out by itself.
        expect(warning).to_have_count(0, timeout=3000)

        set_access(page, False)
        page.evaluate("window.dispatchEvent(new Event('pageshow'))")
        tab(page, "settings")
        state = page.locator("#access .state")
        expect(state).to_have_class("state off", timeout=3000)
        set_access(page, True)
        expect(state).to_have_class("state on", timeout=3000)


def scenarios(browser, url):
    step_three(browser, url)
    home_and_settings(browser, url)


run(__file__, scenarios)
