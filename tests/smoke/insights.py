"""Weekly insight, month chart and subscriptions, with a fixed clock and seeded history."""
import re
from datetime import datetime

from lib import PHONE, app, expect, finish_setup, no_overflow, run, seed, shot, stored, tab

# A Wednesday: the last full week is 8-14 June.
NOW = datetime(2026, 6, 17, 10, 0)


def buy(n, date, merchant, home, category="other", **extra):
    return {"id": f"p{n}", "at": f"{date}T12:00:00", "amount": home, "currency": "DKK", "home": home,
            "homeSource": "same", "merchant": merchant, "category": category, "catManual": False,
            "source": None, "pkgs": [], "note": "", "mergedFrom": [], "pending": False, **extra}


def history():
    rows = []

    def add(dates, merchant, price, category="other", **extra):
        for date in dates:
            rows.append((date, merchant, price, category, extra))

    add(["2026-01-03", "2026-02-03", "2026-03-03", "2026-04-03", "2026-05-03"], "Streamly", 99)
    add(["2026-06-03"], "Streamly", 129)
    add(["2026-04-10", "2026-05-10", "2026-06-10"], "Cloudbox", 25)
    add(["2025-06-10", "2026-06-10"], "Domain House Abonnement", 120)
    add(["2026-01-15", "2026-02-15", "2026-03-15"], "Gazette Eksempel", 149)
    for i, date in enumerate(["2026-01-09", "2026-02-13", "2026-03-20", "2026-04-17", "2026-05-12", "2026-05-20",
                              "2026-05-27", "2026-06-02", "2026-06-05"]):
        rows.append((date, "Netto Eksempel", 420 + i * 37, "groceries", {}))
    add(["2026-05-13", "2026-05-22", "2026-05-29", "2026-06-04"], "Trattoria Eksempel", 385, "dining")
    add(["2026-06-08", "2026-06-09", "2026-06-11"], "Corner Coffee", 42, "dining")
    add(["2026-06-09"], "Netto Eksempel", 512.5, "groceries")
    add(["2026-06-12"], "Trattoria Eksempel", 298, "dining")
    add(["2026-06-13"], "Godisboden Exempel", 138.4, "groceries", amount=200, currency="SEK", homeSource="bank")
    add(["2026-06-15"], "Netto Eksempel", 230, "groceries")
    return [buy(n, date, merchant, home, category, **extra)
            for n, (date, merchant, home, category, extra) in enumerate(rows)]


def open_app(page, scheme="light", **settings):
    page.clock.set_fixed_time(NOW)
    page.reload()
    page.wait_for_function("document.body.dataset.route")
    finish_setup(page)
    state = stored(page)
    state["purchases"] = history()
    # The seeded amounts are kroner, whatever the device would suggest.
    state["settings"].update({"home": "DKK", **settings})
    seed(page, state)


def money(text):
    """Matches an amount whatever kind of space the formatter used."""
    return re.compile(re.escape(text).replace(r"\ ", r"\s"))


def insight_and_subscriptions(browser, url):
    with app(browser, url) as (page, _):
        open_app(page)
        dot = page.locator('.tabs a[href="#insights"][data-dot]')
        expect(dot).to_have_count(1)
        tab(page, "insights")
        expect(dot).to_have_count(0)
        assert stored(page)["insights"]["lastSeenWeek"] == "2026-06-08"

        week = page.locator(".week")
        # 25 + 120 + 3*42 + 512.50 + 298 + 138.40
        expect(page.locator("#week-total")).to_have_text(money("1.219,90 kr."))
        expect(week.locator(".headline")).to_have_text(
            re.compile(r"Du brugte 36\s% mindre end ugen før, især takket være dagligvarer\."))
        expect(week.locator(".compare li").first).to_contain_text(money("1.909,00 kr."))
        expect(week.locator(".facts")).to_contain_text("Netto Eksempel")
        expect(week.locator(".facts")).to_contain_text("Corner Coffee")
        expect(week.locator(".facts li", has_text="Dage uden køb")).to_contain_text("1")
        # 138.40 paid, 200 SEK at 1.5 per krone is 133.33.
        expect(week.locator(".facts li", has_text="valutatillæg")).to_contain_text(money("5,07 kr."))
        expect(page.locator('a[href="#subscriptions"]')).to_contain_text(money("3 aktive · 164,00 kr. om måneden"))

        expect(page.locator(".trend .column")).to_have_count(6)
        expect(page.locator(".trend .column.selected .month")).to_have_text(re.compile("jun"))
        page.locator(".trend .column").nth(3).click()
        expect(page.get_by_label("Måned", exact=True)).to_have_value("2026-04")
        expect(page.locator(".trend .column.selected .value")).to_be_visible()
        page.get_by_label("Måned", exact=True).select_option("2026-06")

        tab(page, "subscriptions")
        total = page.locator(".sub-total")
        # 129*12 + 25*12 + 120
        expect(total.locator(".figure")).to_have_text(money("164,00 kr."))
        expect(total).to_contain_text(money("1.968,00 kr. om året"))
        rows = page.locator(".sub")
        expect(rows).to_have_count(4)
        streamly = rows.filter(has_text="Streamly")
        expect(streamly).to_contain_text("næste 3. jul.")
        expect(streamly).to_contain_text(re.compile(r"Steget 30\s%"))
        expect(rows.last).to_contain_text("Gazette Eksempel")
        expect(rows.last).to_contain_text("sidst trukket 15. mar.")
        expect(page.locator("main")).not_to_contain_text("Trattoria")
        assert {p["category"] for p in stored(page)["purchases"] if p["merchant"] == "Streamly"} == {"subs"}

        streamly.locator("summary").click()
        expect(streamly).to_contain_text(money("fra 99,00 kr. til 129,00 kr."))
        shot(page, "insights", "subscription-open")
        streamly.get_by_role("button", name="Ikke et abonnement").click()
        expect(rows).to_have_count(3)
        state = stored(page)
        assert state["subscriptions"]["ignored"] == ["streamly"]
        assert {p["category"] for p in state["purchases"] if p["merchant"] == "Streamly"} == {"other"}
        page.get_by_text("1 butik, du har valgt fra").click()
        page.get_by_role("button", name="Tæl med igen: Streamly").click()
        expect(rows).to_have_count(4)

        # Mark a purchase by hand from the edit sheet.
        tab(page, "purchases")
        page.get_by_role("button", name=re.compile("Godisboden")).click()
        page.get_by_text("Markér som abonnement").click()
        page.get_by_label("Hvor tit bliver det trukket?").select_option("quarterly")
        shot(page, "insights", "edit-mark", full=False)
        page.get_by_role("button", name="Det er et abonnement").click()
        expect(page.locator("dialog")).to_have_count(0)
        tab(page, "subscriptions")
        expect(rows).to_have_count(5)
        expect(rows.filter(has_text="Godisboden")).to_contain_text("Hvert kvartal")


def looks(browser, url):
    for locale, scheme in (("da-DK", "light"), ("da-DK", "dark"), ("en-GB", "light")):
        with app(browser, url, locale=locale, scheme=scheme) as (page, _):
            open_app(page)
            for route in ("insights", "subscriptions"):
                tab(page, route)
                shot(page, "insights", f"{route}-{locale[:2]}-{scheme}")
                for width in (320, 430):
                    page.set_viewport_size({"width": width, "height": 700})
                    no_overflow(page, f"{route} at {width}px")
                    if width == 320 and scheme == "light":
                        shot(page, "insights", f"{route}-{locale[:2]}-320")
                        page.set_viewport_size({"width": width, "height": 700})
                page.set_viewport_size(PHONE)


def empty_and_free(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        page.clock.set_fixed_time(NOW)
        page.reload()
        page.wait_for_function("document.body.dataset.route")
        finish_setup(page)
        tab(page, "insights")
        expect(page.locator(".empty-week")).to_contain_text("After your first week with purchases")
        shot(page, "insights", "empty")
        tab(page, "subscriptions")
        expect(page.locator(".sub-empty")).to_contain_text("No subscriptions found yet")
        shot(page, "insights", "subscriptions-empty")

        state = stored(page)
        state["purchases"] = [buy(1, "2026-06-16", "Corner Deli", 50)]
        seed(page, state)
        tab(page, "insights")
        expect(page.locator(".empty-week")).to_contain_text("Monday 22 June")

        state = stored(page)
        state["purchases"] = history()
        state["settings"]["pro"] = False
        state["insights"]["lastSeenWeek"] = None
        seed(page, state)
        expect(page.locator('.tabs a[data-dot]')).to_have_count(0)
        tab(page, "insights")
        expect(page.locator(".card.locked")).to_have_count(1)
        expect(page.locator(".week")).to_have_count(0)
        expect(page.locator(".breakdown li").first).to_be_visible()
        expect(page.locator(".trend")).to_be_visible()
        shot(page, "insights", "free")
        tab(page, "subscriptions")
        expect(page.locator(".card.locked")).to_be_visible()
        expect(page.locator(".sub")).to_have_count(0)
        assert {p["category"] for p in stored(page)["purchases"] if p["merchant"] == "Streamly"} == {"other"}
        tab(page, "purchases")
        page.get_by_role("button", name=re.compile("Godisboden")).click()
        page.get_by_text("Mark as subscription").click()
        page.get_by_role("button", name="This is a subscription").click()
        expect(page.get_by_role("dialog", name="SpendVice Pro")).to_be_visible()
        assert stored(page)["subscriptions"]["known"] == {}


def scenarios(browser, url):
    insight_and_subscriptions(browser, url)
    looks(browser, url)
    empty_and_free(browser, url)


if __name__ == "__main__":
    run(__file__, scenarios)
