"""One phone from the first start to a restore: a wallet purchase and the bank's twin, a refund,
a taught format, a statement import, automatic backup with a passphrase, delete all data and the
restore. Then the free tier. All data is made up."""
import json
import tempfile
from datetime import date, timedelta
from pathlib import Path

from lib import app, expect, finish_setup, notify, run, seed, shot, stored, tab

BANK = "com.example.bank"
WALLET = "com.example.wallet"
PASS = "journey passphrase 1"


def refund(page, amount, merchant):
    page.evaluate("item => window.__spendFake.notify(item)", {
        "kind": "refund", "pkg": BANK, "title": "Refundering", "text": f"Du har fået {amount} kr. retur",
        "amount": amount, "currency": "DKK", "merchant": merchant})


def wait_purchases(page, count):
    page.wait_for_function("window.__spendFake.data().inbox.length === 0")
    page.wait_for_function("""n => new Promise((res) => { const r = indexedDB.open('spendvice'); r.onsuccess = () => {
        const g = r.result.transaction('kv').objectStore('kv').get('state');
        g.onsuccess = () => res(g.result?.purchases.length === n); }; })""", arg=count)


def net_total(page):
    return page.evaluate("""async () => {
        const { sum } = await import('./js/totals.js');
        const { loadState } = await import('./js/store.js');
        return sum((await loadState()).purchases).total; }""")


def look(page, name):
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        shot(page, "journey", f"{name}-{scheme}")
    page.emulate_media(color_scheme="light")


def statement(folder):
    day = date.today().strftime("%d-%m-%Y")
    old = (date.today() - timedelta(days=3)).strftime("%d-%m-%Y")
    lines = [
        "Dato;Tekst;Beløb",
        f"{day};Bageriet Exempel;-86,00",        # the wallet purchase and its twin
        f"{day};Kiosk Exempel;-79,00",           # read by the taught format
        f"{day};Bageriet Exempel;20,00",         # the refund the phone already told about
        f"{old};Lampehuset Exempel;-349,00",     # new
        f"{old};Cykelsmeden Exempel;-125,50",    # new
    ]
    path = Path(folder) / "konto.csv"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def journey(browser, url, folder):
    with app(browser, url) as (page, _):
        finish_setup(page)
        state = stored(page)
        assert state["settings"]["consent"], "setup records the consent"
        page.evaluate("window.__spendFake.setAccess(true)")

        # A wallet purchase and the bank's notification of the same payment: one purchase.
        notify(page, WALLET, "Bageriet Exempel", "86,00 kr. med Visa •••• 0000", 86, "DKK", "Bageriet Exempel")
        notify(page, BANK, "Eksempel Bank", "Kortkøb 86,00 kr.", 86)
        wait_purchases(page, 1)

        refund(page, 20, "Bageriet Exempel")
        page.wait_for_function("window.__spendFake.data().inbox.length === 0")
        expect(page.locator(".purchases li")).to_have_count(1)
        expect(page.locator(".refund-badge")).to_contain_text("20,00")
        expect(page.locator("#today-total strong")).to_have_text("66,00 kr.")
        tab(page, "purchases")
        look(page, "purchases-refund")

        # A notification the app cannot read, taught by tapping the shop.
        notify(page, BANK, "Eksempel Bank", "Köp 79,00 kr Kiosk Exempel, kort *1234")
        tab(page, "settings")
        page.locator("section.card:has(ul.log) summary").click()
        expect(page.locator("ul.log li", has_text="Refundering")).to_contain_text("Genkendt som penge retur")
        page.locator("ul.log li", has_text="Kiosk Exempel").locator("a.teach-link").click()
        expect(page.locator(".pick.amount strong")).to_have_text("79,00")
        page.locator(".tokens.text button.tok", has_text="Kiosk").first.click()
        page.locator(".tokens.text button.tok", has_text="Exempel").first.click()
        look(page, "teach")
        page.locator(".teach-save button").click()
        page.wait_for_function("location.hash === '#settings/teach'")
        wait_purchases(page, 2)

        # The statement holds both again, the refund, and two the phone never saw.
        tab(page, "settings/import")
        page.locator("input[name=statement]").set_input_files(str(statement(folder)))
        expect(page.locator(".imp-counts")).to_be_visible()
        look(page, "import-summary")
        counts = page.locator(".imp-counts").inner_text().replace("\n", " ")
        page.locator("button[name=save]").click()
        expect(page.locator(".imp-done")).to_be_visible()
        state = stored(page)
        names = sorted(p["merchant"] for p in state["purchases"])
        assert names == ["Bageriet Exempel", "Cykelsmeden Exempel", "Kiosk Exempel", "Lampehuset Exempel"], (counts, names)
        twin = next(p for p in state["purchases"] if p["merchant"] == "Bageriet Exempel")
        assert twin["refunded"] == 20 and len(twin["refunds"]) == 1 and twin["verified"], twin
        total = net_total(page)
        assert total == 86 - 20 + 79 + 349 + 125.5, total

        # Automatic backup, protected.
        tab(page, "settings/backup")
        page.get_by_role("button", name="Vælg en mappe").click()
        page.wait_for_function("window.__spendFake.backup.files().length === 1")
        page.locator("input[name=encrypt]").click()
        page.locator("dialog input[name=passphrase]").fill(PASS)
        page.locator("dialog input[name=passphrase2]").fill(PASS)
        page.locator("dialog button[type=submit]").click()
        page.wait_for_function("window.__spendFake.backup.files().some((f) => f.data.includes('PBKDF2'))")
        expect(page.locator("dialog")).to_have_count(0)
        expect(page.locator(".backup-status")).to_contain_text("Adgangssætning")
        look(page, "backup")
        before = stored(page)
        sealed = next(f for f in page.evaluate("window.__spendFake.backup.files()") if "PBKDF2" in f["data"])
        assert "Exempel" not in sealed["data"], "nothing readable in the file"
        backup = Path(folder) / sealed["name"]
        backup.write_text(sealed["data"], encoding="utf-8")

        tab(page, "settings")
        look(page, "settings")
        page.get_by_role("button", name="Slet alle data").click()
        expect(page.locator("dialog")).to_contain_text("Backupfiler i den mappe, du har valgt, slettes ikke")
        page.get_by_label("Skriv SLET for at bekræfte").fill("SLET")
        page.get_by_role("button", name="Slet alt").click()
        expect(page.get_by_role("heading", name="Velkommen til SpendVice")).to_be_visible()

        # Every store is empty; the files in the folder are the user's and stay.
        left = page.evaluate("Object.keys(localStorage).filter((k) => k.startsWith('spendvice-fake-'))")
        kept = page.evaluate("""() => ({ rules: window.__spendFake.rules.data().rules,
            folder: window.__spendFake.backup.data().folder, widget: window.__spendFake.widget.data().corrections,
            files: window.__spendFake.backup.files().length })""")
        assert kept["rules"] == [] and kept["folder"] is None and kept["widget"] == [] and kept["files"] >= 1, (kept, left)
        keys = page.evaluate("""() => new Promise((res) => { const r = indexedDB.open('spendvice'); r.onsuccess = () => {
            const g = r.result.transaction('kv').objectStore('kv').getAllKeys(); g.onsuccess = () => res(g.result); }; })""")
        assert "backupKey" not in keys, keys
        empty = stored(page)
        if empty:
            assert not empty["purchases"] and not empty["rules"] and not empty["imports"]["files"], empty

        # Restore from the first screen with the passphrase.
        page.locator("input[name=import]").set_input_files(str(backup))
        page.locator("dialog input[name=passphrase]").fill(PASS)
        page.get_by_role("button", name="Åbn", exact=True).click()
        page.get_by_role("button", name="Erstat").click()
        expect(page.locator("#toast")).to_contain_text("indlæst")
        # Consent is this phone's, and it was deleted: it is asked for again.
        page.get_by_role("button", name="Jeg accepterer, fortsæt").click()
        page.get_by_role("button", name="Færdig").click()
        page.wait_for_function("document.body.dataset.route === 'home'")
        after = stored(page)
        for key in ("purchases", "rules", "imports", "trips", "merchantCategory"):
            assert after[key] == before[key], (key, before[key], after[key])
        assert net_total(page) == total
        page.wait_for_function("window.__spendFake.rules.data().rules.length === 1")
        tab(page, "settings/import")
        expect(page.locator("body")).to_contain_text("konto.csv")

        free_tier(page)


def free_tier(page):
    """Import and the widget are Pro; receipts, taught formats, backup and refunds are not."""
    state = stored(page)
    state["settings"].update(pro=False, proSource=None)
    seed(page, state)

    tab(page, "settings/import")
    expect(page.locator(".card.locked")).to_be_visible()
    expect(page.locator("input[name=statement]")).to_have_count(0)

    tab(page, "settings/receipts")
    expect(page.locator("input[name=receipts]")).to_be_enabled()
    expect(page.locator(".card.locked")).to_be_visible()
    expect(page.locator("input[name=widgetHide]")).to_have_count(0)
    assert page.evaluate("window.__spendFake.widget.data().data.pro") is False

    tab(page, "settings/teach")
    expect(page.locator(".teach-rule")).to_have_count(1)
    expect(page.locator(".card.locked")).to_have_count(0)

    tab(page, "settings/backup")
    expect(page.get_by_role("button", name="Vælg en mappe")).to_be_visible()
    expect(page.locator(".card.locked")).to_have_count(0)

    tab(page, "purchases")
    page.get_by_role("button", name="Kiosk Exempel").click()
    page.locator("button.refund-open").click()
    page.locator("button.refund-save").click()
    expect(page.locator("dialog")).to_have_count(0)
    expect(page.locator(".refund-badge.full")).to_have_count(1)


def refund_looks(browser, url):
    """A part refund, a full one and one that belongs nowhere: the list and the edit sheets."""
    with app(browser, url) as (page, _):
        finish_setup(page)
        notify(page, BANK, "Eksempel Bank", "Kortkøb", 86, "DKK", "Bageriet Exempel")
        notify(page, BANK, "Eksempel Bank", "Kortkøb", 349, "DKK", "Lampehuset Exempel")
        wait_purchases(page, 2)
        refund(page, 20, "Bageriet Exempel")
        refund(page, 349, "Lampehuset Exempel")
        refund(page, 45, "Ukendt Exempel")
        wait_purchases(page, 3)
        tab(page, "purchases")
        expect(page.locator(".refund-unmatched")).to_contain_text("45,00")
        expect(page.locator(".total")).to_contain_text("2 køb")
        look(page, "refunds-list")
        page.get_by_role("button", name="Bageriet Exempel").click()
        look_sheet(page, "refund-sheet")
        page.keyboard.press("Escape")
        page.locator(".refund-unmatched button").click()
        expect(page.locator("dialog input[name=amount]")).to_have_value("45,00")
        look_sheet(page, "unmatched-sheet")
        page.get_by_role("button", name="Gem", exact=True).click()
        expect(page.locator("dialog")).to_have_count(0)
        entry = next(p for p in stored(page)["purchases"] if p.get("kind") == "refund")
        assert (entry["amount"], entry["home"]) == (-45, -45), entry


def look_sheet(page, name):
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        shot(page, "journey", f"{name}-{scheme}", full=False)
    page.emulate_media(color_scheme="light")


def scenarios(browser, url):
    with tempfile.TemporaryDirectory() as folder:
        journey(browser, url, folder)
    refund_looks(browser, url)


run(__file__, scenarios)
