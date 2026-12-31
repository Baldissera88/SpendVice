"""Renewal reminders: the list the phone is given, the settings on the Subscriptions page and a tapped reminder."""
from datetime import date, timedelta

from lib import app, expect, finish_setup, run, seed, shoot_routes, stored, tab

ROUTE = "subscriptions"
TODAY = date.today()


def plan(page):
    return page.evaluate("window.__spendFake.reminders.data()")


def months_before(day, months):
    index = day.year * 12 + day.month - 1 - months
    return date(index // 12, index % 12 + 1, min(day.day, 28))


def purchases(shop, amounts):
    """Monthly charges, the last one about three weeks ago."""
    latest = TODAY - timedelta(days=20)
    out = []
    for i, amount in enumerate(amounts):
        day = months_before(latest, len(amounts) - 1 - i)
        out.append({"id": f"{shop}-{i}", "at": f"{day.isoformat()}T12:00:00.000Z", "amount": amount, "currency": "DKK",
                    "home": amount, "homeSource": "same", "merchant": shop, "category": "subs", "catManual": False,
                    "source": None, "pkgs": [], "note": "", "mergedFrom": [], "pending": False, "rate": 1,
                    "rateDate": day.isoformat()})
    return out


def scenarios(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        tab(page, ROUTE)
        # Nothing about reminders until there is a subscription to be reminded of.
        expect(page.locator(".sub-empty")).to_be_visible()
        expect(page.locator(".reminder-card")).to_have_count(0)
        assert plan(page)["items"] == []
        state = stored(page)
        state["purchases"] = (purchases("Sample Stream Abonnement", [79, 79, 79])
                              + purchases("Sample Gym Abonnement", [199, 199, 219]))
        seed(page, state)
        tab(page, ROUTE)
        # Off until switched on: the offer says what the lock screen will show, and takes one tap.
        expect(page.locator(".reminder-offer")).to_contain_text("låseskærmen")
        expect(page.locator("input[name=reminders]")).to_have_count(0)
        assert page.evaluate("window.__spendFake.reminders.data().on") is not True
        shoot_routes(page, "reminders-offer", [ROUTE])
        page.locator(".reminder-card [data-turn-on]").click()
        expect(page.locator(".reminder-offer")).to_have_count(0)
        expect(page.locator("input[name=reminders]")).to_be_checked()

        page.wait_for_function("window.__spendFake.reminders.data().items.length >= 2")
        data = plan(page)
        titles = " | ".join(i["title"] for i in data["items"])
        assert data["on"] and "Sample Stream Abonnement fornyes" in titles and "Sample Gym Abonnement fornyes" in titles, data
        assert all(i["at"] > page.evaluate("Date.now()") for i in data["items"]), data

        # Nothing has changed, so the phone is not told again.
        pushes = plan(page)["pushes"]
        page.evaluate("window.dispatchEvent(new Event('online'))")
        page.wait_for_timeout(400)
        assert plan(page)["pushes"] == pushes

        # Without permission the section says so and asks in the usual way.
        page.evaluate("""() => localStorage.setItem('spendvice-fake',
            JSON.stringify({ ...window.__spendFake.data(), alerts: false }))""")
        page.reload()
        tab(page, ROUTE)
        line = page.locator(".reminder-card .state")
        expect(line).to_have_class("state off")
        page.locator(".reminder-card button.primary").click()
        expect(line).to_have_class("state on")

        # One subscription off; the row stays unfolded.
        row = page.locator("li.sub", has_text="Sample Gym")
        row.locator("summary").click()
        row.locator("input[name=remind]").uncheck()
        page.wait_for_function("!window.__spendFake.reminders.data().items.some(i => i.title.includes('Gym'))")
        expect(row.locator("input[name=remind]")).to_be_visible()
        assert stored(page)["reminders"]["off"] == ["sample gym abonnement"]
        shoot_routes(page, "reminders", [ROUTE])
        page.reload()
        tab(page, ROUTE)
        row = page.locator("li.sub", has_text="Sample Gym")
        row.locator("summary").click()
        expect(row.locator("input[name=remind]")).not_to_be_checked()
        row.locator("input[name=remind]").check()
        page.wait_for_function("window.__spendFake.reminders.data().items.some(i => i.title.includes('Gym'))")

        # How long before.
        before = {i["id"]: i["at"] for i in plan(page)["items"]}
        page.locator("select[name=daysBefore]").select_option("1")
        page.wait_for_function("""before => window.__spendFake.reminders.data().items
            .some(i => i.id.endsWith('|soon') && i.at !== before[i.id])""", arg=before)
        assert stored(page)["reminders"]["daysBefore"] == 1

        # What the phone has posted is noted and not planned again.
        first = next(i for i in plan(page)["items"] if i["id"].endswith("|soon"))["id"]
        page.evaluate("id => window.__spendFake.reminders.post(id)", first)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        page.wait_for_function("""id => new Promise((res) => { const r = indexedDB.open('spendvice'); r.onsuccess = () => {
            const g = r.result.transaction('kv').objectStore('kv').get('state');
            g.onsuccess = () => res(id in g.result.reminders.sent); }; })""", arg=first)
        assert first not in [i["id"] for i in plan(page)["items"]]

        # The switch.
        page.locator("input[name=reminders]").click()
        page.wait_for_function("window.__spendFake.reminders.data().on === false")
        assert plan(page)["items"] == []
        expect(page.locator(".reminder-card .state")).to_have_class("state off")
        expect(page.locator("input[name=remind]")).to_have_count(0)
        page.locator(".reminder-card [data-turn-on]").click()
        page.wait_for_function("window.__spendFake.reminders.data().items.length > 0")

        # A tapped reminder, while the app is open and when it starts it.
        tab(page, "home")
        page.evaluate("window.__spendFake.reminders.tap()")
        page.wait_for_function("document.body.dataset.route === 'subscriptions'")
        tab(page, "home")
        page.evaluate("""() => localStorage.setItem('spendvice-fake-reminders',
            JSON.stringify({ ...window.__spendFake.reminders.data(), link: 'subscriptions' }))""")
        page.reload()
        page.wait_for_function("document.body.dataset.route === 'subscriptions'")

        # Without Pro nothing is scheduled.
        state = stored(page)
        state["settings"]["pro"] = False
        seed(page, state)
        page.wait_for_function("window.__spendFake.reminders.data().on === false")
        assert plan(page)["items"] == []
        expect(page.locator("main .card.locked")).to_be_visible()

    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        state = stored(page)
        state["purchases"] = purchases("Sample Stream Abonnement", [79, 79, 79])
        seed(page, state)
        tab(page, ROUTE)
        shoot_routes(page, "reminders-offer-en", [ROUTE])
        page.locator(".reminder-card [data-turn-on]").click()
        expect(page.locator(".reminder-card h2")).to_have_text("Renewal reminders")
        shoot_routes(page, "reminders-en", [ROUTE])


run(__file__, scenarios)
