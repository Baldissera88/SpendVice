"""Every language at the narrowest phone width: nothing sticks out, and no text key shows
instead of a text. Saves tests/shots/languages-<language>.png of the home page.
"""
from datetime import date, timedelta

from lib import app, expect, no_overflow, run, seed, shot, stored, tab

LOCALES = {"en": "en-GB", "da": "da-DK", "sv": "sv-SE", "nb": "nb-NO", "de": "de-DE", "es": "es-ES",
           "fr": "fr-FR", "zh": "zh-CN"}

# Text keys of the app's own namespaces on screen or in a label read out.
RAW_KEYS = """async () => {
  const { DICTS } = await import('./js/i18n/index.js');
  const spaces = [...new Set(Object.keys(DICTS.en).map((key) => key.split('.')[0]))];
  const key = new RegExp(`(?:${spaces.join('|')})\\\\.[a-z][A-Za-z0-9_]*(?:\\\\.[A-Za-z0-9_]+)*`, 'g');
  const said = [...document.querySelectorAll('[aria-label], [placeholder]')]
    .map((node) => `${node.getAttribute('aria-label') ?? ''} ${node.getAttribute('placeholder') ?? ''}`);
  return [document.body.innerText, ...said].join('\\n').match(key) ?? [];
}"""

# Buttons, links and headings whose text is wider than their box.
CLIPPED = """() => [...document.querySelectorAll('button, a, h1, h2, h3, dt, dd, summary, label, select + *, .tabs span')]
  .filter((node) => node.clientWidth > 1 && node.scrollWidth > node.clientWidth + 1 && !node.closest('.scrolling'))
  .map((node) => `${node.tagName} ${node.textContent.trim().slice(0, 60)}`)"""


def check(page, where):
    no_overflow(page, where)
    assert not (keys := page.evaluate(RAW_KEYS)), f"raw keys on {where}: {keys}"
    assert not (cut := page.evaluate(CLIPPED)), f"text does not fit on {where}: {cut}"


def filled(state, home):
    """A running trip, split with someone, and a few months of purchases."""
    today = date.today()
    day = lambda back: (today - timedelta(days=back)).isoformat()

    def buy(n, back, merchant, amount, category):
        return {"id": f"p{n}", "at": f"{day(back)}T12:00:00.000Z", "amount": amount, "currency": home, "home": amount,
                "homeSource": "same", "merchant": merchant, "category": category}

    state["purchases"] = [
        buy(1, 0, "Corner Deli", 42.5, "dining"), buy(2, 1, "Hotel Eksempel", 1890, "travel"),
        buy(3, 8, "Supermarket Eksempel", 312.4, "groceries"), buy(4, 9, "Night Market", 75, "other"),
        buy(5, 3, "Streamly Subscription", 99, "subs"), buy(6, 34, "Streamly Subscription", 89, "subs"),
        buy(7, 64, "Streamly Subscription", 89, "subs"),
    ]
    state["trips"] = [{"id": "t1", "name": "Sample Trip", "from": day(2), "to": day(-4), "budget": 5000},
                      {"id": "t2", "name": "Next Trip", "from": day(-9), "to": day(-12)}]
    state["people"] = [{"id": "a", "name": "Alex", "tripId": "t1"}]
    state["splits"] = {"p1": {"tripId": "t1", "payer": "a", "method": "shares", "parts": {"me": 1, "a": 1}, "items": []}}
    state["settings"]["monthBudget"] = 8000
    return state


def one_language(browser, url, code, locale):
    with app(browser, url, locale=locale) as (page, _):
        page.set_viewport_size({"width": 320, "height": 700})
        for step in (1, 2, 3):
            expect(page.locator(".onboarding .eyebrow")).to_contain_text(str(step))
            check(page, f"{code} setup {step}")
            page.locator(".onboarding > :is(.btn.primary, .ux-finish)").click()
        page.wait_for_function("document.body.dataset.route === 'home'")
        assert page.evaluate("document.documentElement.lang").startswith(code)
        state = stored(page)
        seed(page, filled(state, state["settings"]["home"]))
        for route in ("home", "purchases", "insights", "settings", "trips", "subscriptions", "split/t1", "pro"):
            tab(page, route)
            # Folded parts count too.
            page.evaluate("document.querySelectorAll('main details').forEach((d) => { d.open = true; })")
            check(page, f"{code} {route}")
            if route == "home":
                shot(page, "languages", code)


def scenarios(browser, url):
    for code, locale in LOCALES.items():
        one_language(browser, url, code, locale)


if __name__ == "__main__":
    run(__file__, scenarios)
