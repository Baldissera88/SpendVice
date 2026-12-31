"""Two devices on one account, from end to end: the app's own engine, Drive transport and screens,
with the stand-in sign-in and one small Drive in memory for both.
"""
import json
import re
import tempfile
from contextlib import contextmanager
from pathlib import Path

from drive_fake import DriveFake
from lib import PHONE, expect, finish_setup, notify, run, stand_in, stored, tab

PASS = "red fox ran home"
SYNC = "async () => (await import('/js/sync/index.js')).Sync"
GOOGLE = "https://www.googleapis.com/**"


@contextmanager
def device(browser, url, drive):
    context = browser.new_context(viewport=PHONE, locale="en-GB")
    stand_in(context)
    context.route("https://api.frankfurter.dev/**", lambda route: route.abort())
    drive.install(context)
    errors = []
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(f"page: {e}"))
    page.on("console", lambda m: m.type == "error" and "Failed to load resource" not in m.text
            and errors.append(f"console: {m.text}"))
    page.goto(url)
    page.wait_for_function("document.body.dataset.route")
    finish_setup(page)
    try:
        yield page
        assert not errors, "browser errors:\n" + "\n".join(errors)
    finally:
        context.close()


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def sync_now(page):
    return page.evaluate(f"async () => {{ const s = await ({SYNC})(); try {{ return await s.now(); }} "
                         "catch (e) { return e.code; } }")


def status(page):
    return page.evaluate(f"async () => (await ({SYNC})()).status()")


def settle(a, b):
    """Both have sent and read everything."""
    for page in (a, b, a, b):
        done = sync_now(page)
        assert isinstance(done, dict) and not done.get("deferred"), done


def offline(page):
    page.context.route(GOOGLE, lambda route: route.abort())


def online(page):
    page.context.unroute(GOOGLE)


def purchases(page):
    return sorted((p["merchant"], p["amount"], p.get("note", "")) for p in stored(page)["purchases"])


def same(a, b):
    assert purchases(a) == purchases(b), (purchases(a), purchases(b))
    return purchases(a)


def paid(page, shop, amount):
    """A payment notification of the bank."""
    notify(page, "com.example.bank", "Eksempel Bank", f"{amount} kr. {shop}", amount=amount, merchant=shop)
    page.wait_for_function("""shop => new Promise((res) => { const r = indexedDB.open('spendvice'); r.onsuccess = () => {
        const g = r.result.transaction('kv').objectStore('kv').get('state');
        g.onsuccess = () => { r.result.close(); res(g.result.purchases.some((p) => p.merchant === shop)); }; }; })""", arg=shop)


def open_purchase(page, shop):
    tab(page, "purchases")
    page.locator(".purchase").filter(has_text=shop).click()
    expect(page.locator("dialog input[name=note]")).to_be_visible()


def note(page, shop, text):
    open_purchase(page, shop)
    page.locator("dialog input[name=note]").fill(text)
    page.locator("dialog .quick-save").click()
    expect(page.locator("dialog")).to_have_count(0)


def delete(page, shop):
    open_purchase(page, shop)
    page.locator("dialog .btn.danger").click()
    page.locator("dialog").last.get_by_role("button", name="Delete", exact=True).click()
    expect(page.locator("dialog")).to_have_count(0)


def passphrase(page, text, again=False):
    page.locator("input[name=syncWords]").fill(text)
    if again:
        page.locator("input[name=syncWords2]").fill(text)


def join(page, wrong=None):
    tab(page, "settings/sync")
    signin = button(page, "Sign in with Google")
    # Still signed in after a restore: the passphrase is asked for at once.
    expect(signin.or_(page.locator("input[name=syncWords]"))).to_be_visible()
    if signin.is_visible():
        signin.click()
    if wrong:
        passphrase(page, wrong)
        button(page, "Open and sync").click()
        expect(page.locator("main")).to_contain_text("That passphrase does not open your synced copies.")
        assert not status(page)["on"]
    passphrase(page, PASS)
    button(page, "Open and sync").click()
    expect(page.locator("main")).to_contain_text("Sync is on")
    page.wait_for_function(f"async () => {{ const s = (await ({SYNC})()).status(); return !!s.lastSync && !s.busy; }}")


def scenarios(browser, url):
    drive = DriveFake()
    with device(browser, url, drive) as a, device(browser, url, drive) as b:
        # Sign in on both: the first makes the passphrase, the second has to know it.
        paid(a, "Havne Café", 45)
        tab(a, "settings/sync")
        button(a, "Sign in with Google").click()
        passphrase(a, PASS, again=True)
        button(a, "Turn on sync").click()
        expect(a.locator("main")).to_contain_text("Sync is on")
        a.wait_for_function(f"async () => !!(await ({SYNC})()).status().lastSync")
        join(b, wrong="not the passphrase")
        assert same(a, b) == [("Havne Café", 45, "")]

        # Added on one, there on the other.
        paid(a, "Skovbo Marked", 120)
        settle(a, b)
        assert len(same(a, b)) == 2

        # Both edit the same purchase while apart: the later edit wins on both.
        offline(a)
        offline(b)
        note(a, "Skovbo Marked", "first")
        a.wait_for_timeout(50)
        note(b, "Skovbo Marked", "later")
        online(a)
        online(b)
        settle(a, b)
        assert ("Skovbo Marked", 120, "later") in same(a, b)

        # A sheet that is being typed in stays, and the news waits for it.
        open_purchase(a, "Havne Café")
        a.locator("dialog input[name=note]").fill("half typ")
        paid(b, "Rav Butik", 75)
        sync_now(b)
        done = sync_now(a)
        assert done["deferred"], done
        a.wait_for_timeout(1200)
        expect(a.locator("dialog input[name=note]")).to_have_value("half typ")
        assert len(purchases(a)) == 2
        button(a.locator("dialog"), "Cancel").click()
        # Taken in by itself once the sheet is closed.
        expect(a.locator(".purchases li").filter(has_text="Rav Butik")).to_have_count(1)
        settle(a, b)
        assert len(same(a, b)) == 3

        # Deleted on one, gone on the other.
        delete(b, "Rav Butik")
        settle(a, b)
        assert [p[0] for p in same(a, b)] == ["Havne Café", "Skovbo Marked"]

        # The same notification reaches both phones: one purchase on both.
        offline(a)
        offline(b)
        paid(a, "Kiosk Eksempel", 19)
        paid(b, "Kiosk Eksempel", 19)
        online(a)
        online(b)
        settle(a, b)
        assert [p[0] for p in same(a, b)].count("Kiosk Eksempel") == 1

        # One is away for a while, and both go on.
        offline(a)
        assert sync_now(a) == "offline"
        paid(a, "Bageriet Eksempel", 32)
        note(a, "Havne Café", "away")
        paid(b, "Godisboden Exempel", 55)
        delete(b, "Kiosk Eksempel")
        sync_now(b)
        online(a)
        settle(a, b)
        assert [p[0] for p in same(a, b)] == ["Bageriet Eksempel", "Godisboden Exempel", "Havne Café", "Skovbo Marked"]
        assert ("Havne Café", 45, "away") in purchases(b)

        restore(a, b)
        copies_deleted(a, b, drive)


def restore(a, b):
    """A restores a backup that holds 6 of 10, for itself only and then combined: nothing goes away."""
    for i in range(2):
        paid(a, f"Butik {i}", 200 + i)
    backup = a.evaluate("async (state) => (await import('/js/backup.js')).backupText(state)", stored(a))
    for i in range(2, 6):
        paid(a, f"Butik {i}", 200 + i)
    settle(a, b)
    assert len(same(a, b)) == 10
    assert len(json.loads(backup)["state"]["purchases"]) == 6

    path = Path(tempfile.mkdtemp()) / "backup.json"
    path.write_text(backup)
    tab(a, "settings/backup")
    a.locator("input[name=import]").set_input_files(str(path))
    sheet = a.locator("dialog")
    expect(sheet).to_contain_text("Sync is on: choose what the restore means for your other devices.")
    expect(button(sheet, "Only this device")).to_be_focused()
    button(sheet, "Only this device").click()
    a.wait_for_function("document.body.dataset.route === 'home'")
    a.wait_for_function(f"async () => (await ({SYNC})()).status().paused")
    assert len(purchases(a)) == 6 and not status(a)["on"]
    sync_now(b)
    assert len(purchases(b)) == 10

    # On again: asked before anything is exchanged, and combined.
    tab(a, "settings/sync")
    button(a, "Sign in with Google").click()
    passphrase(a, PASS)
    button(a, "Open and sync").click()
    sheet = a.get_by_role("dialog")
    expect(sheet).to_contain_text("A backup was loaded on this device. Nothing is exchanged before you choose.")
    button(sheet, "Combine").click()
    expect(a.locator("main")).to_contain_text("Sync is on")
    a.wait_for_function(f"async () => {{ const s = (await ({SYNC})()).status(); return !!s.lastSync && !s.busy && !s.choice; }}")
    settle(a, b)
    assert len(same(a, b)) == 10


def copies_deleted(a, b, drive):
    before = purchases(b)
    tab(a, "settings/sync")
    button(a, "Delete synced copies from Google Drive").click()
    sheet = a.get_by_role("dialog")
    sheet.locator("input[name=confirm]").fill("delete")
    sheet.get_by_role("button", name="Delete copies").click()
    a.get_by_role("dialog").get_by_role("button", name="Keep it").click()
    expect(button(a, "Sign in with Google")).to_be_visible()
    assert not drive.files, [f["name"] for f in drive.files.values()]
    assert sync_now(b) == "no-remote"
    tab(b, "settings/sync")
    expect(b.locator(".sync-trouble")).to_contain_text("The synced copies are no longer in your Google Drive")
    assert purchases(b) == before and purchases(a) == before
    assert not drive.files, "nothing is written back"


run(__file__, scenarios)
