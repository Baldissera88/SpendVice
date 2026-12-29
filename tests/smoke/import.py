"""Bank statement import: pick a file, correct a column, review, save, import again, undo. All data is made up."""
from datetime import datetime

from lib import PHONE, ROOT, app, expect, finish_setup, no_overflow, run, seed, shot, stored, tab

FIXTURES = ROOT / "tests" / "fixtures" / "statements"


def pick(page, name):
    page.locator("input[name=statement]").set_input_files(str(FIXTURES / name))


def counts(page):
    return page.locator(".imp-counts").inner_text().replace("\n", " ")


def look(page, name):
    """Light and dark, and narrow."""
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        shot(page, "import", f"{name}-{scheme}")
    page.emulate_media(color_scheme="light")
    page.set_viewport_size({"width": 320, "height": 700})
    shot(page, "import", f"{name}-320")
    page.set_viewport_size({"width": 430, "height": 900})
    no_overflow(page, f"{name} at 430px")
    page.set_viewport_size(PHONE)


def english(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        # A purchase the phone recorded on the day before the bank posted it.
        state = stored(page)
        state["settings"]["home"] = "DKK"
        state["purchases"] = [{
            "id": "phone-1", "at": datetime(2026, 11, 30, 17, 0).astimezone().isoformat(), "amount": 86, "currency": "DKK",
            "home": 86, "rate": 1, "rateDate": "2026-11-30", "homeSource": "same", "merchant": "Bageriet Solsikken",
            "category": "dining", "catManual": False, "source": {"pkg": "com.example.bank", "label": "Eksempel Bank"},
            "pkgs": ["com.example.bank"], "note": "", "mergedFrom": ["n1"], "pending": False,
        }]
        seed(page, state)

        tab(page, "settings/import")
        look(page, "pick")

        # A layout the app does not know lands on the columns, with a preview.
        pick(page, "unknown.csv")
        expect(page.locator("select[name=date]")).to_have_value("0")
        preview = page.locator(".imp-preview li").first
        expect(preview).to_contain_text("Kiosk Nord")
        page.locator("select[name=text]").select_option("2")
        expect(preview).to_contain_text("a")
        expect(preview).not_to_contain_text("Kiosk Nord")
        page.locator("select[name=text]").select_option("1")
        expect(preview).to_contain_text("Kiosk Nord")
        look(page, "columns")
        page.get_by_role("button", name="Cancel").click()

        # A known layout goes straight to the summary: choose, pick the file, import.
        pick(page, "da-bank.csv")
        expect(page.locator(".imp-counts")).to_be_visible()
        assert counts(page) == "5 new · 1 already in the app · 2 skipped · 1 money back", counts(page)
        assert len(stored(page)["purchases"]) == 1, "nothing is saved yet"

        # Correct one column, and see it in the summary.
        page.locator("button[name=columns]").click()
        page.locator("select[name=text]").select_option("5")
        expect(page.locator(".imp-preview")).to_contain_text("Bageriet Solsikken")
        page.locator("button[name=continue]").click()
        expect(page.locator(".imp-new")).to_contain_text("Betaling faktura")
        page.locator("button[name=columns]").click()
        page.locator("select[name=text]").select_option("4")
        page.locator("button[name=continue]").click()
        expect(page.locator(".imp-new")).to_contain_text("Lampehuset ApS")

        # The transfer can be ticked, and unticked again.
        transfer = page.locator(".imp-skipped li", has_text="Overførsel til opsparing")
        transfer.locator("input").click()
        expect(page.locator(".imp-counts")).to_contain_text("6 new")
        page.locator(".imp-new li", has_text="Overførsel til opsparing").locator("input").click()
        expect(page.locator(".imp-counts")).to_contain_text("5 new")
        page.locator(".imp-matched > summary").click()
        expect(page.locator(".imp-matched")).to_contain_text("matches Bageriet Solsikken")
        look(page, "review")

        page.locator("button[name=save]").click()
        expect(page.locator(".imp-done")).to_contain_text("5 purchases added.")
        look(page, "done")
        purchases = stored(page)["purchases"]
        assert len(purchases) == 6, len(purchases)
        assert next(p for p in purchases if p["id"] == "phone-1")["verified"]
        market = next(p for p in purchases if p["merchant"] == "Havnens Marked")
        assert market["refunded"] == 249.95, market

        tab(page, "purchases")
        for shop in ("Lampehuset ApS", "Cykelsmeden", "Café Fyrtårnet", "Kiosk Nord"):
            expect(page.locator(".purchase", has_text=shop)).to_be_visible()
        expect(page.locator(".purchase", has_text="Bageriet Solsikken")).to_have_count(1)
        expect(page.locator("main")).to_contain_text("1,299.00")
        shot(page, "import", "purchases")

        # The same file again: everything is there already.
        tab(page, "settings/import")
        expect(page.locator(".imp-done")).to_have_count(0)
        pick(page, "da-bank.csv")
        expect(page.locator(".imp-counts")).to_be_visible()
        assert counts(page) == "0 new · 7 already in the app · 2 skipped", counts(page)
        page.locator("button[name=save]").click()
        assert len(stored(page)["purchases"]) == 6

        # Undo, the newest first.
        for left, purchases_left in ((1, 6), (0, 1)):
            page.locator(".imp-history .btn").first.click()
            page.locator("dialog .btn.danger").click()
            expect(page.locator(".imp-history li")).to_have_count(left)
            assert len(stored(page)["purchases"]) == purchases_left
        only = stored(page)["purchases"][0]
        assert only["id"] == "phone-1" and only["mergedFrom"] == ["n1"] and "verified" not in only, only

        # A file that is no statement, and pasted text.
        page.locator("input[name=statement]").set_input_files(
            {"name": "statement.xlsx", "mimeType": "application/octet-stream", "buffer": b"PK\x03\x04\x00\x00"})
        expect(page.locator(".imp-error")).to_contain_text("not a text file")
        page.locator(".imp-paste > summary").click()
        page.locator("textarea[name=paste]").fill("Date,Description,Amount\n2026-12-02,Pier Coffee,-38.00\n")
        page.get_by_role("button", name="Read the text").click()
        expect(page.locator(".imp-counts")).to_contain_text("1 new")
        page.get_by_role("button", name="Cancel").click()

        # Without Pro the page shows the lock.
        state = stored(page)
        state["settings"]["pro"] = False
        seed(page, state)
        tab(page, "settings/import")
        expect(page.locator("main .card.locked")).to_be_visible()
        expect(page.locator("input[name=statement]")).to_have_count(0)
        shot(page, "import", "locked")


def danish(browser, url):
    with app(browser, url, scheme="dark") as (page, _):
        finish_setup(page)
        tab(page, "settings/import")
        pick(page, "foreign.csv")
        expect(page.locator(".imp-counts")).to_contain_text("3 nye")
        page.set_viewport_size({"width": 320, "height": 700})
        shot(page, "import", "da-review-320")
        page.locator("button[name=columns]").click()
        page.locator(".card details > summary").click()
        shot(page, "import", "da-columns-320")
        page.locator("button[name=continue]").click()
        page.set_viewport_size(PHONE)
        page.locator("button[name=save]").click()
        expect(page.locator(".imp-done")).to_contain_text("3 køb tilføjet.")
        shot(page, "import", "da-done")


def scenarios(browser, url):
    english(browser, url)
    danish(browser, url)


run(__file__, scenarios)
