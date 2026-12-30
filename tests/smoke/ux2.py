"""Second round of the accessibility review: long figures, stepping through the charts, the bare
withdrawal in a statement, names of the taught words, the app list and headings."""
from datetime import datetime

from lib import PHONE, app, expect, finish_setup, no_overflow, notify, run, seed, stored, tab

# A Wednesday; the last full week is 8-14 June.
NOW = datetime(2026, 6, 17, 10, 0)

# As bigtext.py scales text: every computed size times the factor, container-sized ones measured again.
ZOOM = """(factor) => {
    const fitted = '.figure, .tv-big';
    const all = [...document.querySelectorAll('body, body *')].filter((e) => !(e instanceof SVGElement));
    const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
    all.forEach((e, i) => e.style.setProperty('font-size', `${sizes[i] * factor}px`, 'important'));
    for (const e of document.querySelectorAll(fitted)) {
        e.style.removeProperty('font-size');
        const own = getComputedStyle(e).fontSize;
        if (own !== getComputedStyle(e.parentElement).fontSize)
            e.style.setProperty('font-size', `${parseFloat(own) * factor}px`, 'important');
    }
}"""

FIGURE = """(e) => {
    const range = document.createRange();
    range.selectNodeContents(e);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0);
    const box = e.closest('.slip, .card').getBoundingClientRect();
    return { text: e.textContent, lines: new Set(rects.map((r) => Math.round(r.top))).size,
        out: Math.max(...rects.map((r) => Math.max(r.right - box.right, box.left - r.left))),
        size: parseFloat(getComputedStyle(e).fontSize) };
}"""


def buy(n, date, merchant, home, category="other", **extra):
    return {"id": f"p{n}", "at": f"{date}T12:00:00", "amount": home, "currency": "DKK", "home": home,
            "homeSource": "same", "merchant": merchant, "category": category, "catManual": False,
            "source": None, "pkgs": [], "note": "", "mergedFrom": [], "pending": False, **extra}


def start(page):
    page.clock.set_fixed_time(NOW)
    page.reload()
    page.wait_for_function("document.body.dataset.route")
    finish_setup(page)
    state = stored(page)
    state["settings"]["home"] = "DKK"
    return state


def trip(**extra):
    return {"id": "t", "name": "Testtur", "from": "2026-06-15", "to": "2026-06-19", "currency": "THB", **extra}


def long_figures(browser, url):
    for amount, length in ((100, 10), (100_000, 14), (10_000_000, 17), (1_000_000_000, 20)):
        with app(browser, url) as (page, _):
            state = start(page)
            state["purchases"] = [buy(i, date, "Streamly", amount, "subs")
                                  for i, date in enumerate(("2026-04-10", "2026-05-10", "2026-06-10"))]
            state["trips"] = [trip(dailyBudget=amount, budget=None)]
            seed(page, state)
            for route, selector in (("home", ".tv-big"), ("insights", "#week-total"), ("subscriptions", ".sub-total .figure")):
                for width in (320, 390):
                    for factor in (1, 1.5, 2):
                        page.set_viewport_size({"width": width, "height": 844})
                        tab(page, route)
                        page.reload()
                        page.wait_for_function("document.body.dataset.route")
                        figure = page.locator(selector)
                        expect(figure).to_be_visible()
                        if factor != 1:
                            page.evaluate(ZOOM, factor)
                        found = figure.evaluate(FIGURE)
                        where = f"{route} {found['text']!r} at {width}px, {factor:.0%}: {found}"
                        assert len(found["text"]) == length, where
                        assert found["lines"] == 1 and found["out"] <= 0.5, where
                        assert found["size"] >= 14, where


def charts(browser, url):
    with app(browser, url) as (page, _):
        state = start(page)
        state["purchases"] = [buy(1, "2026-06-15", "Testbod", 900, "dining"), buy(2, "2026-06-17", "Kiosk", 40),
                              buy(3, "2026-02-03", "Kiosk", 70)]
        state["trips"] = [trip(budget=1000, dailyBudget=None)]
        seed(page, state)
        page.locator(".tv-more > summary").click()
        readout = page.locator(".tv-readout")
        prev, following = (page.get_by_role("button", name=n) for n in ("Forrige dag", "Næste dag"))
        for button in (prev, following):
            box = button.bounding_box()
            assert box["width"] >= 44 and box["height"] >= 44, box
        expect(readout).to_contain_text("17. jun.")
        expect(following).to_be_disabled()
        prev.click()
        prev.click()
        expect(readout).to_contain_text("15. jun.")
        expect(readout).to_contain_text("over det oprindelige dagsgennemsnit")
        expect(readout).to_have_attribute("aria-live", "polite")
        expect(prev).to_be_disabled()
        expect(following).to_be_focused()
        page.locator(".tv-day").first.focus()
        page.keyboard.press("ArrowRight")
        expect(readout).to_contain_text("16. jun.")
        expect(page.locator(".tv-day").nth(1)).to_be_focused()
        expect(page.locator(".tv-chart")).to_contain_text("det oprindelige dagsgennemsnit (budgettet delt")
        no_overflow(page, "trip chart")

        tab(page, "year/2026")
        readout = page.locator(".year-readout")
        prev, following = (page.get_by_role("button", name=n) for n in ("Forrige måned", "Næste måned"))
        prev.click()
        expect(readout).to_contain_text("maj 2026")
        page.locator(".year-month").nth(1).focus()
        page.keyboard.press("Enter")
        page.keyboard.press("ArrowLeft")
        expect(readout).to_contain_text("januar 2026")
        expect(page.locator(".year-month").first).to_be_focused()
        expect(prev).to_be_disabled()
        for _ in range(11):
            following.click()
        expect(readout).to_contain_text("december 2026")
        expect(following).to_be_disabled()
        page.set_viewport_size({"width": 320, "height": 700})
        no_overflow(page, "year chart at 320px")


def small_shares(browser, url):
    with app(browser, url) as (page, _):
        state = start(page)
        state["purchases"] = [buy(1, "2026-06-09", "Kiosk", 1000, "groceries"), buy(2, "2026-06-09", "Kiosk", 1, "fun"),
                              # 0,03 kr. under the reference rate: too little to tell.
                              buy(3, "2026-06-10", "Godisboden", 133.30, "dining", amount=200, currency="SEK",
                                  homeSource="bank")]
        seed(page, state)
        # Only once the day's rate is here is there a fee to leave out; drawn again after that.
        page.wait_for_function("""async () => {
            const { feesPaid } = await import('./js/insights.js');
            const state = await new Promise((res) => { const r = indexedDB.open('spendvice'); r.onsuccess = () => {
                const g = r.result.transaction('kv').objectStore('kv').get('state'); g.onsuccess = () => res(g.result); }; });
            const fees = feesPaid(state.purchases, state);
            return fees.count === 1 && fees.fee !== 0 && Math.abs(fees.pct) < 0.005;
        }""")
        page.reload()
        page.wait_for_function("document.body.dataset.route")
        tab(page, "insights")
        expect(page.locator(".facts")).to_be_visible()
        expect(page.locator(".facts")).not_to_contain_text("ECB")
        page.get_by_label("Måned", exact=True).select_option("2026-06")
        expect(page.locator(".breakdown li").last).to_contain_text("<1")


def bare_withdrawal(browser, url):
    with app(browser, url) as (page, _):
        start(page)
        tab(page, "settings/import")
        page.locator("input[name=statement]").set_input_files(files=[{
            "name": "konto.csv", "mimeType": "text/csv",
            "buffer": "Dato;Tekst;Beløb\n12-06-2026;Hævning 1234;-500,00\n11-06-2026;Kiosk Exempel;-20,00\n".encode()}])
        counts = page.locator(".imp-counts")
        expect(counts).to_contain_text("2 nye")
        page.evaluate("document.querySelectorAll('main details').forEach((d) => { d.open = true; })")
        button = page.locator("button[data-cash]")
        expect(button).to_have_count(1)
        expect(button).to_have_text("Det var kontanter")
        button.click()
        expect(counts).to_contain_text("1 nye")
        expect(page.locator(".imp-cash")).to_contain_text("Hævning")
        # And back again.
        page.locator(".imp-cash button[data-purchase]").click()
        expect(counts).to_contain_text("2 nye")
        page.evaluate("document.querySelectorAll('main details').forEach((d) => { d.open = true; })")
        page.locator("button[data-cash]").click()
        page.locator("button[name=save]").click()
        expect(page.locator(".imp-done")).to_be_visible()
        state = stored(page)
        assert [p["merchant"] for p in state["purchases"]] == ["Kiosk Exempel"], state["purchases"]
        assert [(e["amount"], e["source"]) for e in state["cash"]["entries"]] == [(500, "import")], state["cash"]
        # The same statement once more: the money is in the wallet, and is not offered as spending.
        page.locator("input[name=statement]").set_input_files(files=[{
            "name": "konto.csv", "mimeType": "text/csv",
            "buffer": "Dato;Tekst;Beløb\n12-06-2026;Hævning 1234;-500,00\n11-06-2026;Kiosk Exempel;-20,00\n".encode()}])
        expect(counts).to_contain_text("0 nye")
        page.locator("button[name=save]").click()
        expect(page.locator(".imp-done")).to_be_visible()
        again = stored(page)
        assert [p["merchant"] for p in again["purchases"]] == ["Kiosk Exempel"], again["purchases"]
        assert [e["amount"] for e in again["cash"]["entries"]] == [500], again["cash"]


def names_and_headings(browser, url):
    with app(browser, url) as (page, _):
        state = start(page)
        state["goals"] = [{"id": "g", "kind": "total", "category": None, "period": "month", "limit": 900,
                           "from": "2026-06-01", "note": ""}]
        seed(page, state)
        tab(page, "goals")
        expect(page.locator(".goal h2")).to_have_text("Alt forbrug")

        page.evaluate("window.__spendFake.setAccess(true)")
        page.evaluate("(async () => (await import('./js/native.js')).Spend.setWatched({ packages: ['com.example.bank'] }))()")
        notify(page, "com.example.bank", "Eksempel Bank", "Köp 129,00 kr Mataffären, kort *1234")
        tab(page, "settings")
        page.locator("section.card:has(ul.log) details summary").click()
        page.locator("a.teach-link").click()
        expect(page.get_by_role("button", name="129,00, beløbet", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="kr, beløbets valuta", exact=True)).to_be_visible()
        page.get_by_role("button", name="Mataffären", exact=True).click()
        expect(page.get_by_role("button", name="Mataffären, del af butikkens navn", exact=True)).to_be_visible()


def app_list(browser, url):
    with app(browser, url) as (page, _):
        page.locator(".onboarding > .btn.primary").click()
        page.locator(".onboarding > .btn.primary").click()
        rows = page.locator(".onboarding .stack .choice")
        expect(rows.first).to_be_visible()
        expect(page.locator(".onboarding .choice small")).to_have_count(0)
        assert page.locator(".onboarding .stack").evaluate("e => getComputedStyle(e).overflowY") == "visible"
        expect(page.locator("h3:visible")).to_have_count(0)
        twice = page.evaluate("""async () => {
            const { appPicker } = await import('./js/views/common.js');
            const node = appPicker([{ pkg: 'com.example.one', label: 'Bank' }, { pkg: 'com.example.two', label: 'Bank' },
                { pkg: 'com.example.three', label: 'Kiosk' }], new Set());
            return [...node.querySelectorAll('.choice')].map((row) => row.textContent);
        }""")
        assert sorted(twice) == ["Bankcom.example.one", "Bankcom.example.two", "Kiosk"], twice
        page.set_viewport_size(PHONE)


def scenarios(browser, url):
    long_figures(browser, url)
    charts(browser, url)
    small_shares(browser, url)
    bare_withdrawal(browser, url)
    names_and_headings(browser, url)
    app_list(browser, url)


run(__file__, scenarios)
