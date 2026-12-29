"""Teaching a format: from an unrecognised notification to later purchases, a "not a purchase"
format, the list with its counts, and sharing, adding, editing and deleting a format."""
import json

from lib import PHONE, SHOTS, app, expect, finish_setup, no_overflow, notify, run, shot, stored, tab

BANK = "com.example.bank"


def open_log(page):
    tab(page, "settings")
    log = page.locator("section.card:has(ul.log)")
    details = log.locator("details")
    if details.get_attribute("open") is None:
        details.locator("summary").click()
    return log


def token(page, part, text):
    return page.locator(f".tokens.{part} button.tok", has_text=text).first


def looks(page, name):
    """Light and dark at 390 px, and 320 px."""
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        shot(page, "teach", f"{name}-{scheme}")
        page.set_viewport_size({"width": 320, "height": 700})
        no_overflow(page, f"{name} at 320px")
        shot(page, "teach", f"{name}-320-{scheme}")
        page.set_viewport_size(PHONE)
    page.emulate_media(color_scheme="light")


def scenarios(browser, url):
    for locale in ("da-DK", "en-GB"):
        with app(browser, url, locale=locale) as (page, _):
            finish_setup(page)
            page.evaluate("window.__spendFake.setAccess(true)")
            page.evaluate(f"(async () => (await import('./js/native.js')).Spend.setWatched({{ packages: ['{BANK}'] }}))()")
            notify(page, BANK, "Eksempel Bank", "Köp 79,00 kr Kiosk Exempel, kort *1234")
            notify(page, BANK, "Eksempel Bank", "Köp 129,00 kr Mataffären Exempel, kort *1234")

            log = open_log(page)
            expect(log.locator("a.teach-link")).to_have_count(2)
            shot(page, "teach", f"log-{locale}")
            log.locator("li", has_text="Mataffären").locator("a.teach-link").click()

            # The amount is guessed; the shop is two taps.
            expect(page.locator(".pick.amount strong")).to_have_text("129,00")
            expect(page.locator(".teach-save button")).to_be_disabled()
            # Only what is picked looks picked: the amount and its currency.
            expect(page.locator(".tok[aria-pressed=true]")).to_have_count(2)
            expect(token(page, "text", "Köp")).to_have_css("background-color", token(page, "text", "1234").evaluate(
                "e => getComputedStyle(e).backgroundColor"))
            if locale == "da-DK":
                looks(page, "start")
            token(page, "text", "Mataffären").click()
            token(page, "text", "Exempel").click()
            expect(page.locator(".pick.shop strong")).to_have_text("Mataffären Exempel")
            preview = page.locator(".teach-preview")
            expect(preview.locator(".teach-shop")).to_have_text("Mataffären Exempel")
            expect(preview.locator(".hero-number")).to_contain_text("129,00" if locale == "da-DK" else "129.00")
            expect(preview.locator(".teach-count")).to_contain_text("2")
            looks(page, f"picked-{locale}")

            # The amount can be picked again, and only a number will do.
            page.locator(".pick.amount").click()
            token(page, "text", "kort").click()
            expect(page.locator(".pick.amount strong")).to_have_text("129,00")
            token(page, "text", "129,00").click()
            page.locator(".teach-save button").click()
            page.wait_for_function("location.hash === '#settings/teach'")

            purchases = stored(page)["purchases"]
            assert sorted((p["amount"], p["merchant"]) for p in purchases) == [
                (79, "Kiosk Exempel"), (129, "Mataffären Exempel")], purchases
            rule = stored(page)["rules"][0]
            assert rule["text"] == "Köp {amount} {currency}{other} {shop}{stop}, kort", rule["text"]
            expect(page.locator(".teach-rule small").first).to_contain_text("2")
            page.wait_for_function("window.__spendFake.rules.data().rules.length === 1")
            assert "example" not in page.evaluate("window.__spendFake.rules.data().rules[0]")

            # Later notifications are recorded through the format, also with more text after them.
            notify(page, BANK, "Eksempel Bank", "Köp 1 045,50 kr Bageriet Exempel, kort *9999. Saldo 4 000 kr")
            page.wait_for_function("window.__spendFake.data().inbox.length === 0")
            page.wait_for_timeout(300)
            later = [p for p in stored(page)["purchases"] if p["merchant"] == "Bageriet Exempel"]
            assert later and later[0]["amount"] == 1045.5 and later[0]["rule"] == rule["id"], later
            tab(page, "settings/teach")
            expect(page.locator(".teach-rule small").first).to_contain_text("3")
            log = open_log(page)
            expect(log.locator(".teach-done")).to_have_count(2)

            # "Not a purchase", for a notification the built-in parser accepts.
            hold = "Reserved 500,00 kr at Hotel Eksempel"
            notify(page, BANK, "Eksempel Bank", hold, amount=500, merchant="Hotel Eksempel")
            page.wait_for_function("window.__spendFake.data().inbox.length === 0")
            before = len(stored(page)["purchases"])
            log = open_log(page)
            log.locator("li", has_text="Reserved").locator("a.teach-link").click()
            expect(page.locator("input[name=kind][value=ignore]")).to_be_checked()
            expect(page.locator(".teach-preview")).to_contain_text("Eksempel Bank")
            looks(page, f"ignore-{locale}")
            page.locator(".teach-save button").click()
            page.wait_for_function("location.hash === '#settings/teach'")
            page.wait_for_function("window.__spendFake.rules.data().rules.length === 2")
            notify(page, BANK, "Eksempel Bank", "Reserved 75,00 kr at Kiosk Exempel", amount=75, merchant="Kiosk Exempel")
            page.wait_for_timeout(300)
            assert len(stored(page)["purchases"]) == before
            assert page.evaluate("window.__spendFake.data().raw[0].parsed") is False
            # Another app's notification with the same words is not touched.
            notify(page, "com.example.wallet", "Eksempel Bank", "Reserved 76,00 kr at Kiosk", amount=76, merchant="Kiosk")
            page.wait_for_function("window.__spendFake.data().inbox.length === 0")
            page.wait_for_timeout(300)
            assert len(stored(page)["purchases"]) == before + 1

            tab(page, "settings/teach")
            expect(page.locator(".teach-rule")).to_have_count(2)
            looks(page, f"list-{locale}")

            # Reorder.
            first = stored(page)["rules"][0]["id"]
            page.locator(".teach-rule").first.locator(".teach-actions .btn").nth(1).click()
            page.wait_for_timeout(300)
            assert stored(page)["rules"][1]["id"] == first

            # Edit: the choices are as they were, and saving keeps the place and the id.
            card = page.locator(".teach-rule", has_text="kort")
            card.locator("a.btn").click()
            expect(page.locator(".pick.shop strong")).to_have_text("Mataffären Exempel")
            ids = [r["id"] for r in stored(page)["rules"]]
            page.locator(".teach-save button").click()
            page.wait_for_function("location.hash === '#settings/teach'")
            assert [r["id"] for r in stored(page)["rules"]] == ids

            # Share: the file holds the pattern only.
            page.locator(".teach-rule", has_text="kort").locator(".teach-actions button.btn:not(.danger)").last.click()
            dialog = page.locator("dialog")
            shared = dialog.locator("pre.teach-file").inner_text()
            assert json.loads(shared)["pkg"] == BANK and "Mataffären" not in shared and "129" not in shared, shared
            if locale == "da-DK":
                page.wait_for_timeout(400)
                page.screenshot(path=str(SHOTS / "teach-share.png"))
            with page.expect_download() as download:
                dialog.locator(".btn.primary").click()
            assert download.value.suggested_filename == "spendvice-format.json"

            # Delete, then add the shared file again.
            page.locator(".teach-rule", has_text="kort").locator(".btn.danger").click()
            page.locator("dialog .btn.danger").click()
            expect(page.locator(".teach-rule")).to_have_count(1)
            page.wait_for_function("window.__spendFake.rules.data().rules.length === 1")

            def add(text):
                page.locator("main > div > button.btn.big").last.click()
                page.locator("dialog textarea").fill(text)
                page.locator("dialog .btn.primary").click()

            add('{"spendvice": "format", "pattern": "(a+)+$"}')
            expect(page.locator("dialog")).to_have_count(0)
            expect(page.locator(".teach-rule")).to_have_count(1)
            page.locator("main > div > button.btn.big").last.click()
            page.locator("dialog input[type=file]").set_input_files(
                files=[{"name": "format.json", "mimeType": "application/json", "buffer": shared.encode()}])
            expect(page.locator("dialog textarea")).to_have_value(shared)
            if locale == "da-DK":
                page.wait_for_timeout(400)
                page.screenshot(path=str(SHOTS / "teach-import.png"))
            page.locator("dialog .btn.primary").click()
            page.locator("dialog .btn.primary").click()
            expect(page.locator(".teach-rule")).to_have_count(2)
            add(shared)
            expect(page.locator(".teach-rule")).to_have_count(2)

            # The added format reads as before. It has no example, so it cannot be edited.
            notify(page, BANK, "Eksempel Bank", "Köp 12,00 kr Kaffebar Exempel, kort *1234")
            page.wait_for_function("window.__spendFake.data().inbox.length === 0")
            page.wait_for_timeout(300)
            assert any(p["merchant"] == "Kaffebar Exempel" for p in stored(page)["purchases"])
            expect(page.locator(".teach-rule", has_text="kort").locator("a.btn")).to_have_count(0)

    # The shop is the title, a shop in Chinese, and a notification that is gone.
    with app(browser, url, scheme="dark") as (page, _):
        finish_setup(page)
        notify(page, "com.example.wallet", "Corner Deli", "105,00 SEK with Lønkonto")
        notify(page, BANK, "交易提醒", "您尾号1234的卡消费人民币35.00元，商户：示例咖啡")
        notify(page, BANK, "Card payment", "You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel")
        for part, name in (("Lønkonto", "wallet"), ("示例", "chinese"), ("Hotel", "bank")):
            open_log(page).locator("li", has_text=part).locator("a.teach-link").click()
            expect(page.locator(".teach-preview")).to_be_visible()
            expect(page.locator(".teach-save button")).to_be_enabled()
            shot(page, "teach", name)
        tab(page, "settings/teach/unknown")
        expect(page.locator("main .empty")).to_be_visible()
        tab(page, "settings/teach")
        shot(page, "teach", "empty")


run(__file__, scenarios)
