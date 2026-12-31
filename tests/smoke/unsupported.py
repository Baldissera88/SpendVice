"""An old Android System WebView: instead of a blank or half drawn app, a page says what to do."""
from lib import PHONE, SHOTS, app, expect, finish_setup, no_overflow, run, stand_in

# The app cannot start without these.
MISSING = {
    "hasOwn": "delete Object.hasOwn",
    "structuredClone": "delete window.structuredClone",
    "findLastIndex": "delete Array.prototype.findLastIndex",
    "at": "delete Array.prototype.at",
}
# It does without these.
OPTIONAL = {
    "has": "const s = CSS.supports.bind(CSS); CSS.supports = (...a) => !String(a[0]).includes(':has') && s(...a)",
    "container": "const s = CSS.supports.bind(CSS); CSS.supports = (...a) => !String(a[0]).includes('container') && s(...a)",
    "timeout": "delete AbortSignal.timeout",
}
TITLES = {
    "da-DK": ("da", "SpendVice kræver en opdatering"), "en-GB": ("en", "SpendVice needs an update"),
    "sv-SE": ("sv", "SpendVice behöver en uppdatering"), "nb-NO": ("nb", "SpendVice trenger en oppdatering"),
    "de-DE": ("de", "SpendVice braucht ein Update"), "es-ES": ("es", "SpendVice necesita una actualización"),
    "fr-FR": ("fr", "SpendVice a besoin d’une mise à jour"), "zh-CN": ("zh", "SpendVice 需要更新"),
    "it-IT": ("en", "SpendVice needs an update"),
}


def old_webview(browser, url, locale, remove, scripts=True):
    context = browser.new_context(viewport=PHONE, locale=locale, java_script_enabled=scripts)
    stand_in(context)
    context.add_init_script({**MISSING, **OPTIONAL}[remove])
    page = context.new_page()
    seen, outside = [], []
    page.on("console", lambda m: m.type == "error" and seen.append(m.text))
    page.on("request", lambda r: r.url.startswith((url, "data:")) or outside.append(r.url))
    # With scripts off nothing sends the reader here; the page is opened as Capacitor opens it.
    page.goto(url if scripts else url + "unsupported.html")
    page.wait_for_url(url + "unsupported.html")
    page.wait_for_load_state("load")
    return context, page, seen, outside


def shown(browser, url):
    for locale, (lang, title) in TITLES.items():
        context, page, seen, outside = old_webview(browser, url, locale, "hasOwn")
        expect(page.locator("h1")).to_have_text(title)
        expect(page.locator("html")).to_have_attribute("lang", lang)
        expect(page.locator("body")).to_contain_text("Android System WebView")
        expect(page.locator("body")).to_contain_text("Google Play")
        expect(page.locator("a")).to_have_attribute("href", "index.html")
        # The stylesheet was let in by the policy.
        expect(page.locator("body")).to_have_css("padding-left", "24px")
        no_overflow(page, f"unsupported {locale}")
        if lang in ("da", "de"):
            SHOTS.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(SHOTS / f"unsupported-{lang}.png"))
        assert not outside and not [e for e in seen if "Security Policy" in e], (seen, outside)
        context.close()


def every_feature(browser, url):
    for name in MISSING:
        context, page, _, _ = old_webview(browser, url, "da-DK", name)
        expect(page.locator("h1")).to_have_text(TITLES["da-DK"][1])
        context.close()


def without_scripts(browser, url):
    context, page, _, _ = old_webview(browser, url, "da-DK", "hasOwn", scripts=False)
    expect(page.locator("h1")).to_have_text("SpendVice needs an update")
    context.close()


def does_without(browser, url):
    for name, script in OPTIONAL.items():
        with app(browser, url) as (page, asked):
            page.add_init_script(script)
            page.reload()
            page.wait_for_function("document.body.dataset.route")
            finish_setup(page)
            assert page.url.split("#")[0] == url, (name, page.url)
            if name == "timeout":
                assert page.evaluate("!AbortSignal.timeout")
                got = page.evaluate("""async () => {
                    const { ensureRates } = await import('./js/rates.js');
                    const cache = {};
                    await ensureRates(cache, 'DKK', ['2026-01-15']);
                    return cache.DKK?.['2026-01-15']?.EUR;
                }""")
                assert got and any("2026-01-15" in u for u in asked), (got, asked)


def try_again(browser, url):
    """Shown after a load error on a WebView that is new enough, the link leads back into the app."""
    with app(browser, url) as (page, _):
        page.goto(url + "unsupported.html")
        page.get_by_role("link", name="Prøv igen").click()
        page.wait_for_function("document.body.dataset.route")
        expect(page.locator(".onboarding")).to_be_visible()


def present(browser, url):
    with app(browser, url) as (page, _):
        expect(page.locator(".onboarding")).to_be_visible()
        assert page.url.split("#")[0] == url, page.url


def scenarios(browser, url):
    shown(browser, url)
    every_feature(browser, url)
    without_scripts(browser, url)
    present(browser, url)
    does_without(browser, url)
    try_again(browser, url)


run(__file__, scenarios)
