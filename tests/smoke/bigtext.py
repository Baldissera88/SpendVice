"""Large system text (150 % and 200 %): names keep whole words' worth of room, amounts stay in one
piece and nothing leaves the screen."""
from datetime import date, datetime, timedelta

from lib import app, expect, finish_setup, no_overflow, run, seed, shot, stored, tab

TODAY = date.today()

# Text that names something; it may wrap, but not into a column a few letters wide.
NAMES = [".what strong", ".sub-main strong", ".compare li > :first-child", ".breakdown .name",
         ".top-categories li > :first-child", ".year-name", ".kv dt", ".sp-who", ".fact-label", ".tv-tile span"]
# Figures that stand on one line.
AMOUNTS = [".sum strong", ".sub-cost strong", ".compare li .numbers", ".year-figure strong", ".hero-number",
           ".figure", ".tv-big", ".tv-result", ".tv-chip", ".tv-tile strong", ".goal-spent", ".slip-row strong",
           ".kv dd"]
# These may wrap between their parts, but never inside a number or a word.
UNBROKEN = [".breakdown strong", ".tabs a span"]
# Sized from the room they have (container queries), so they are measured again after scaling.
FITTED = ".hero-number, .figure, .tv-big, .tv-result, .goal-spent, .tv-tile strong, .slip-row strong, .tabs a span"

# As Android's WebView does it: every computed font size times the factor.
ZOOM = """([factor, fitted]) => {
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

MEASURE = """([names, amounts, unbroken]) => {
    const faults = [], seen = [];
    const visible = (e) => e.checkVisibility() && e.getBoundingClientRect().width > 1;
    const textNodes = (e) => {
        const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), found = [];
        while (walker.nextNode()) if (walker.currentNode.textContent.trim()) found.push(walker.currentNode);
        return found;
    };
    const rects = (node, from, to) => {
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, to);
        return [...range.getClientRects()].filter((r) => r.width > 0);
    };
    const lines = (list) => new Set(list.map((r) => Math.round(r.top))).size;
    const each = (selector, check) => {
        for (const e of document.querySelectorAll(selector)) {
            if (!visible(e) || !e.textContent.trim()) continue;
            seen.push(selector);
            const fault = check(e);
            if (fault) faults.push(`${selector} "${e.textContent.trim().slice(0, 40)}": ${fault}`);
        }
    };
    const outside = (e) => {
        const box = (e.parentElement.closest('.slip, .card, .tv-tile, .tabs a, dialog, main') || document.body).getBoundingClientRect();
        const over = textNodes(e).flatMap((n) => rects(n, 0, n.length))
            .some((r) => r.right > box.right + 1 || r.left < box.left - 1);
        return over ? 'runs out of its box' : '';
    };
    for (const selector of names) each(selector, (e) => {
        const em = parseFloat(getComputedStyle(e).fontSize), width = e.getBoundingClientRect().width;
        // Five characters are about two and a half ems.
        return e.textContent.trim().length > 5 && width < 2.5 * em ? `only ${Math.round(width)}px wide` : '';
    });
    for (const selector of amounts) each(selector, (e) => {
        const broken = textNodes(e).some((n) => lines(rects(n, 0, n.length)) > 1);
        return broken ? 'on more than one line' : outside(e);
    });
    for (const selector of unbroken) each(selector, (e) => {
        // A plain space is a place to break; a non-breaking one holds a number together.
        for (const n of textNodes(e))
            for (const part of n.textContent.matchAll(/[^ ]+/g))
                if (lines(rects(n, part.index, part.index + part[0].length)) > 1) return `"${part[0]}" is split`;
        return outside(e);
    });
    return { faults, seen: [...new Set(seen)] };
}"""


def day(back):
    return (TODAY - timedelta(days=back)).isoformat()


def rows():
    made = []

    def add(back, merchant, home, category="other", **extra):
        made.append({"id": f"p{len(made)}", "at": f"{day(back)}T12:00:00", "amount": home, "currency": "DKK",
                     "home": home, "homeSource": "same", "merchant": merchant, "category": category,
                     "catManual": False, "source": None, "pkgs": [], "note": "", "mergedFrom": [],
                     "pending": False, **extra})

    for month in range(4):
        add(month * 30 + 4, "Streamly Abonnement", 99, "subs")
    for back in (8, 9, 10, 20):
        add(back, "Supermarked Eksempel", 412.5, "groceries")
    add(0, "Den Lange Restaurant og Vinbar ved Havnepromenaden", 12874.5, "dining")
    add(0, "Kiosk Eksempel", 45, "shopping")
    add(1, "Hotel Eksempel Bangkok", 98750.75, "travel", amount=464130, currency="THB", homeSource="bank")
    add(2, "Lampehuset Eksempel", 349, "shopping")
    return made


def fill(page):
    state = stored(page)
    state["purchases"] = rows()
    state["trips"] = [{"id": "t1", "name": "Thailand med hele familien", "from": day(3), "to": day(-9),
                       "budget": 150000, "dailyBudget": None, "currency": "THB"}]
    state["rates"] = {"DKK": {day(back): {"THB": 4.7} for back in range(0, 140)}}
    state["goals"] = [{"id": "g1", "kind": "total", "category": None, "period": "month", "limit": 90000,
                       "from": day(120), "note": ""}]
    state["cash"] = {"entries": [
        {"id": "c1", "at": f"{day(3)}T12:00:00", "amount": 20000, "currency": "THB", "home": 4350,
         "homeSource": "bank", "source": "atm", "tripId": "t1", "note": "", "fee": 47, "place": "ATM Eksempel"}]}
    state["splits"] = {}
    state["people"] = []
    state["settings"].update({"home": "DKK", "monthBudget": 8000})
    seed(page, state)


def open_split(page):
    """The split editor of one purchase, with a companion to share it with."""
    page.locator("main input[type=text]").first.fill("Alexandra Eksempel")
    page.locator("main input[type=text]").first.press("Enter")
    page.locator("main .purchases .purchase").first.click()
    expect(page.locator("dialog .sp-who").first).to_be_visible()


def scenarios(browser, url):
    routes = ["home", "purchases", "trips", "insights", "subscriptions", "cash", "goals",
              f"year/{TODAY.year}", "split/t1"]
    for factor in (1.5, 2):
        with app(browser, url) as (page, _):
            finish_setup(page)
            fill(page)
            seen, faults = set(), []
            for route in routes:
                tab(page, route)
                page.reload()  # Drops the sizes set on the page before.
                page.wait_for_function("document.body.dataset.route")
                expect(page.locator("main h1, main .slip, main .card").first).to_be_visible()
                page.evaluate("document.querySelectorAll('main details').forEach((d) => { d.open = true; })")
                if route.startswith("split"):
                    open_split(page)
                page.evaluate(ZOOM, [factor, FITTED])
                found = page.evaluate(MEASURE, [NAMES, AMOUNTS, UNBROKEN])
                seen.update(found["seen"])
                faults += [f"{route}: {fault}" for fault in found["faults"]]
                no_overflow(page, f"{route} at {factor:.0%}")
                if route in ("home", "purchases"):
                    shot(page, "bigtext", f"{route}-{int(factor * 100)}")
            assert not faults, f"at {factor:.0%}:\n" + "\n".join(faults)
            missing = set(NAMES + AMOUNTS + UNBROKEN) - seen
            assert not missing, f"nothing on screen matched: {sorted(missing)}"


    # The tab names whole, at 320 px and twice the text size, in every language.
    cut_by_language = []
    for locale in ("en-GB", "da-DK", "sv-SE", "nb-NO", "de-DE", "es-ES", "fr-FR", "zh-CN"):
        with app(browser, url, locale=locale) as (page, _):
            finish_setup(page)
            page.set_viewport_size({"width": 320, "height": 700})
            page.evaluate(ZOOM, [2, ".tabs a span"])
            cut = page.evaluate("""() => [...document.querySelectorAll('.tabs a span')]
                .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)
                .map((e) => `${e.textContent} ${e.scrollWidth}x${e.scrollHeight} in ${e.clientWidth}x${e.clientHeight}`)""")
            cut_by_language += [f"{locale}: {name}" for name in cut]

    assert not cut_by_language, f"tab names cut at 200 %: {cut_by_language}"


run(__file__, scenarios)
