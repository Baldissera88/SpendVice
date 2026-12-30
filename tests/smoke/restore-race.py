"""A restore while a sync is under way: what the sync saves must not end up over the restored data."""
import json
import tempfile
from datetime import date
from pathlib import Path

from lib import app, expect, finish_setup, notify, phone, run, seed, stored, tab

# Holds back the completion of the transaction that stores the restored state, as a slow disk does,
# until window.__release() is called.
SLOW_DISK = """() => {
  const put = IDBObjectStore.prototype.put;
  const done = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
  IDBObjectStore.prototype.put = function (value, key) {
    const request = put.call(this, value, key);
    if (key === 'state' && value.purchases.some((p) => p.merchant === window.__slow)) {
      window.__slow = null;
      const tx = this.transaction;
      Object.defineProperty(tx, 'oncomplete', { set(fn) { done.set.call(tx, (e) => { window.__release = () => fn.call(tx, e); }); } });
    }
    return request;
  };
}"""

SHOP = "Kiosk Eksempel"


def backup_file(folder):
    today = date.today().isoformat()
    purchase = {"id": "p1", "at": f"{today}T09:00:00.000Z", "amount": 25, "currency": "DKK", "home": 25,
                "homeSource": "same", "merchant": SHOP, "category": "other"}
    # Today's rates come along, so that nothing after the restore asks for them and saves once more.
    state = {"v": 4, "purchases": [purchase], "rates": {"DKK": {today: {"EUR": 0.134}}},
             "settings": {"home": "DKK", "watchedSetupDone": True}}
    path = folder / "backup.json"
    path.write_text(json.dumps({"app": "spendvice", "v": 4, "exportedAt": f"{today}T10:00:00.000Z", "state": state}))
    return path


BOUGHT = "Bageri Prøve"


def buy(page, amount=45):
    notify(page, "dk.example.bank", "Bank", f"Du har betalt {amount},00 kr. hos {BOUGHT}", amount=amount, merchant=BOUGHT)


def restore_during_sync(browser, url, file, first_run, arrives=None, fails=False):
    """`arrives` says when a purchase is notified: while the restore waits for the running sync, or
    while the restored state is being written."""
    with app(browser, url, locale="en-US") as (page, _):
        if not first_run:
            finish_setup(page)
        state = stored(page) or page.evaluate("async () => (await import('./js/store.js')).defaultState()")
        state["rates"] = {}
        state["settings"]["home"] = "USD"

        # The sync at start-up waits for its rates.
        held, open_now = [], []
        page.route("https://api.frankfurter.dev/**", lambda route: route.fallback() if open_now else held.append(route))
        page.add_init_script(f"({SLOW_DISK})()")
        with page.expect_request("https://api.frankfurter.dev/**"):
            seed(page, state)
        assert stored(page)["settings"]["home"] == "USD" and not stored(page)["purchases"]

        if not first_run:
            tab(page, "settings/backup")
        page.locator("input[name=import]").set_input_files(str(file))
        expect(page.locator("dialog")).to_contain_text("Restore this backup?")
        page.evaluate("s => { window.__slow = s; }", SHOP)
        page.locator("dialog .btn", has_text="Replace").click()
        page.wait_for_timeout(300)
        # Nothing can be typed into the page that is about to be replaced, and the sheet can not be left.
        busy = page.locator("dialog[data-busy]")
        expect(busy).to_be_visible()
        assert page.evaluate("window.spendviceBack()")
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
        expect(busy).to_be_visible()
        if arrives == "waiting":
            buy(page)

        # The rates arrive in the middle of the restore, and the sync goes on and saves.
        open_now.append(True)
        assert held
        for route in held:
            route.fallback()
        page.wait_for_function("!!window.__release")
        page.wait_for_timeout(300)
        if arrives == "writing":
            buy(page)
            page.wait_for_timeout(300)
        page.evaluate("window.__release()")

        if first_run:
            expect(page.locator(".onboarding .eyebrow")).to_contain_text("2")
        else:
            page.wait_for_function("document.body.dataset.route === 'home'")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(300)
        expect(page.locator("dialog[data-busy]")).to_have_count(0)
        after = stored(page)
        got = ([p["merchant"] for p in after["purchases"]], after["settings"]["home"])
        wanted = [SHOP, BOUGHT] if arrives else [SHOP]
        assert got == (wanted, "DKK"), f"the restored backup was overwritten, or a purchase lost: {got}"


def failed_restore(browser, url, file):
    """Storing the restored state fails: an error is shown, the old data is back, nothing is lost."""
    with app(browser, url, locale="en-US") as (page, _):
        finish_setup(page)
        buy(page)
        page.wait_for_function("document.querySelector('.purchase')")
        tab(page, "settings/backup")
        page.locator("input[name=import]").set_input_files(str(file))
        expect(page.locator("dialog")).to_contain_text("Restore this backup?")
        # The failure is logged, which the harness would otherwise count against the run.
        page.evaluate("() => { console.warn = () => {}; }")
        page.evaluate("""shop => {
            const put = IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put = function (value, key) {
                if (key === 'state' && value.purchases.some((p) => p.merchant === shop)) throw new DOMException('full', 'QuotaExceededError');
                return put.call(this, value, key);
            };
        }""", SHOP)
        page.locator("dialog .btn", has_text="Replace").click()
        expect(page.locator("dialog")).to_contain_text("Could not save")
        page.locator("dialog .btn").first.click()
        buy(page, 60)
        page.wait_for_timeout(500)
        got = [(p["merchant"], p["amount"]) for p in stored(page)["purchases"]]
        assert got == [(BOUGHT, 45), (BOUGHT, 60)], got


def arrival_while_asked(browser, url, file, answer):
    """A purchase notified while the preview is open waits in the phone's inbox and ends up, once, in
    the state that is left. `answer`: "yes", "cancel" or "back"."""
    with app(browser, url, locale="en-US") as (page, _):
        finish_setup(page)
        tab(page, "settings/backup")
        page.locator("input[name=import]").set_input_files(str(file))
        expect(page.locator("dialog")).to_contain_text("Restore this backup?")
        buy(page)
        page.wait_for_timeout(500)
        assert len(phone(page)["inbox"]) == 1, "taken from the inbox while the question was open"
        assert not stored(page)["purchases"]
        if answer == "back":
            assert page.evaluate("window.spendviceBack()")
        else:
            page.locator("dialog .btn", has_text="Replace" if answer == "yes" else "Cancel").click()
        expect(page.locator("dialog")).to_have_count(0)
        page.wait_for_function("!window.__spendFake.data().inbox.length")
        page.wait_for_timeout(300)
        got = [p["merchant"] for p in stored(page)["purchases"]]
        assert got == ([SHOP, BOUGHT] if answer == "yes" else [BOUGHT]), got


def arrival_while_deleting(browser, url, delete):
    """The same for "Delete all data": kept when the answer is no; deleted with the rest when it is
    yes, without ever having been acknowledged."""
    with app(browser, url, locale="en-US") as (page, _):
        finish_setup(page)
        tab(page, "settings")
        page.locator("main .btn.danger", has_text="Delete all data").click()
        expect(page.locator("dialog")).to_be_visible()
        buy(page)
        page.wait_for_timeout(500)
        assert len(phone(page)["inbox"]) == 1 and not stored(page)["purchases"]
        if delete:
            page.locator("dialog input[name=confirm]").fill("DELETE")
            page.locator("dialog .btn.danger").click()
            page.wait_for_function("document.body.dataset.route === 'setup'")
            page.wait_for_timeout(300)
            assert not phone(page)["inbox"] and not (stored(page) or {}).get("purchases")
        else:
            page.locator("dialog .btn", has_text="Cancel").click()
            page.wait_for_function("!window.__spendFake.data().inbox.length")
            page.wait_for_timeout(300)
            got = [p["merchant"] for p in stored(page)["purchases"]]
            assert got == [BOUGHT], got


def scenarios(browser, url):
    file = backup_file(Path(tempfile.mkdtemp()))
    restore_during_sync(browser, url, file, first_run=False)
    restore_during_sync(browser, url, file, first_run=True)
    restore_during_sync(browser, url, file, first_run=False, arrives="waiting")
    restore_during_sync(browser, url, file, first_run=False, arrives="writing")
    failed_restore(browser, url, file)
    for answer in ("yes", "cancel", "back"):
        arrival_while_asked(browser, url, file, answer)
    arrival_while_deleting(browser, url, delete=False)
    arrival_while_deleting(browser, url, delete=True)


run(__file__, scenarios)
