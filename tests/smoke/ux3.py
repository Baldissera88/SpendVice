"""Last round of the accessibility review: focus after a redraw, the trip's add buttons, Home's empty
text, links to one setting, the announcement of new purchases and the dot on the Insights tab."""
from datetime import date, timedelta

from lib import PHONE, app, expect, finish_setup, no_overflow, notify, run, seed, shot, stored, tab

BANK = "com.example.bank"
ADD = "+ Tilføj køb"


def buy(n, day, merchant, home, category="dining", **extra):
    return {"id": f"p{n}", "at": f"{day}T12:00:00", "amount": home, "currency": "DKK", "home": home,
            "homeSource": "same", "merchant": merchant, "category": category, "catManual": False,
            "source": None, "pkgs": [], "note": "", "mergedFrom": [], "pending": False, **extra}


def trip():
    today = date.today()
    return {"id": "t", "name": "Testtur", "from": today.isoformat(), "to": (today + timedelta(days=3)).isoformat(),
            "currency": "THB", "dailyBudget": 500, "budget": None}


def watch(page, apps=(BANK,)):
    page.evaluate("async (apps) => (await import('./js/native.js')).Spend.setWatched({ packages: apps })", list(apps))


def restart(page):
    page.reload()
    page.wait_for_function("document.body.dataset.route")


def heading(page):
    return page.locator("main h1")


def focus(browser, url):
    with app(browser, url) as (page, _):
        # A step of the first run is a new page.
        page.locator(".onboarding > .btn.primary").click()
        expect(page.locator(".onboarding .eyebrow")).to_contain_text("2")
        expect(heading(page)).to_be_focused()
        restart(page)
        finish_setup(page)
        state = stored(page)
        today = date.today().isoformat()
        state["purchases"] = [buy(1, today, "Testbod", 40), buy(2, today, "Kiosk", 25, "groceries"),
                              buy(3, "2025-01-10", "Kiosk", 30, "groceries")]
        state["trips"] = [trip()]
        state["people"] = [{"id": "a", "name": "Prøve", "tripId": "t"}]
        seed(page, state)

        page.locator('.tabs a[href="#purchases"]').click()
        expect(heading(page)).to_be_focused()
        chip = page.locator(".filter-chip").nth(1)
        label = chip.inner_text()
        chip.focus()
        page.keyboard.press("Enter")
        expect(page.locator(".filter-chip[aria-pressed=true]")).to_have_text(label)
        expect(page.locator(".filter-chip[aria-pressed=true]")).to_be_focused()
        month = page.get_by_label("Måned", exact=True)
        month.focus()
        month.select_option("2025-01")
        expect(month).to_have_value("2025-01")
        expect(month).to_be_focused()

        page.locator('.tabs a[href="#insights"]').click()
        expect(heading(page)).to_be_focused()
        month = page.get_by_label("Måned", exact=True)
        month.focus()
        month.select_option("2025-01")
        expect(month).to_have_value("2025-01")
        expect(month).to_be_focused()

        # A redraw from a sync keeps what is half typed, in a field on the page and in an open sheet.
        watch(page)
        tab(page, "settings")
        budget = page.locator("input[name=monthBudget]")
        budget.fill("123")
        notify(page, BANK, "Eksempel Bank", "Køb 10,00", amount=10, merchant="Bod Et")
        page.wait_for_function("() => document.querySelector('.log') !== null")
        page.wait_for_load_state("networkidle")
        expect(budget).to_have_value("123")
        expect(budget).to_be_focused()

        tab(page, "home")
        page.get_by_role("button", name=ADD).click()
        amount = page.locator("dialog input[name=amount]")
        amount.fill("77")
        notify(page, BANK, "Eksempel Bank", "Køb 11,00", amount=11, merchant="Bod To")
        expect(page.locator("main")).to_contain_text("Bod To")
        expect(amount).to_have_value("77")
        expect(amount).to_be_focused()
        # What arrives behind a sheet is said inside it, where it is heard.
        expect(page.locator("dialog .ux-live")).to_contain_text("Bod To")

        restart(page)
        tab(page, "split/t")
        page.locator("button.purchase", has_text="Testbod").click()
        radio = page.locator("dialog input[name=method][value=shares]")
        radio.focus()
        page.keyboard.press("Space")
        expect(page.locator("dialog .sp-stepper").first).to_be_visible()
        expect(radio).to_be_focused()
        expect(radio).to_be_checked()

        # A companion added in the sheet: on to their row, in each way of splitting.
        for method, row, name in (("shares", ".sp-stepper button:last-child", "Anden"),
                                  ("equal", "input[type=checkbox]", "Tredje"),
                                  ("exact", "input.sp-exact", "Fjerde")):
            page.locator(f"dialog input[name=method][value={method}]").check()
            if not page.locator("dialog input[name=person]").is_visible():
                page.locator("dialog summary").click()
            page.locator("dialog input[name=person]").fill(name)
            page.locator("dialog input[name=person]").press("Enter")
            newest = page.locator("dialog .sp-row").last
            expect(newest).to_contain_text(name)
            expect(newest.locator(row)).to_be_focused()


def during_a_trip(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        state = stored(page)
        state["trips"] = [trip()]
        state["cash"] = {**state.get("cash", {}), "entries": [
            {"id": "c", "at": f"{date.today().isoformat()}T08:00:00", "amount": 1000, "currency": "THB",
             "cost": 213, "fee": 0, "source": "manual", "note": ""}]}
        seed(page, state)
        add = page.get_by_role("button", name=ADD)
        expect(add).to_have_count(1)
        expect(page.locator(".trip-now > .tv-head + .ux-add > button").first).to_have_text(ADD)
        expect(page.locator(".ux-add .cash-buy")).to_have_count(1)
        expect(page.locator(".trip-now .cash-buy")).to_have_count(1)
        tabs = page.locator("nav.tabs").bounding_box()["y"]
        for button in (add, page.locator(".ux-add .cash-buy")):
            box = button.bounding_box()
            assert box["y"] + box["height"] <= tabs, (box, tabs)
        shot(page, "ux3", "trip-home", full=False)
        page.set_viewport_size({"width": 320, "height": 700})
        no_overflow(page, "trip home at 320px")
        page.set_viewport_size(PHONE)
        add.click()
        expect(page.locator("dialog input[name=amount]")).to_be_focused()


def empty_home(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        empty = page.locator("main .empty p")
        manual = "Ingen køb endnu. Tryk på + Tilføj køb."
        automatic = "Ingen køb endnu. De dukker op her, når en af dine apps viser en betaling."
        watch(page)
        page.evaluate("window.__spendFake.setAccess(false)")
        restart(page)
        expect(empty).to_have_text(manual)
        # Nothing to show yet: no month line. The way to the cash page is there all the same.
        expect(page.locator("#month-total")).to_have_count(0)
        expect(page.locator("main a.cash-home")).to_have_count(1)
        shot(page, "ux3", "first-home")

        page.evaluate("window.__spendFake.setAccess(true)")
        restart(page)
        expect(empty).to_have_text(automatic)

        watch(page, [])
        restart(page)
        expect(empty).to_have_text(manual)

        state = stored(page)
        state["settings"]["consent"] = None
        seed(page, state)
        expect(empty).to_have_text(manual)

        state = stored(page)
        state["purchases"] = [buy(1, date.today().isoformat(), "Kiosk", 25)]
        seed(page, state)
        expect(page.locator("#month-total")).to_have_count(1)
        expect(page.locator("main a.cash-home")).to_have_count(1)


def warnings(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        page.set_viewport_size({"width": 390, "height": 600})
        watch(page)
        page.evaluate("window.__spendFake.setAccess(false)")
        restart(page)
        page.locator("main a.notice.warning").click()
        card = page.locator("#access")
        expect(card).to_be_focused()
        expect(card).to_be_in_viewport()

        page.evaluate("window.__spendFake.setAccess(true)")
        watch(page, [])
        tab(page, "home")
        restart(page)
        page.locator("main a.notice.warning").click()
        picker = page.locator("summary[data-key=apps]")
        expect(picker).to_be_focused()
        expect(picker).to_be_in_viewport()
        expect(page.locator("input[name=app-search]")).to_be_visible()

        # Asked for once: the gear leads to the top again.
        tab(page, "home")
        page.locator("header .gear").click()
        expect(heading(page)).to_be_focused()
        assert page.evaluate("window.scrollY") == 0


# Every text the arrivals region has held.
HEARD = """() => {
  window.__heard = [];
  const region = document.querySelector('.ux-arrived');
  new MutationObserver(() => { if (region.textContent) window.__heard.push(region.textContent); })
    .observe(region, { childList: true, characterData: true, subtree: true });
}"""


def arrivals(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        page.evaluate("window.__spendFake.setAccess(true)")
        watch(page)
        state = stored(page)
        state["purchases"] = [buy(1, "2025-01-10", "Gammel Kiosk", 30)]
        seed(page, state)
        region = page.locator("body > .ux-arrived")
        expect(region).to_have_attribute("aria-live", "polite")
        page.evaluate(HEARD)
        heard = lambda: [" ".join(x.split()) for x in page.evaluate("window.__heard")]

        notify(page, BANK, "Eksempel Bank", "Køb 12,00", amount=12, merchant="Bod Et")
        expect(region).to_have_text("Registreret: 12,00 kr., Bod Et")
        # Drawn again, nothing new to say.
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        page.evaluate("window.dispatchEvent(new Event('languagechange'))")
        page.wait_for_timeout(500)
        assert heard() == ["Registreret: 12,00 kr., Bod Et"], heard()
        notify(page, BANK, "Eksempel Bank", "Køb 13,00", amount=13, merchant="Bod To")
        expect(region).to_have_text("Registreret: 13,00 kr., Bod To")
        assert len(heard()) == 2, heard()

        # What arrived while another page was open is not announced on coming back.
        tab(page, "purchases")
        notify(page, BANK, "Eksempel Bank", "Køb 14,00", amount=14, merchant="Bod Tre")
        expect(page.locator("main")).to_contain_text("Bod Tre")
        tab(page, "home")
        page.wait_for_timeout(500)
        assert len(heard()) == 2, heard()


def insights_tab(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        link = page.locator('.tabs a[href="#insights"]')
        expect(link).not_to_have_attribute("aria-label", "Indsigt, ny ugentlig indsigt")
        state = stored(page)
        state["purchases"] = [buy(1, (date.today() - timedelta(days=7)).isoformat(), "Kiosk", 25)]
        seed(page, state)
        expect(link).to_have_attribute("data-dot", "")
        expect(page.get_by_role("link", name="Indsigt, ny ugentlig indsigt")).to_have_count(1)
        link.click()
        expect(link).not_to_have_attribute("data-dot", "")
        assert link.get_attribute("aria-label") is None


FIGURE = """(e) => {
    const range = document.createRange();
    range.selectNodeContents(e);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0);
    const box = e.closest('.slip').getBoundingClientRect();
    return { text: e.textContent, lines: new Set(rects.map((r) => Math.round(r.top))).size,
        out: Math.max(...rects.map((r) => Math.max(r.right - box.right, box.left - r.left))),
        size: parseFloat(getComputedStyle(e).fontSize) };
}"""


# As ux2.py scales text: every computed size times the factor, the container-sized figure measured again.
ZOOM = """(factor) => {
    const all = [...document.querySelectorAll('body, body *')].filter((e) => !(e instanceof SVGElement));
    const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
    all.forEach((e, i) => e.style.setProperty('font-size', `${sizes[i] * factor}px`, 'important'));
    const figure = document.querySelector('#today-total .hero-number');
    figure.style.removeProperty('font-size');
    const own = getComputedStyle(figure).fontSize;
    if (own !== getComputedStyle(figure.parentElement).fontSize)
        figure.style.setProperty('font-size', `${parseFloat(own) * factor}px`, 'important');
}"""


def home_figure_and_headings(browser, url):
    for amount, length in ((100, 10), (100_000, 14), (10_000_000, 17), (1_000_000_000, 20)):
        with app(browser, url) as (page, _):
            finish_setup(page)
            state = stored(page)
            state["settings"]["home"] = "DKK"
            state["purchases"] = [buy(1, date.today().isoformat(), "Kiosk", amount)]
            seed(page, state)
            for width in (320, 390):
                for factor in (1, 1.5, 2):
                    page.set_viewport_size({"width": width, "height": 844})
                    restart(page)
                    figure = page.locator("#today-total .hero-number")
                    expect(figure).to_be_visible()
                    if factor != 1:
                        page.evaluate(ZOOM, factor)
                    found = figure.evaluate(FIGURE)
                    where = f"{width}px at {factor:.0%}: {found}"
                    assert len(found["text"]) == length, where
                    assert found["lines"] == 1 and found["out"] <= 0.5 and found["size"] >= 14, where
                    if factor == 1:
                        no_overflow(page, where)

    with app(browser, url) as (page, _):
        finish_setup(page)
        tab(page, "settings")
        levels = page.locator("main :is(h1, h2, h3, h4):visible").evaluate_all(
            "all => all.map((e) => Number(e.tagName[1]))")
        assert levels[0] == 1 and all(b - a <= 1 for a, b in zip(levels, levels[1:])), levels
        groups = page.locator("main h2.group")
        expect(groups).to_have_count(4)
        style = groups.first.evaluate("""(e) => { const p = document.createElement('p'); p.className = 'group';
            p.textContent = e.textContent; e.after(p);
            const read = (n) => ['fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'marginTop',
                'marginBottom', 'marginLeft'].map((k) => getComputedStyle(n)[k]);
            const both = [read(e), read(p)]; p.remove(); return both; }""")
        assert style[0] == style[1], style


def redraws(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        tab(page, "settings")
        budget, fee = page.locator("input[name=monthBudget]"), page.locator("input[name=feePct]")
        budget.fill("4321")
        fee.focus()
        # A redraw from a sync keeps what is written and not saved, also away from the focus.
        page.evaluate("window.__old = document.querySelector('input[name=monthBudget]')")
        notify(page, BANK, "Eksempel Bank", "Du har betalt 45,00 kr. hos Bageri Prøve", amount=45, merchant="Bageri Prøve")
        page.wait_for_function("document.querySelector('input[name=monthBudget]') !== window.__old")
        expect(budget).to_have_value("4321")
        # Another time zone: drawn again at once, as "today" may be another day.
        tab(page, "home")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(300)
        page.evaluate("window.__old = document.getElementById('main').firstElementChild")
        session = page.context.new_cdp_session(page)
        session.send("Emulation.setTimezoneOverride", {"timezoneId": "Pacific/Auckland"})
        page.evaluate("dispatchEvent(new Event('online'))")
        page.wait_for_function("document.getElementById('main').firstElementChild !== window.__old")
        # "End before start" goes when either date is changed.
        tab(page, "trips")
        page.get_by_role("button", name="+ Ny rejse").first.click()
        page.locator("dialog input[name=name]").fill("Testtur")
        page.locator("dialog input[name=from]").fill("2026-06-10")
        page.locator("dialog input[name=to]").fill("2026-06-01")
        page.locator("dialog button[type=submit]").click()
        error = page.locator("dialog .ux-error")
        expect(error).to_be_visible()
        page.locator("dialog input[name=from]").fill("2026-05-01")
        expect(error).to_have_count(0)


def scenarios(browser, url):
    focus(browser, url)
    during_a_trip(browser, url)
    empty_home(browser, url)
    warnings(browser, url)
    arrivals(browser, url)
    insights_tab(browser, url)
    home_figure_and_headings(browser, url)
    redraws(browser, url)


run(__file__, scenarios)
