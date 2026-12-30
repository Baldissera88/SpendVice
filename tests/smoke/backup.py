"""Automatic backup: choosing a folder, writing after changes, retention, passphrase,
restoring (also on a new phone) and the warning on Home."""
import json
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from lib import PHONE, app, expect, finish_setup, no_overflow, notify, run, seed, shot, stored, tab

PASS = "test passphrase 1"
PAGE = "settings/backup"


def files(page):
    return page.evaluate("window.__spendFake.backup.files()")


def wait_files(page, count):
    page.wait_for_function("n => window.__spendFake.backup.files().length === n", arg=count)


def buy(page, merchant, amount):
    notify(page, "com.example.bank", "Eksempel Bank", f"{amount} kr {merchant}", amount=amount, merchant=merchant)
    page.wait_for_function("window.__spendFake.data().inbox.length === 0")


def press(page, name):
    page.get_by_role("button", name=name, exact=True).click()


def shoot(page, name):
    """Light and dark at phone width, and the narrow phone."""
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        shot(page, "backup", f"{name}-{scheme}")
    page.emulate_media(color_scheme="light")
    page.set_viewport_size({"width": 320, "height": 700})
    no_overflow(page, f"{name} at 320px")
    shot(page, "backup", f"{name}-320")
    page.set_viewport_size(PHONE)


def set_passphrase(page):
    page.locator("input[name=encrypt]").click()
    first, second = page.locator("dialog input[name=passphrase]"), page.locator("dialog input[name=passphrase2]")
    first.fill("short")
    press(page, "Beskyt backupper")
    expect(page.locator("dialog [role=alert]")).to_have_text("Brug mindst 8 tegn.")
    first.fill(PASS)
    second.fill(PASS + "x")
    press(page, "Beskyt backupper")
    expect(page.locator("dialog [role=alert]")).to_have_text("De to er ikke ens.")
    second.fill(PASS)
    shot(page, "backup", "passphrase", full=False)
    press(page, "Beskyt backupper")
    expect(page.locator("dialog")).to_have_count(0)
    expect(page.locator("input[name=encrypt]")).to_be_checked()


def everyday(browser, url, folder):
    with app(browser, url) as (page, _):
        finish_setup(page)
        tab(page, PAGE)
        expect(page.locator(".backup-intro")).to_contain_text("Uden en backup")
        shoot(page, "intro")

        # A closed picker changes nothing.
        page.evaluate("window.__spendFake.backup.cancel()")
        press(page, "Vælg en mappe")
        expect(page.locator(".backup-intro")).to_be_visible()

        press(page, "Vælg en mappe")
        expect(page.locator(".backup-status")).to_contain_text("Ingen backup endnu")
        assert files(page) == [], "an empty app is not written"

        # The first change is backed up by itself.
        buy(page, "Corner Deli", 45)
        wait_files(page, 1)
        first = files(page)[0]
        assert first["name"].startswith("SpendVice-backup-") and json.loads(first["data"])["app"] == "spendvice"
        expect(page.locator(".backup-status")).to_contain_text("Seneste backup: i dag")
        expect(page.locator(".backup-status .state")).to_have_text("Virker")
        shoot(page, "working")

        # At most once a day.
        buy(page, "Kiosk Eksempel", 20)
        page.wait_for_timeout(500)
        assert [f["id"] for f in files(page)] == [first["id"]]

        # On demand, today's file is replaced. Files this install did not write are never deleted.
        for n in range(1, 5):
            day = (datetime.now() - timedelta(days=n)).strftime("%Y-%m-%d")
            page.evaluate("([n, d]) => window.__spendFake.backup.addFile(n, d, 1)", [f"SpendVice-backup-{day}.json", first["data"]])
        page.evaluate("window.__spendFake.backup.addFile('holiday.txt', 'x')")
        page.locator("select[name=keep]").select_option("3")
        press(page, "Tag backup nu")
        page.wait_for_function("() => window.__spendFake.backup.files().some((f) => f.data.includes('Kiosk Eksempel'))")
        assert len(files(page)) == 6
        names = sorted(f["name"] for f in files(page))
        assert names[-1] == "holiday.txt", names
        newest = next(f for f in files(page) if f["name"] == first["name"])
        assert len(json.loads(newest["data"])["state"]["purchases"]) == 2

        # With a passphrase the files can not be read.
        set_passphrase(page)
        page.wait_for_function("() => window.__spendFake.backup.files().some((f) => JSON.parse(f.data === 'x' ? '{}' : f.data).enc === 1)")
        sealed = next(f for f in files(page) if f["name"] == first["name"])
        assert "Corner Deli" not in sealed["data"] and PASS not in sealed["data"]
        assert PASS not in json.dumps(stored(page)), "the passphrase is not stored"
        assert page.evaluate("p => Object.values(localStorage).every((v) => !v.includes(p))", PASS)
        shoot(page, "protected")

        # Restore: wrong passphrase, then the right one, a preview, and only then the data.
        buy(page, "Godisboden Eksempel", 33)
        assert len(stored(page)["purchases"]) == 3
        page.locator(".backup-files button").first.click()
        field = page.locator("dialog input[name=passphrase]")
        field.fill("not the passphrase")
        press(page, "Åbn")
        expect(page.locator("dialog [role=alert]")).to_contain_text("Forkert adgangssætning")
        shot(page, "backup", "wrong-passphrase", full=False)
        page.locator("dialog input[name=passphrase]").fill(PASS)
        press(page, "Åbn")
        expect(page.locator("dialog")).to_contain_text("Gendan denne backup?")
        expect(page.locator("dialog")).to_contain_text("herunder 3 køb")
        shot(page, "backup", "preview", full=False)
        assert len(stored(page)["purchases"]) == 3
        press(page, "Erstat")
        page.wait_for_function("document.body.dataset.route === 'home'")
        expect(page.locator(".purchases li")).to_have_count(2)
        # The folder and the passphrase are still this phone's.
        backup = stored(page)["backup"]
        assert backup["folder"] == "SpendVice" and backup["encrypted"] is True, backup

        saved = folder / "sealed.json"
        saved.write_text(next(f for f in files(page) if f["name"] == first["name"])["data"])
        plain = folder / "plain.json"
        plain.write_text(first["data"])

        # A file that is no backup is refused and changes nothing.
        other = folder / "other.json"
        other.write_text('{"app":"something else"}')
        tab(page, PAGE)
        page.locator("input[name=import]").set_input_files(str(other))
        expect(page.locator("dialog")).to_contain_text("ikke en SpendVice-backup")
        press(page, "OK")
        assert len(stored(page)["purchases"]) == 2

        # Home warns after three days of failures.
        page.evaluate("window.__spendFake.backup.fail('NO_ACCESS')")
        state = stored(page)
        state["backup"]["failedSince"] = (datetime.now(timezone.utc) - timedelta(days=4)).isoformat()
        state["backup"]["error"] = "NO_ACCESS"
        seed(page, state)
        tab(page, "home")
        expect(page.locator(".backup-warning")).to_contain_text("Backup virker ikke")
        shoot(page, "home-warning")
        page.locator(".backup-warning").click()
        expect(page.locator(".backup-status .state")).to_have_text("Virker ikke")
        expect(page.locator(".backup-status")).to_contain_text("Vælg den igen")
        shoot(page, "broken")
        press(page, "Vælg en mappe")
        expect(page.locator(".backup-status .state")).to_have_text("Virker")
        tab(page, "home")
        expect(page.locator(".backup-warning")).to_have_count(0)

        # Delete all data takes the key along; the files stay in the folder.
        count = len(files(page))
        page.evaluate("window.__spendFake.setAccess(true)")
        tab(page, "settings")
        press(page, "Slet alle data")
        page.get_by_label("Skriv SLET for at bekræfte").fill("SLET")
        press(page, "Slet alt")
        expect(page.get_by_role("heading", name="Velkommen til SpendVice")).to_be_visible()
        assert len(files(page)) == count
        key = page.evaluate("async () => (await import('./js/backup-auto.js')).keyStore.get()")
        assert key is None
    return saved, plain


def new_phone(browser, url, sealed):
    """Restoring is offered on the first screen, before consent."""
    with app(browser, url) as (page, _):
        expect(page.locator(".restore-offer")).to_be_visible()
        shoot(page, "setup-offer")
        page.locator("input[name=import]").set_input_files(str(sealed))
        page.locator("dialog input[name=passphrase]").fill(PASS)
        press(page, "Åbn")
        press(page, "Erstat")
        expect(page.locator(".onboarding .eyebrow")).to_contain_text("2")
        assert stored(page)["backup"]["encrypted"] is True, "the next backup must not be plain"
        state = stored(page)
        assert len(state["purchases"]) == 2 and not state["settings"].get("consent"), state["settings"]
        press(page, "Jeg accepterer, fortsæt")
        press(page, "Fortsæt uden automatisk registrering")
        page.wait_for_function("document.body.dataset.route === 'home'")
        expect(page.locator(".purchases li")).to_have_count(2)
        tab(page, PAGE)
        press(page, "Vælg en mappe")
        wait_files(page, 1)
        assert json.loads(files(page)[0]["data"])["enc"] == 1 and "Corner Deli" not in files(page)[0]["data"]


def reinstalled(browser, url, plain):
    """The old folder is picked again: its backup is offered and never overwritten."""
    with app(browser, url, scheme="dark") as (page, _):
        finish_setup(page)
        tab(page, PAGE)
        day = datetime.now().strftime("%Y-%m-%d")
        page.evaluate("([n, d]) => window.__spendFake.backup.addFile(n, d)", [f"SpendVice-backup-{day}.json", plain.read_text()])
        press(page, "Vælg en mappe")
        expect(page.locator("dialog")).to_contain_text("Mappen indeholder en backup")
        shot(page, "backup", "found", full=False)
        press(page, "Se indholdet")
        press(page, "Erstat")
        page.wait_for_function("document.body.dataset.route === 'home'")
        expect(page.locator(".purchases li")).to_have_count(1)
        tab(page, PAGE)
        press(page, "Tag backup nu")
        wait_files(page, 2)
        assert files(page)[0]["data"] == plain.read_text()


def english(browser, url):
    with app(browser, url, locale="en-GB") as (page, _):
        finish_setup(page)
        tab(page, PAGE)
        press(page, "Choose a folder")
        buy(page, "Corner Deli", 45)
        wait_files(page, 1)
        expect(page.locator(".backup-status .state")).to_have_text("Working")
        press(page, "Stop using this folder")
        press(page, "Stop")
        expect(page.locator(".backup-intro")).to_be_visible()


def scenarios(browser, url):
    folder = Path(tempfile.mkdtemp())
    sealed, plain = everyday(browser, url, folder)
    new_phone(browser, url, sealed)
    reinstalled(browser, url, plain)
    english(browser, url)


run(__file__, scenarios)
