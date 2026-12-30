"""Core flows: first run, notifications, editing, trips, categories, export, the move from
version 1, another home currency and language, and the free tier.
"""
import json
import re
import tempfile
import time
from datetime import date, timedelta
from pathlib import Path

from lib import app, expect, finish_setup, no_overflow, notify, park, phone, run, seed, shoot_routes, shot, stored, tab

ROUTES = ("home", "purchases", "trips", "insights", "settings", "subscriptions", "split", "pro")


def first_run(page):
    expect(page.get_by_role("heading", name="Velkommen til SpendVice")).to_be_visible()
    expect(page.locator('select[name="home"]')).to_have_value("DKK")
    shot(page, "core", "setup-1")
    page.get_by_role("button", name="Næste").click()
    page.get_by_role("button", name="Jeg accepterer, fortsæt").click()
    expect(page.get_by_role("status").first).to_have_text("Adgang mangler")
    page.get_by_text("Er kontakten grå eller blokeret?").click()
    shot(page, "core", "setup-2")
    page.get_by_role("button", name="Åbn indstillinger").click()
    expect(page.locator(".state.on")).to_have_text("Adgang er givet")
    for name in ("Google Wallet", "MobilePay", "Eksempel Bank"):
        expect(page.get_by_label(name, exact=True)).to_be_checked()
    for name in ("Kamera", "Musik"):
        expect(page.get_by_label(name, exact=True)).not_to_be_checked()
    shot(page, "core", "setup-3")
    page.get_by_role("button", name="Færdig").click()
    page.wait_for_function("document.body.dataset.route === 'home'")
    watched = page.evaluate("window.__spendFake.data().watched")
    assert sorted(watched) == ["com.example.bank", "com.example.wallet", "dk.example.mobilepay"], watched
    assert phone(page)["home"] == "DKK"
    expect(page.get_by_text("Ingen køb endnu")).to_be_visible()


def notifications(page):
    notify(page, "com.example.wallet", "Godisboden Exempel", "SEK 150,00 med Visa •••• 0000", 150, "SEK", "Godisboden Exempel")
    expect(page.locator(".purchases li")).to_have_count(1)
    expect(page.locator(".purchases li")).to_contain_text("100,00 kr.")
    notify(page, "com.example.bank", "Eksempel Bank", "Kortkøb 101,40 kr.", 101.4)
    expect(page.locator(".purchases li")).to_contain_text("101,40 kr.")
    expect(page.locator(".purchases li")).to_have_count(1)
    expect(page.locator(".purchases li")).to_contain_text("150,00 SEK · bankens kurs")
    notify(page, "dk.example.mobilepay", "MobilePay", "Du har betalt 75 kr. til Alex Eksempel", 75, "DKK", "Alex Eksempel")
    expect(page.locator(".purchases li")).to_have_count(2)
    expect(page.locator(".purchases li").first).to_contain_text("Overførsler")
    notify(page, "com.example.bank", "Eksempel Bank", "Din saldo er opdateret")
    expect(page.locator("#today-total strong")).to_have_text("176,40 kr.")
    state = stored(page)
    assert len(state["purchases"]) == 2
    bank = next(p for p in state["purchases"] if p["currency"] == "SEK")
    assert (bank["home"], bank["homeSource"]) == (101.4, "bank"), bank


def earlier(page):
    """Payments whose notifications are still on the phone, and the day shortcuts."""
    two_days = int((time.time() - 2 * 86400) * 1000)
    park(page, pkg="com.example.wallet", title="Bogcaféen Eksempel", text="89,00 kr. med Visa •••• 0000",
         amount=89, currency="DKK", merchant="Bogcaféen Eksempel", postedAt=two_days)
    page.locator("a.gear").click()
    page.get_by_role("button", name="Hent fra notifikationer").click()
    expect(page.locator("#toast")).to_have_text("1 køb hentet.")
    page.get_by_role("button", name="Hent fra notifikationer").click()
    expect(page.locator("#toast")).to_have_text("Ingen nye køb i notifikationerne.")
    state = stored(page)
    old = next(p for p in state["purchases"] if p["merchant"] == "Bogcaféen Eksempel")
    assert abs(page.evaluate("at => Date.parse(at)", old["at"]) - two_days) < 5000, old
    no_overflow(page, "settings earlier")
    # Remove it again so the totals in the later steps stay as they were.
    state["purchases"] = [p for p in state["purchases"] if p["merchant"] != "Bogcaféen Eksempel"]
    seed(page, state)
    tab(page, "home")


def manual_and_edit(page):
    page.get_by_role("button", name="+ Tilføj køb").click()
    page.get_by_role("button", name="Gem").click()
    expect(page.locator("dialog .ux-error")).to_have_text("Skriv et beløb, fx 49,95.")
    before = page.get_by_label("Dato og tid").input_value()
    page.get_by_role("button", name="I går", exact=True).click()
    yesterday = page.get_by_label("Dato og tid").input_value()
    assert yesterday[11:] == before[11:] and yesterday[:10] < before[:10], (before, yesterday)
    page.get_by_role("button", name="I dag", exact=True).click()
    assert page.get_by_label("Dato og tid").input_value() == before
    page.get_by_label("Butik").fill("Loppemarkedet Eksempel")
    page.get_by_label("Beløb", exact=True).fill("1.250,50")
    shot(page, "core", "edit-new", full=False)
    page.get_by_role("button", name="Gem").click()
    expect(page.locator("dialog")).to_have_count(0)
    expect(page.locator("#today-total strong")).to_have_text("1.426,90 kr.")

    page.get_by_role("button", name=re.compile("Loppemarkedet")).click()
    page.get_by_label("Kategori").select_option(label="Shopping")
    page.get_by_role("button", name="Gem").click()
    expect(page.get_by_role("button", name=re.compile("Loppemarkedet"))).to_contain_text("Shopping")
    assert stored(page)["merchantCategory"]["loppemarkedet eksempel"] == "shopping"


def budget_and_trip(page):
    tab(page, "settings")
    page.get_by_label("Månedsbudget i DKK").fill("1500")
    page.get_by_label("Valutagebyr i %").fill("1,5")
    page.get_by_role("button", name="Gem", exact=True).click()
    expect(page.locator("#toast")).to_have_text("Gemt.")
    # This month and the next, for when the app stays closed over the turn of the month.
    page.wait_for_function("window.__spendFake.data().budget?.periods.length === 2")

    tab(page, "trips")
    page.get_by_role("button", name="+ Ny rejse").click()
    page.get_by_label("Navn").fill("Weekend i Malmö")
    page.get_by_label("Fra", exact=True).fill((date.today() - timedelta(days=2)).isoformat())
    page.get_by_label("Til", exact=True).fill((date.today() + timedelta(days=2)).isoformat())
    page.get_by_label("Budget i DKK (valgfrit)").fill("1000")
    page.get_by_role("button", name="Gem").click()
    expect(page.locator(".trip .budget.over")).to_contain_text("over budget")
    expect(page.locator(".trip")).to_contain_text("475,63 kr.")  # 1426,90 over three days
    page.get_by_text("Dage og kategorier").click()
    shot(page, "core", "trips-over")
    page.wait_for_function("window.__spendFake.data().budget.periods.length === 3")

    tab(page, "home")
    expect(page.locator(".trip-now .budget.over")).to_be_visible()
    expect(page.locator("#month-budget .budget.warn")).to_contain_text("95 %")


def views(page):
    tab(page, "insights")
    expect(page.locator(".breakdown li").first).to_contain_text("Shopping")
    page.locator(".breakdown button").first.click()
    page.wait_for_function("document.body.dataset.route === 'purchases'")
    expect(page.locator(".purchases li")).to_have_count(1)
    page.get_by_role("button", name="Alle kategorier").click()
    expect(page.locator(".purchases li")).to_have_count(3)
    page.get_by_label("Rejse").select_option(label="Weekend i Malmö")
    expect(page.locator(".total")).to_contain_text("3 køb")

    tab(page, "settings")
    page.get_by_text("Vis notifikationer (5)").click()
    expect(page.locator(".log li")).to_have_count(5)
    expect(page.locator(".log li").nth(1)).to_contain_text("Ikke genkendt")
    shot(page, "core", "settings-log")


def export(page, folder):
    tab(page, "settings")
    with page.expect_download() as info:
        page.get_by_role("button", name="Eksportér CSV").click()
    target = folder / "koeb.csv"
    info.value.save_as(target)
    assert info.value.suggested_filename == "spendvice-all.csv"
    raw = target.read_bytes()
    assert raw.startswith(b"\xef\xbb\xbfDato;Tid;Butik;"), raw[:40]
    text = raw.decode("utf-8-sig")
    assert text.count("\r\n") == 4 and ";150,00;SEK;" in text and ";101,40;" in text, text

    tab(page, "settings/backup")
    with page.expect_download() as info:
        page.get_by_role("button", name="Eksportér backup").click()
    backup = folder / "backup.json"
    info.value.save_as(backup)
    assert json.loads(backup.read_text())["app"] == "spendvice"

    tab(page, "settings")
    page.get_by_role("button", name="Slet alle data").click()
    confirm = page.get_by_role("button", name="Slet alt")
    expect(confirm).to_be_disabled()
    page.get_by_label("Skriv SLET for at bekræfte").fill("SLET")
    confirm.click()
    expect(page.get_by_role("heading", name="Velkommen til SpendVice")).to_be_visible()
    assert page.evaluate("window.__spendFake.data().watched") == []

    # Restore from the file: the first run has no settings page, so finish setup first.
    page.get_by_role("button", name="Næste").click()
    page.get_by_role("button", name="Jeg accepterer, fortsæt").click()
    page.get_by_role("button", name="Færdig").click()
    page.wait_for_function("document.body.dataset.route === 'home'")
    tab(page, "settings/backup")
    page.locator('input[name="import"]').set_input_files(str(backup))
    page.get_by_role("button", name="Erstat").click()
    expect(page.locator(".purchases li")).to_have_count(3)


def version_1_data(browser, url):
    """An update from 1.1.3 keeps every purchase, in Danish kroner."""
    today = date.today().isoformat()
    purchases = [
        {"id": "a", "at": f"{today}T09:00:00.000Z", "amount": 150, "currency": "SEK", "dkk": 101.4, "rate": 1.48,
         "dkkSource": "bank", "merchant": "Godisboden Eksempel", "category": "groceries"},
        {"id": "b", "at": f"{today}T10:00:00.000Z", "amount": 45, "currency": "DKK", "dkk": 45, "dkkSource": "same",
         "merchant": "Corner Deli", "category": "dining"},
    ]
    old = {"v": 1, "purchases": purchases, "trips": [], "merchantCategory": {}, "rates": {today: {"SEK": 1.5}},
           "settings": {"theme": "auto", "monthBudget": 1000, "feePct": 0, "alerts": True, "watchedSetupDone": True}}
    # A German phone: the language follows the device, the currency stays what the data is in.
    with app(browser, url, locale="de-DE") as (page, _):
        seed(page, old)
        tab(page, "home")
        expect(page.locator(".purchases li")).to_have_count(2)
        expect(page.locator("#today-total strong")).to_have_text(re.compile(r"146,40\s*DKK"))
        page.wait_for_function("window.__spendFake.data().home === 'DKK' && window.__spendFake.data().budget")
        assert phone(page)["budget"]["home"] == "DKK"
        tab(page, "settings")
        page.locator('input[name="monthBudget"]').fill("2000")
        page.locator(".card form .btn.primary").click()
        expect(page.locator("#toast")).to_have_class(re.compile("show"))
        state = stored(page)
        assert state["v"] == 4 and state["settings"]["home"] == "DKK", state["settings"]
        assert [(p["home"], p["homeSource"]) for p in state["purchases"]] == [(101.4, "bank"), (45, "same")]
        assert list(state["rates"]) == ["DKK"]


def another_country(browser, url):
    with app(browser, url, locale="en-US") as (page, asked):
        picker = page.locator('select[name="home"]')
        expect(picker).to_have_value("USD")
        picker.select_option("SEK")
        page.wait_for_function("window.__spendFake.data().home === 'SEK'")
        expect(picker).to_have_value("SEK")
        shot(page, "core", "setup-en")
        page.locator(".onboarding > .btn.primary").click()
        page.locator(".onboarding > .btn.primary").click()
        page.get_by_role("button", name="Open settings").click()
        page.get_by_role("button", name="Done").click()
        page.wait_for_function("document.body.dataset.route === 'home'")
        assert page.evaluate("document.documentElement.lang") == "en-US"

        notify(page, "com.example.wallet", "Corner Deli", "€10.00", 10, "EUR", "Corner Deli", home=115.5)
        notify(page, "com.example.bank", "Hotel Eksempel", "DKK 100.00", 100, "DKK", "Hotel Eksempel")
        expect(page.locator(".purchases li")).to_have_count(2)
        expect(page.locator("#today-total strong")).to_have_text(re.compile(r"SEK\s*265\.50"))
        page.get_by_role("button", name="+ Add purchase").click()
        page.get_by_label("Shop", exact=True).fill("Night Market")
        page.get_by_label("Amount", exact=True).fill("1,250.50")
        page.get_by_role("button", name="Save", exact=True).click()
        expect(page.locator("dialog")).to_have_count(0)
        assert 1250.5 in [p["amount"] for p in stored(page)["purchases"]]
        tab(page, "trips")
        page.get_by_role("button", name="+ New trip").click()
        page.get_by_label("Name", exact=True).fill("Sample Trip")
        page.get_by_label("Budget in SEK (optional)").fill("5,000")
        page.get_by_role("button", name="Save", exact=True).click()
        tab(page, "settings")
        page.get_by_label("Monthly budget in SEK").fill("10,000")
        page.get_by_role("button", name="Save", exact=True).click()
        expect(page.locator("#toast")).to_have_text("Saved.")

        # Back to the old currency is possible only after a warning, because the bank's amount is lost.
        page.locator('select[name="home"]').select_option("DKK")
        page.get_by_role("button", name="Cancel").click()
        expect(page.locator('select[name="home"]')).to_have_value("SEK")
        assert stored(page)["settings"]["home"] == "SEK"
        # A currency without reference rates is warned about, and can be called off.
        page.locator('select[name="home"]').select_option("AED")
        expect(page.get_by_role("dialog")).to_contain_text("There are no ECB rates for AED")
        page.get_by_role("button", name="Cancel").click()
        expect(page.locator('select[name="home"]')).to_have_value("SEK")
        page.locator('select[name="home"]').select_option("EUR")
        page.get_by_role("button", name="Change currency").click()
        page.wait_for_function("window.__spendFake.data().budget.home === 'EUR'")
        expect(page.locator('select[name="home"]')).to_have_value("EUR")
        state = stored(page)
        assert all(p["homeSource"] in ("rate", "same") and not p["pending"] for p in state["purchases"]), state["purchases"]
        assert state["settings"]["monthBudget"] == 893 and state["trips"][0]["budget"] == 447, state["settings"]
        assert any(u.endswith("base=EUR") for u in asked), asked

        page.locator('select[name="language"]').select_option("da")
        expect(page.get_by_role("heading", name="Indstillinger", level=1)).to_be_visible()
        expect(page.locator(".tabs")).to_contain_text("Oversigt")
        assert page.evaluate("document.documentElement.lang") == "da-DK"
        page.locator('select[name="language"]').select_option("system")
        expect(page.get_by_role("heading", name="Settings", level=1)).to_be_visible()

        trip = stored(page)["trips"][0]["id"]
        tab(page, "home")
        shot(page, "core", "home-en")
        shoot_routes(page, "core-en", ("home", "insights", "trips", f"split/{trip}", "settings", "subscriptions", "pro"))
        tab(page, "pro")
        expect(page.locator("main").get_by_role("status")).to_contain_text("Early access")


def free_tier(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        notify(page, "com.example.wallet", "Corner Deli", "5.00", 5, "GBP", "Corner Deli")
        expect(page.locator(".purchases li")).to_have_count(1)
        state = stored(page)
        yesterday, later = (date.today() - timedelta(days=1)).isoformat(), (date.today() + timedelta(days=5)).isoformat()
        state["settings"].update({"pro": False, "monthBudget": 100})
        state["trips"] = [{"id": "t1", "name": "Sample Trip", "from": yesterday, "to": later, "budget": 200}]
        seed(page, state)
        # A month budget, but no warnings for the listener.
        tab(page, "home")
        expect(page.locator("#month-budget")).to_be_visible()
        page.wait_for_function("window.__spendFake.data().budget?.periods.length === 0")

        sheet = page.get_by_role("dialog", name="SpendVice Pro")
        tab(page, "settings")
        page.get_by_role("button", name="Export CSV").click()
        expect(sheet).to_contain_text("Export to a spreadsheet")
        shot(page, "core", "pro-sheet", full=False)
        sheet.get_by_role("button", name="Close").click()
        page.locator('input[name="alerts"]').click()
        expect(sheet).to_be_visible()
        sheet.get_by_role("button", name="Close").click()
        expect(page.locator('input[name="alerts"]')).not_to_be_checked()

        tab(page, "trips")
        page.get_by_role("button", name="+ New trip").click()
        page.get_by_label("Name", exact=True).fill("Second Trip")
        page.get_by_role("button", name="Save", exact=True).click()
        expect(sheet).to_be_visible()
        sheet.get_by_role("button", name="See what Pro gives").click()
        page.wait_for_function("document.body.dataset.route === 'pro'")
        expect(page.locator("dialog")).to_have_count(0)
        expect(page.locator("main").get_by_role("status")).to_have_text("Pro cannot be bought yet.")
        assert len(stored(page)["trips"]) == 1

        for route in ("insights", "subscriptions", "split/t1"):
            tab(page, route)
            expect(page.locator(".card.locked")).to_be_visible()
        tab(page, "insights")
        expect(page.locator(".breakdown li")).to_have_count(1)
        shot(page, "core", "free-insights")


def danish(browser, url):
    with app(browser, url) as (page, asked), tempfile.TemporaryDirectory() as tmp:
        first_run(page)
        notifications(page)
        earlier(page)
        manual_and_edit(page)
        budget_and_trip(page)
        views(page)
        trip = stored(page)["trips"][0]["id"]
        shoot_routes(page, "core", tuple(f"split/{trip}" if r == "split" else r for r in ROUTES))
        tab(page, "home")
        page.get_by_role("button", name=re.compile("Godisboden")).click()
        shot(page, "core", "edit-bank", full=False)
        page.get_by_role("button", name="Annuller").click()
        export(page, Path(tmp))
        assert asked and all(u.endswith("base=DKK") for u in asked), asked


def scenarios(browser, url):
    danish(browser, url)
    version_1_data(browser, url)
    another_country(browser, url)
    free_tier(browser, url)


if __name__ == "__main__":
    run(__file__, scenarios)
