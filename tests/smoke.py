"""Browser smoke test: setup, injected notifications, editing, trips, categories and export.

Run with: python3 tests/smoke.py
"""
import json
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "tests" / "shots"
RATES = {"SEK": 1.5, "NOK": 1.6, "EUR": 0.134, "THB": 4.7, "USD": 0.156}
ROUTES = ("home", "purchases", "trips", "categories", "settings")


def serve():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(ROOT / "www")],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}/"
    for _ in range(100):
        try:
            urllib.request.urlopen(url, timeout=1)
            return server, url
        except OSError:
            time.sleep(0.1)
    server.kill()
    raise RuntimeError("server did not start")


def launch(p):
    try:
        return p.chromium.launch()
    except Exception:
        return p.chromium.launch(channel="chromium", args=["--no-sandbox"])


def no_overflow(page, where):
    wide = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert wide <= 0, f"horizontal overflow of {wide}px on {where}"


def shot(page, name, full=True):
    no_overflow(page, name)
    page.evaluate("document.getElementById('toast').classList.remove('show')")
    page.wait_for_timeout(250)
    size = page.viewport_size
    if full:
        # Grow the viewport so the fixed tab bar sits under the content, not across it.
        height = page.evaluate("document.documentElement.scrollHeight")
        page.set_viewport_size({"width": size["width"], "height": max(size["height"], height)})
    page.screenshot(path=str(SHOTS / f"{name}.png"))
    page.set_viewport_size(size)


def tab(page, route):
    page.goto(page.url.split("#")[0] + f"#{route}")
    page.wait_for_function("r => document.body.dataset.route === r", arg=route)


def notify(page, pkg, title, text, amount=None, currency="DKK", merchant=""):
    page.evaluate("item => window.__spendFake.notify(item)",
                  {"pkg": pkg, "title": title, "text": text, "amount": amount, "currency": currency, "merchant": merchant})


def stored(page):
    return page.evaluate("""() => new Promise((res) => { const r = indexedDB.open('spendvice'); r.onsuccess = () => {
        const g = r.result.transaction('kv').objectStore('kv').get('state'); g.onsuccess = () => res(g.result); }; })""")


def setup(page):
    expect(page.get_by_role("heading", name="Velkommen til SpendVice")).to_be_visible()
    shot(page, "setup-1")
    page.get_by_role("button", name="Næste").click()
    expect(page.get_by_role("status").first).to_have_text("Adgang mangler")
    page.get_by_text("Er kontakten grå eller blokeret?").click()
    shot(page, "setup-2")
    page.get_by_role("button", name="Åbn indstillinger").click()
    expect(page.locator(".state.on")).to_have_text("Adgang er givet")
    page.get_by_role("button", name="Næste").click()
    for name in ("Google Wallet", "MobilePay", "Eksempel Bank"):
        expect(page.get_by_label(name, exact=True)).to_be_checked()
    for name in ("Kamera", "Musik"):
        expect(page.get_by_label(name, exact=True)).not_to_be_checked()
    shot(page, "setup-3")
    page.get_by_role("button", name="Færdig").click()
    page.wait_for_function("document.body.dataset.route === 'home'")
    watched = page.evaluate("window.__spendFake.data().watched")
    assert sorted(watched) == ["com.example.bank", "com.example.wallet", "dk.example.mobilepay"], watched
    expect(page.get_by_text("Ingen køb endnu")).to_be_visible()


def notifications(page):
    notify(page, "com.example.wallet", "Godisboden Exempel", "SEK 150,00 med Visa •••• 0000", 150, "SEK", "Godisboden Exempel")
    expect(page.locator(".purchases li")).to_have_count(1)
    expect(page.locator(".purchases li")).to_contain_text("100,00 kr.")
    notify(page, "com.example.bank", "Eksempel Bank", "Kortkøb 101,40 kr.", 101.4)
    expect(page.locator(".purchases li")).to_contain_text("101,40 kr.")
    expect(page.locator(".purchases li")).to_have_count(1)
    expect(page.locator(".purchases li")).to_contain_text("150,00 SEK · bank")
    notify(page, "dk.example.mobilepay", "MobilePay", "Du har betalt 75 kr. til Alex Eksempel", 75, "DKK", "Alex Eksempel")
    expect(page.locator(".purchases li")).to_have_count(2)
    expect(page.locator(".purchases li").first).to_contain_text("Overførsler")
    notify(page, "com.example.bank", "Eksempel Bank", "Din saldo er opdateret")
    expect(page.locator("#today-total strong")).to_have_text("176,40 kr.")
    state = stored(page)
    assert len(state["purchases"]) == 2
    bank = next(p for p in state["purchases"] if p["currency"] == "SEK")
    assert (bank["dkk"], bank["dkkSource"]) == (101.4, "bank"), bank


def earlier(page):
    """Payments whose notifications are still on the phone, and the day shortcuts."""
    two_days = int((time.time() - 2 * 86400) * 1000)
    page.evaluate("item => window.__spendFake.park(item)", {
        "pkg": "com.example.wallet", "title": "Bogcaféen Eksempel", "text": "89,00 kr. med Visa •••• 0000",
        "amount": 89, "currency": "DKK", "merchant": "Bogcaféen Eksempel", "postedAt": two_days})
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
    page.evaluate("""async () => {
      const open = indexedDB.open('spendvice');
      const db = await new Promise((r) => { open.onsuccess = () => r(open.result); });
      const tx = db.transaction('kv', 'readwrite');
      const get = tx.objectStore('kv').get('state');
      await new Promise((r) => { get.onsuccess = r; });
      const state = get.result;
      state.purchases = state.purchases.filter((p) => p.merchant !== 'Bogcaféen Eksempel');
      tx.objectStore('kv').put(state, 'state');
      await new Promise((r) => { tx.oncomplete = r; });
    }""")
    page.reload()
    tab(page, "home")


def manual_and_edit(page):
    page.get_by_role("button", name="+ Tilføj køb").click()
    page.get_by_role("button", name="Gem").click()
    expect(page.locator("#toast")).to_have_text("Skriv et beløb, fx 49,95.")
    before = page.get_by_label("Dato og tid").input_value()
    page.get_by_role("button", name="I går", exact=True).click()
    yesterday = page.get_by_label("Dato og tid").input_value()
    assert yesterday[11:] == before[11:] and yesterday[:10] < before[:10], (before, yesterday)
    page.get_by_role("button", name="I dag", exact=True).click()
    assert page.get_by_label("Dato og tid").input_value() == before
    page.get_by_label("Butik").fill("Loppemarkedet Eksempel")
    page.get_by_label("Beløb", exact=True).fill("1.250,50")
    shot(page, "edit-new", full=False)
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
    page.get_by_label("Månedsbudget i kr.").fill("1500")
    page.get_by_label("Valutagebyr i %").fill("1,5")
    page.get_by_role("button", name="Gem", exact=True).click()
    expect(page.locator("#toast")).to_have_text("Gemt.")
    page.wait_for_function("window.__spendFake.data().budget?.periods.length === 1")

    tab(page, "trips")
    page.get_by_role("button", name="+ Ny rejse").click()
    page.get_by_label("Navn").fill("Weekend i Malmö")
    page.get_by_label("Fra", exact=True).fill((date.today() - timedelta(days=2)).isoformat())
    page.get_by_label("Til", exact=True).fill((date.today() + timedelta(days=2)).isoformat())
    page.get_by_label("Budget i kr. (valgfrit)").fill("1000")
    page.get_by_role("button", name="Gem").click()
    expect(page.locator(".trip .budget.over")).to_contain_text("over budget")
    expect(page.locator(".trip")).to_contain_text("475,63 kr.")  # 1426,90 over three days
    page.get_by_text("Dage og kategorier").click()
    shot(page, "trips-over")
    page.wait_for_function("window.__spendFake.data().budget.periods.length === 2")

    tab(page, "home")
    expect(page.locator(".trip-now .budget.over")).to_be_visible()
    expect(page.locator("#month-budget .budget.warn")).to_contain_text("95 %")


def views(page):
    tab(page, "categories")
    expect(page.locator(".breakdown li").first).to_contain_text("Shopping")
    page.locator(".breakdown button").first.click()
    page.wait_for_function("document.body.dataset.route === 'purchases'")
    expect(page.locator(".purchases li")).to_have_count(1)
    page.get_by_label("Kategori").select_option(label="Alle kategorier")
    expect(page.locator(".purchases li")).to_have_count(3)
    page.get_by_label("Rejse").select_option(label="Weekend i Malmö")
    expect(page.locator(".total")).to_contain_text("3 køb")

    tab(page, "settings")
    page.get_by_text("Vis notifikationer (5)").click()
    expect(page.locator(".log li")).to_have_count(5)
    expect(page.locator(".log li").nth(1)).to_contain_text("Ikke genkendt")
    shot(page, "settings-log")


def export(page, folder):
    tab(page, "settings")
    with page.expect_download() as info:
        page.get_by_role("button", name="Eksportér CSV").click()
    target = folder / "koeb.csv"
    info.value.save_as(target)
    assert info.value.suggested_filename == "spendvice-alle.csv"
    raw = target.read_bytes()
    assert raw.startswith(b"\xef\xbb\xbfDato;Tid;Butik;"), raw[:40]
    text = raw.decode("utf-8-sig")
    assert text.count("\r\n") == 4 and ";150,00;SEK;" in text and ";101,40;" in text, text

    with page.expect_download() as info:
        page.get_by_role("button", name="Eksportér backup").click()
    backup = folder / "backup.json"
    info.value.save_as(backup)
    assert json.loads(backup.read_text())["app"] == "spendvice"

    page.get_by_role("button", name="Slet alle data").click()
    confirm = page.get_by_role("button", name="Slet alt")
    expect(confirm).to_be_disabled()
    page.get_by_label("Skriv SLET for at bekræfte").fill("SLET")
    confirm.click()
    expect(page.get_by_role("heading", name="Velkommen til SpendVice")).to_be_visible()
    assert page.evaluate("window.__spendFake.data().watched") == []

    # Restore from the file: the first run has no settings page, so finish setup first.
    page.get_by_role("button", name="Næste").click()
    page.get_by_role("button", name="Næste").click()
    page.get_by_role("button", name="Færdig").click()
    page.wait_for_function("document.body.dataset.route === 'home'")
    tab(page, "settings")
    page.locator('input[name="import"]').set_input_files(str(backup))
    page.get_by_role("button", name="Erstat").click()
    expect(page.locator(".purchases li")).to_have_count(3)


def main():
    SHOTS.mkdir(parents=True, exist_ok=True)
    errors, asked = [], []
    server, url = serve()
    try:
        with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
            browser = launch(p)
            context = browser.new_context(viewport={"width": 390, "height": 844}, locale="da-DK",
                                          color_scheme="light", accept_downloads=True)
            page = context.new_page()
            page.on("console", lambda m: m.type in ("error", "warning") and errors.append(f"console: {m.text}"))
            page.on("pageerror", lambda e: errors.append(f"page: {e}"))

            def rates(route):
                asked.append(route.request.url)
                route.fulfill(status=200, content_type="application/json", headers={"access-control-allow-origin": "*"},
                              body=json.dumps({"base": "DKK", "date": date.today().isoformat(), "rates": RATES}))

            context.route("https://api.frankfurter.dev/**", rates)
            page.goto(url)
            setup(page)
            notifications(page)
            earlier(page)
            manual_and_edit(page)
            budget_and_trip(page)
            views(page)
            for scheme in ("light", "dark"):
                page.emulate_media(color_scheme=scheme)
                for route in ROUTES:
                    tab(page, route)
                    shot(page, f"{route}-{scheme}")
            page.emulate_media(color_scheme="light")
            tab(page, "home")
            page.get_by_role("button", name=re.compile("Godisboden")).click()
            shot(page, "edit-bank", full=False)
            page.get_by_role("button", name="Annuller").click()
            # Narrow phones must not scroll sideways either.
            page.set_viewport_size({"width": 320, "height": 700})
            for route in ROUTES:
                tab(page, route)
                no_overflow(page, f"{route} at 320px")
            page.set_viewport_size({"width": 390, "height": 844})
            export(page, Path(tmp))
            assert asked and all(re.search(r"/v1/(latest|\d{4}-\d{2}-\d{2})\?base=DKK$", u) for u in asked), asked
            browser.close()
    finally:
        server.kill()

    if errors:
        print("FAILED, browser errors:\n" + "\n".join(errors))
        sys.exit(1)
    print("OK: smoke test passed")


if __name__ == "__main__":
    main()
