"""Safety around backups, shared formats and the import: what is asked and shown before anything
is replaced, deleted or ignored, and the narrow phone."""
import json
import tempfile
from datetime import date, datetime, timedelta
from pathlib import Path

from lib import PHONE, app, expect, finish_setup, no_overflow, notify, run, seed, shot, stored, tab, stand_in

BANK = "com.example.bank"
PAGE = "settings/backup"
PASS = "test passphrase 1"


def files(page):
    return page.evaluate("window.__spendFake.backup.files()")


def press(page, name):
    page.get_by_role("button", name=name, exact=True).click()


def both_widths(page, name):
    """The open sheet at 390 and 320 px."""
    for width in (390, 320):
        page.set_viewport_size({"width": width, "height": 700 if width == 320 else 844})
        no_overflow(page, f"{name} at {width}px")
        shot(page, "review", f"{name}-{width}", full=False)
    page.set_viewport_size(PHONE)


def inside(page, selector, box):
    """Every element matching `selector` lies within the sides of `box`."""
    wrong = page.evaluate("""([selector, box]) => [...document.querySelectorAll(selector)].filter((e) => {
        const a = e.getBoundingClientRect(), b = e.closest(box).getBoundingClientRect();
        return a.width && (a.left < b.left - 0.5 || a.right > b.right + 0.5 || e.scrollWidth > e.clientWidth + 1);
    }).map((e) => e.textContent)""", [selector, box])
    assert not wrong, f"pokes out of {box}: {wrong}"


def old_backup(rules=(), purchases=2):
    bought = [{"id": f"p{n}", "at": f"2026-{m}-1{n}T10:00:00.000Z", "amount": 45, "currency": "DKK", "home": 45,
               "merchant": "Corner Deli"} for n, m in zip(range(purchases), ("09", "12"))]
    state = {"v": 3, "purchases": bought, "trips": [], "rules": list(rules), "settings": {"home": "DKK"},
             "imports": {"mappings": {}, "files": [{"id": "f", "name": {"toString": "x"}, "at": "zzz"}]}}
    return json.dumps({"app": "spendvice", "v": 3, "exportedAt": "2026-12-20T10:00:00.000Z", "state": state})


def rule(n, kind, text, app_name="Eksempel Bank", **more):
    return {"id": f"r{n}", "pkg": BANK, "kind": kind, "title": "", "text": text, "currency": "", "app": app_name, **more}


def found_with_data(browser, url):
    """After a reinstall, with a purchase already recorded: ask first, delete nothing."""
    with app(browser, url) as (page, _):
        finish_setup(page)
        day = (date.today() - timedelta(days=3)).isoformat()
        old = old_backup()
        page.evaluate("([n, d]) => window.__spendFake.backup.addFile(n, d, 1)", [f"SpendVice-backup-{day}.json", old])
        notify(page, BANK, "Eksempel Bank", "20 kr Kiosk Eksempel", amount=20, merchant="Kiosk Eksempel")
        page.wait_for_function("window.__spendFake.data().inbox.length === 0")
        tab(page, PAGE)
        press(page, "Vælg en mappe")
        dialog = page.locator("dialog")
        expect(dialog).to_contain_text("erstatter den det, der er i appen nu")
        both_widths(page, "found")
        # Nothing is written while the question is open, not even by a new purchase.
        notify(page, BANK, "Eksempel Bank", "21 kr Kiosk Eksempel", amount=21, merchant="Kiosk Eksempel")
        page.wait_for_timeout(600)
        assert len(files(page)) == 1

        press(page, "Se indholdet")
        expect(dialog).to_contain_text("Den erstatter det, der ligger i appen nu")
        both_widths(page, "preview-rules-none")
        press(page, "Annuller")
        page.wait_for_function("window.__spendFake.backup.files().length === 2")
        assert next(f for f in files(page) if f["data"] == old)
        assert len(stored(page)["purchases"]) == 2

        # A folder that is only looked at keeps the old file, however few are to be kept.
        state = stored(page)
        state["backup"]["keep"] = 1
        seed(page, state)
        tab(page, PAGE)
        press(page, "Tag backup nu")
        page.wait_for_timeout(500)
        assert sorted(f["data"] == old for f in files(page)) == [False, True]


def restored_rules(browser, url, folder):
    """The preview names the apps with formats, says that a file is not encrypted, and leaves out
    a format that would swallow everything."""
    rules = [rule(1, "purchase", "Paid {amount} at {shop}"), rule(2, "ignore", "{any}Reserved", "Eksempel Sparekasse"),
             rule(3, "ignore", "{any}{cur}DKK")]
    plain = folder / "plain.json"
    plain.write_text(old_backup(rules))
    with app(browser, url) as (page, _):
        finish_setup(page)
        tab(page, PAGE)
        page.locator("input[name=encrypt]").click()
        for name in ("passphrase", "passphrase2"):
            page.locator(f"dialog input[name={name}]").fill(PASS)
        press(page, "Beskyt backupper")
        expect(page.locator("input[name=encrypt]")).to_be_checked()
        page.locator("input[name=import]").set_input_files(str(plain))
        dialog = page.locator("dialog")
        expect(dialog.locator(".backup-plain")).to_contain_text("ikke krypteret")
        expect(dialog).to_contain_text("Eksempel Sparekasse")
        expect(dialog).to_contain_text("“ikke et køb”-beskedtype er for bred")
        # The label next to the long range of dates is not broken inside the word.
        lines = page.evaluate("""() => [...document.querySelectorAll('dialog .kv dt')].map((e) => {
            const range = document.createRange(); range.selectNodeContents(e);
            return [e.textContent, range.getClientRects().length]; })""")
        page.set_viewport_size({"width": 320, "height": 700})
        broken = page.evaluate("""() => { const e = [...document.querySelectorAll('dialog .kv dt')]
            .find((x) => x.textContent === 'Periode'); const range = document.createRange(); range.selectNodeContents(e);
            return range.getClientRects().length; }""")
        assert broken == 1, (lines, broken)
        both_widths(page, "preview")
        press(page, "Erstat")
        page.wait_for_function("document.body.dataset.route === 'home'")
        kept = stored(page)["rules"]
        assert [(r["id"], r.get("from")) for r in kept] == [("r1", None), ("r2", "backup")], kept
        assert stored(page)["backup"]["encrypted"] is True
        tab(page, "settings/teach")
        expect(page.locator(".teach-origin", has_text="gendannet backup")).to_have_count(1)
        # The damaged record of an import does not break the page.
        tab(page, "settings/import")
        expect(page.locator(".import h1")).to_be_visible()


def shared_format(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        tab(page, "settings/teach")

        def add(kind, text, currency=""):
            page.locator("main > div > button.btn.big").last.click()
            page.locator("dialog textarea").fill(json.dumps({
                "spendvice": "format", "version": 1, "app": "Eksempel Bank", "pkg": BANK, "kind": kind,
                "title": "", "text": text, "currency": currency}))
            page.locator("dialog .btn.primary").click()

        add("ignore", "{any}DKK")
        expect(page.locator("#toast")).to_contain_text("too broad")
        expect(page.locator("dialog")).to_have_count(0)

        add("purchase", "Paid {amount} {cur} at {shop}", "KWD")
        expect(page.locator("dialog")).to_contain_text("Always recorded in KWD")
        both_widths(page, "import-currency")
        page.locator("dialog .btn.primary").click()
        expect(page.locator(".teach-forced")).to_contain_text("KWD")

        add("ignore", "{any}pre order")
        expect(page.locator("dialog .teach-ignores")).to_have_text(
            "It ignores every message from Eksempel Bank that contains “pre order”.")
        both_widths(page, "import-ignore")
        page.locator("dialog .btn.primary").click()
        expect(page.locator(".teach-rule")).to_have_count(2)
        page.wait_for_function("window.__spendFake.rules.data().rules.length === 2")
        assert [r["own"] for r in page.evaluate("window.__spendFake.rules.data().rules")] == [False, False]


def teach_after(browser, url):
    """Teaching after the payment was typed in by hand adds nothing twice, an ignore format says
    what it would have skipped, and a refund has no "Not a purchase?" link."""
    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        page.evaluate("window.__spendFake.setAccess(true)")
        notify(page, BANK, "Eksempel Bank", "Köp 79,00 kr Kiosk Exempel, kort *1234")
        notify(page, BANK, "Eksempel Bank", "Köp 129,00 kr Mataffären Exempel, kort *1234")
        notify(page, BANK, "Eksempel Bank", "Refund 10,00 kr Kiosk Exempel")
        page.evaluate("""() => window.__spendFake.notify({ pkg: 'com.example.bank', title: 'Eksempel Bank', kind: 'refund',
            text: 'Returned 11,00 kr from Kiosk', amount: 11, currency: 'DKK', merchant: 'Kiosk' })""")
        page.wait_for_function("window.__spendFake.data().inbox.length === 0")
        state = stored(page)
        state["purchases"].append({
            "id": "typed", "at": datetime.now().astimezone().isoformat(), "amount": 129, "currency": "DKK", "home": 129,
            "homeSource": "same", "merchant": "Mataffaren", "category": "other", "source": None, "pkgs": [],
            "note": "", "mergedFrom": []})
        seed(page, state)

        def log():
            tab(page, "settings")
            card = page.locator("section.card:has(ul.log)")
            if card.locator("details").get_attribute("open") is None:
                card.locator("summary").click()
            return card

        refund = log().locator("li", has_text="Returned")
        expect(refund).to_have_count(1)
        expect(refund.locator("a.teach-link")).to_have_count(0)

        log().locator("li", has_text="Mataff").locator("a.teach-link").click()
        for word in ("Mataffären", "Exempel"):
            page.locator(".tokens.text button.tok", has_text=word).first.click()
        expect(page.locator(".teach-count")).to_contain_text("1 earlier notification fits")
        page.locator(".teach-save button").click()
        page.wait_for_function("location.hash === '#settings/teach'")
        bought = [p for p in stored(page)["purchases"] if p.get("kind") != "refund"]
        assert sorted(p["amount"] for p in bought) == [79, 129], bought
        typed = next(p for p in bought if p["id"] == "typed")
        assert len(typed["mergedFrom"]) == 1

        # "Not a purchase" from a word that the recorded purchases have too.
        notify(page, BANK, "Eksempel Bank", "Köp 5,00 kr Hold, kort *1234", amount=5, merchant="Hold")
        page.wait_for_function("window.__spendFake.data().inbox.length === 0")
        log().locator("li", has_text="129,00").first.wait_for()
        state = stored(page)
        state["rules"] = []
        seed(page, state)
        log().locator("li", has_text="Hold").locator("a.teach-link").click()
        page.locator("input[name=kind][value=ignore]").check()
        expect(page.locator(".teach-warning")).to_contain_text("would also skip 2 purchases")
        shot(page, "review", "teach-warning", full=False)


def narrow_import(browser, url):
    """A large skipped amount beside a long shop name stays inside its card."""
    with app(browser, url) as (page, _):
        finish_setup(page)
        today = date.today().strftime("%d.%m.%Y")
        name = "Overførsel til Opsparingskontoen Eksempelsen Vestergaardsminde"
        rows = [f"{today};{name};-1.234.567,89", f"{today};Butik Eksempel;-20,00",
                f"{today};Supercalifragilisticexpialidocious_Eksempelbutik_Vest;-987.654,32",
                f"{today};Indbetaling Eksempel;2.500.000,00"]
        tab(page, "settings/import")
        page.locator(".imp-paste summary").click()
        page.locator("textarea[name=paste]").fill("Dato;Tekst;Beløb\n" + "\n".join(rows))
        press(page, "Læs teksten")
        expect(page.locator(".imp-summary")).to_be_visible()
        for width in (390, 320):
            page.set_viewport_size({"width": width, "height": 700})
            page.evaluate("document.querySelectorAll('.imp-group').forEach((d) => { d.open = true; })")
            inside(page, ".imp-group .sum, .imp-group .sum strong, .imp-group .what", ".card")
            shot(page, "review", f"import-{width}")


def injected_bridge(browser, url):
    """An older WebView gets Capacitor's bridge as an inline script, put right after <head>. It is
    ahead of the policy and runs; an inline script after the policy does not."""
    context = browser.new_context(viewport=PHONE)
    stand_in(context)
    html = (Path(__file__).resolve().parents[2] / "www" / "index.html").read_text()
    html = html.replace("<head>", '<head>\n<script type="text/javascript">window.ahead = true</script>\n', 1)
    html = html.replace("</body>", "<script>window.behind = true</script></body>")
    context.route(url, lambda route: route.fulfill(status=200, content_type="text/html", body=html))
    page = context.new_page()
    page.goto(url)
    page.wait_for_function("document.body.dataset.route")
    assert page.evaluate("[window.ahead === true, window.behind === true]") == [True, False]
    context.close()


def scenarios(browser, url):
    folder = Path(tempfile.mkdtemp())
    found_with_data(browser, url)
    restored_rules(browser, url, folder)
    shared_format(browser, url)
    teach_after(browser, url)
    narrow_import(browser, url)
    injected_bridge(browser, url)


run(__file__, scenarios)
