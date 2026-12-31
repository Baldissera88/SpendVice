"""Every question sync asks about which purchases count, and deleting the copies from wherever one
is signed in: two or three devices on one account, on the app's own engine, in English and Danish.
"""
import json
import re
import tempfile
from contextlib import contextmanager
from pathlib import Path

from drive_fake import DriveFake
from lib import PHONE, expect, finish_setup, no_overflow, notify, run, shot, stand_in, stored, tab

PASS = "red fox ran home"
SYNC = "async () => (await import('/js/sync/index.js')).Sync"

T = {
    "en": {
        "locale": "en-GB", "signin": "Sign in with Google", "create": "Turn on sync", "open": "Open and sync",
        "on": "Sync is on", "cancel": "Cancel", "combine": "Combine", "will": "Will be carried out when the device is online: Combine", "only": "Only this device",
        "replace": "Replace everywhere", "off": "Turn off on this device", "offyes": "Turn off", "choose": "Choose",
        "word": "replace", "delete": "Delete synced copies from Google Drive", "deleteyes": "Delete copies",
        "deleteword": "delete",
        "permission": "That may also sign SpendVice out on your other devices.", "keep": "Keep it", "another": "Use another account",
        "another_removed": "SpendVice’s permission for the previous account is removed.",
        "remove": "Remove permission", "removed_permission": "The permission is removed.",
        "paused": "Sync is turned off on this device. What you change now is sent when you turn it on again.",
        "own": "Sync is for your own devices. Two people cannot share one set of copies yet.",
        "all": "Trips, cash, goals, splits and rules are replaced too, not only purchases.",
        "preview_on": "Sync is on: choose what the restore means for your other devices.",
        "preview_paused": "Sync is turned off on this device. Combine or Replace everywhere is carried out when you turn it on.",
        "restored": "A backup was loaded on this device. Nothing is exchanged before you choose.",
        "waiting": "Nothing is synced until you have chosen what happens to your purchases.",
        "foreign": "The synced copies in test@example.test were not made from the data on this device.",
        "here": "There are {n} purchases on this device.", "there": "The synced copies come from 1 device.",
        "combined": "Combine puts all the purchases together: none is deleted, here or on your other devices.",
        "removed": "{n} purchases will be removed from your other devices.",
        "removed_one": "{n} purchase will be removed from your other devices.",
        "replaced": "Replace everywhere: your other devices get exactly what is on this device, and purchases that are not here are removed from them.",
        "remains": "Google still lists SpendVice as allowed to use its own folder. You can remove that at myaccount.google.com/permissions.",
    },
    "da": {
        "locale": "da-DK", "signin": "Log ind med Google", "create": "Slå synkronisering til", "open": "Åbn og synkroniser",
        "on": "Synkronisering er slået til", "cancel": "Annuller", "combine": "Læg sammen", "will": "Udføres, når enheden er online: Læg sammen", "only": "Kun denne enhed",
        "replace": "Erstat alle steder", "off": "Slå fra på denne enhed", "offyes": "Slå fra", "choose": "Vælg",
        "word": "erstat", "delete": "Slet synkroniserede kopier fra Google Drev", "deleteyes": "Slet kopierne",
        "deleteword": "slet",
        "permission": "Det kan også logge SpendVice ud på dine andre enheder.", "keep": "Behold den", "another": "Brug en anden konto",
        "another_removed": "SpendVices tilladelse til den forrige konto er fjernet.",
        "remove": "Fjern tilladelsen", "removed_permission": "Tilladelsen er fjernet.",
        "paused": "Synkronisering er slået fra på denne enhed. Det, du ændrer nu, sendes, når du slår den til igen.",
        "own": "Synkronisering er til dine egne enheder. To personer kan endnu ikke dele de samme kopier.",
        "all": "Rejser, kontanter, mål, delinger og regler erstattes også, ikke kun køb.",
        "preview_on": "Synkronisering er slået til: vælg, hvad gendannelsen betyder for dine andre enheder.",
        "preview_paused": "Synkronisering er slået fra på denne enhed. Læg sammen eller Erstat alle steder udføres, når du slår den til.",
        "restored": "Der er indlæst en sikkerhedskopi på denne enhed. Intet udveksles, før du har valgt.",
        "waiting": "Der synkroniseres intet, før du har valgt, hvad der skal ske med dine køb.",
        "foreign": "De synkroniserede kopier på test@example.test er ikke lavet ud fra dataene på denne enhed.",
        "here": "Der er {n} køb på denne enhed.", "there": "De synkroniserede kopier kommer fra {d} enhed.",
        "combined": "Læg sammen samler alle købene: intet slettes, hverken her eller på dine andre enheder.",
        "removed": "{n} køb fjernes fra dine andre enheder.",
        "removed_one": "{n} køb fjernes fra dine andre enheder.",
        "replaced": "Erstat alle steder: dine andre enheder får præcis det, der er på denne enhed, og køb, der ikke er her, fjernes fra dem.",
        "remains": "Google viser stadig, at SpendVice har lov til at bruge sin egen mappe. Du kan fjerne tilladelsen på myaccount.google.com/permissions.",
    },
}


@contextmanager
def device(browser, url, drive, w):
    context = browser.new_context(viewport=PHONE, locale=w["locale"])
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


def button(where, name):
    return where.get_by_role("button", name=name, exact=True)


def status(page):
    return page.evaluate(f"async () => (await ({SYNC})()).status()")


def sync_now(page):
    return page.evaluate(f"async () => {{ const s = await ({SYNC})(); try {{ return await s.now(); }} "
                         "catch (e) { return e.code; } }")


def settle(*pages):
    for page in pages * 2:
        sync_now(page)


def idle(page):
    page.wait_for_function(f"async () => {{ const s = (await ({SYNC})()).status(); "
                           "return !s.busy && !!s.lastSync && !s.choice; }")


def shops(page):
    return sorted(p["merchant"] for p in stored(page)["purchases"])


def paid(page, shop, amount=10):
    notify(page, "com.example.bank", "Eksempel Bank", f"{amount} kr. {shop}", amount=amount, merchant=shop)
    page.wait_for_function("""shop => new Promise((res) => { const r = indexedDB.open('spendvice'); r.onsuccess = () => {
        const g = r.result.transaction('kv').objectStore('kv').get('state');
        g.onsuccess = () => { r.result.close(); res(g.result.purchases.some((p) => p.merchant === shop)); }; }; })""", arg=shop)


def turn_on(page, w, create=False, passphrase=PASS):
    """Signs in and sends the passphrase. Any question that follows is left to the caller."""
    tab(page, "settings/sync")
    signin = button(page, w["signin"])
    expect(signin.or_(page.locator("input[name=syncWords]"))).to_be_visible()
    if signin.is_visible():
        signin.click()
    page.locator("input[name=syncWords]").fill(passphrase)
    if create:
        page.locator("input[name=syncWords2]").fill(passphrase)
    button(page, w["create"] if create else w["open"]).click()


def turn_off(page, w):
    tab(page, "settings/sync")
    button(page, w["off"]).click()
    button(page.get_by_role("dialog"), w["offyes"]).click()
    page.wait_for_function(f"async () => (await ({SYNC})()).status().paused")


def backup_of(page):
    path = Path(tempfile.mkdtemp()) / "backup.json"
    path.write_text(page.evaluate("async (state) => (await import('/js/backup.js')).backupText(state)", stored(page)))
    return str(path)


def restore(page, path):
    """Opens the preview of a restore."""
    tab(page, "settings/backup")
    page.locator("input[name=import]").set_input_files(path)
    sheet = page.get_by_role("dialog")
    expect(sheet).to_be_visible()
    return sheet


def fits(page, name):
    """The open question at 390 and 320 px and with 200 % text: nothing sideways, every answer reachable."""
    for width in (390, 320):
        page.set_viewport_size({"width": width, "height": 800})
        no_overflow(page, f"{name} at {width}px")
    page.evaluate("""() => {
        const all = [...document.querySelectorAll('body, body *')].filter((e) => !(e instanceof SVGElement));
        const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
        all.forEach((e, i) => e.style.setProperty('font-size', `${sizes[i] * 2}px`, 'important'));
    }""")
    cut = page.evaluate("""() => [...document.querySelectorAll('dialog[open], dialog[open] :is(p, h2, .btn)')]
        .filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 40))""")
    assert not cut, f"{name}: cut off at 200 %: {cut}"
    last = page.locator("dialog[open] .dialog-actions .btn").last
    last.scroll_into_view_if_needed()
    expect(last).to_be_in_viewport()
    shot(page, "sync", f"{name}-200", full=False)
    page.evaluate("() => document.querySelectorAll('body, body *').forEach((e) => e.style.removeProperty('font-size'))")
    page.set_viewport_size(PHONE)


def confirm_replace(page, w, removed):
    sheet = page.get_by_role("dialog")
    expect(sheet).to_contain_text(w["removed_one" if removed == 1 else "removed"].format(n=removed))
    go = button(sheet, w["replace"])
    expect(go).to_be_disabled()
    expect(button(sheet, w["cancel"])).to_be_focused()
    sheet.locator("input[name=confirm]").fill(w["word"])
    expect(go).to_be_enabled()
    return go


# ---------- A restore while sync is on ----------

def restores(browser, url, lang):
    w = T[lang]
    drive = DriveFake()
    with device(browser, url, drive, w) as a, device(browser, url, drive, w) as b:
        paid(a, "Havne Café")
        turn_on(a, w, create=True)
        expect(a.locator("main")).to_contain_text(w["on"])
        expect(a.locator("main")).to_contain_text(w["own"])
        idle(a)
        turn_on(b, w)
        idle(b)
        old = backup_of(a)
        paid(a, "Skovbo Marked")
        paid(a, "Rav Butik")
        settle(a, b)
        assert len(shops(b)) == 3

        # The preview: three answers, the harmless one has the focus, Cancel changes nothing.
        sheet = restore(a, old)
        for text in (w["preview_on"], w["replaced"]):
            expect(sheet).to_contain_text(text)
        expect(button(sheet, w["only"])).to_be_focused()
        shot(a, "sync", f"restore-{lang}", full=False)
        fits(a, f"restore-{lang}")
        button(sheet, w["cancel"]).click()
        assert len(shops(a)) == 3 and status(a)["on"] and not status(a)["choice"]

        # Combine: what the backup lacked stays, everywhere.
        button(restore(a, old), w["combine"]).click()
        a.wait_for_function("document.body.dataset.route === 'home'")
        idle(a)
        settle(a, b)
        assert shops(a) == shops(b) == ["Havne Café", "Rav Butik", "Skovbo Marked"], (shops(a), shops(b))

        # Replace everywhere: counted, typed; Cancel goes back to the preview.
        button(restore(a, old), w["replace"]).click()
        confirm_replace(a, w, 2)
        fits(a, f"replace-{lang}")
        button(a.get_by_role("dialog"), w["cancel"]).click()
        sheet = a.get_by_role("dialog")
        expect(sheet).to_contain_text(w["preview_on"])
        assert len(shops(a)) == 3, "nothing is restored before the word"
        button(sheet, w["replace"]).click()
        confirm_replace(a, w, 2).click()
        a.wait_for_function("document.body.dataset.route === 'home'")
        idle(a)
        settle(a, b)
        assert shops(a) == shops(b) == ["Havne Café"], (shops(a), shops(b))


# ---------- Paused ----------

def paused(browser, url, lang):
    w = T[lang]
    drive = DriveFake()
    with device(browser, url, drive, w) as a, device(browser, url, drive, w) as b:
        paid(a, "Havne Café")
        turn_on(a, w, create=True)
        idle(a)
        turn_on(b, w)
        idle(b)

        # Changes made while paused are sent when it is on again; nothing is undone or asked.
        turn_off(a, w)
        expect(a.locator("main")).to_contain_text(w["paused"])
        expect(a.locator("main")).to_contain_text(w["own"])
        shot(a, "sync", f"paused-{lang}")
        for width in (390, 320):
            a.set_viewport_size({"width": width, "height": 800})
            no_overflow(a, f"paused at {width}px")
        a.set_viewport_size(PHONE)
        paid(a, "Skovbo Marked")
        paid(b, "Rav Butik")
        sync_now(b)
        assert shops(b) == ["Havne Café", "Rav Butik"]
        turn_on(a, w)
        expect(a.locator("main")).to_contain_text(w["on"])
        expect(a.get_by_role("dialog")).to_have_count(0)
        idle(a)
        settle(a, b)
        assert shops(a) == shops(b) == ["Havne Café", "Rav Butik", "Skovbo Marked"], (shops(a), shops(b))

        # A restore while paused, "Combine": kept, and carried out when it is turned on.
        old = backup_of(a)
        paid(a, "Kiosk Eksempel")
        settle(a, b)
        turn_off(a, w)
        sheet = restore(a, old)
        expect(sheet).to_contain_text(w["preview_paused"])
        button(sheet, w["combine"]).click()
        a.wait_for_function("document.body.dataset.route === 'home'")
        assert "Kiosk Eksempel" not in shops(a)
        turn_on(a, w)
        expect(a.locator("main")).to_contain_text(w["on"])
        expect(a.get_by_role("dialog")).to_have_count(0)
        idle(a)
        settle(a, b)
        assert "Kiosk Eksempel" in shops(a) and shops(a) == shops(b), (shops(a), shops(b))

        # "Only this device": asked again when turned on; Cancel exchanges nothing, however often.
        old = backup_of(a)
        paid(a, "Bageriet Eksempel")
        settle(a, b)
        button(restore(a, old), w["only"]).click()
        a.wait_for_function(f"async () => (await ({SYNC})()).status().paused")
        here, there = shops(a), shops(b)
        assert len(here) + 1 == len(there)
        turn_on(a, w)
        sheet = a.get_by_role("dialog")
        for text in (w["restored"], w["here"].format(n=len(here)), w["replaced"]):
            expect(sheet).to_contain_text(text)
        expect(button(sheet, w["only"])).to_be_focused()
        shot(a, "sync", f"question-restored-{lang}", full=False)
        fits(a, f"question-restored-{lang}")
        button(sheet, w["cancel"]).click()
        expect(a.get_by_role("dialog")).to_have_count(0)
        sync_now(a)
        sync_now(b)
        assert shops(a) == here and shops(b) == there

        # "Only this device" once more: off again, still nothing exchanged.
        turn_on(a, w)
        button(a.get_by_role("dialog"), w["only"]).click()
        expect(button(a, w["signin"])).to_be_visible()
        assert status(a)["paused"] and shops(a) == here and shops(b) == there

        # And at last "Replace everywhere".
        turn_on(a, w)
        button(a.get_by_role("dialog"), w["replace"]).click()
        # With the copies open it is asked with what would go. Cancel keeps it waiting.
        expect(a.get_by_role("dialog")).to_contain_text(w["all"])
        confirm_replace(a, w, 1)
        button(a.get_by_role("dialog"), w["cancel"]).click()
        sheet = a.get_by_role("dialog")
        expect(sheet).to_contain_text(w["restored"])
        button(sheet, w["cancel"]).click()
        expect(a.get_by_role("dialog")).to_have_count(0)
        sync_now(a)
        sync_now(b)
        assert shops(a) == here and shops(b) == there
        turn_on(a, w)
        button(a.get_by_role("dialog"), w["replace"]).click()
        confirm_replace(a, w, 1).click()
        expect(a.locator("main")).to_contain_text(w["on"])
        idle(a)
        settle(a, b)
        assert shops(a) == shops(b) == here, (shops(a), shops(b))


# ---------- A choice that waits on the page while sync is on ----------

def waiting(browser, url, lang):
    w = T[lang]
    drive = DriveFake()
    with device(browser, url, drive, w) as a:
        paid(a, "Havne Café")
        turn_on(a, w, create=True)
        idle(a)
        # A restore that was never answered, as when the app is closed in between.
        a.evaluate(f"async () => {{ const s = await ({SYNC})(); await s.restoring({{ state: (await (async () => "
                   "new Promise((res) => { const r = indexedDB.open('spendvice'); r.onsuccess = () => { const g = "
                   "r.result.transaction('kv').objectStore('kv').get('state'); g.onsuccess = () => res(g.result); }; }))()) }); }")
        tab(a, "home")
        expect(a.locator(".sync-warning")).to_be_visible()
        a.locator(".sync-warning").click()
        expect(a.locator(".sync-pending")).to_contain_text(w["waiting"])
        shot(a, "sync", f"waiting-{lang}")
        # Answered without a connection: it says what will happen, and Home does not ask for anything.
        a.context.route("https://www.googleapis.com/**", lambda route: route.abort())
        button(a, w["choose"]).click()
        button(a.get_by_role("dialog"), w["combine"]).click()
        expect(a.locator(".sync-pending")).to_be_hidden()
        expect(a.locator(".sync-later")).to_have_text(w["will"])
        shot(a, "sync", f"will-run-{lang}")
        tab(a, "home")
        expect(a.locator(".sync-warning")).to_have_count(0)
        a.context.unroute("https://www.googleapis.com/**")
        sync_now(a)
        tab(a, "settings/sync")
        expect(a.locator(".sync-later")).to_be_hidden()
        idle(a)


# ---------- Copies that were not made from this device ----------

def foreign(browser, url, lang):
    w = T[lang]
    drive = DriveFake()
    with device(browser, url, drive, w) as a, device(browser, url, drive, w) as b:
        paid(a, "Havne Café")
        turn_on(a, w, create=True)
        idle(a)
        paid(b, "Godisboden Exempel")
        paid(b, "Rav Butik")
        turn_on(b, w)
        sheet = b.get_by_role("dialog")
        for text in (w["foreign"], w["here"].format(n=2), w["there"].format(d=1, n=1), w["combined"]):
            expect(sheet).to_contain_text(text)
        expect(button(sheet, w["cancel"])).to_be_focused()
        shot(b, "sync", f"question-foreign-{lang}", full=False)
        fits(b, f"question-foreign-{lang}")
        before = dict((k, f["data"]) for k, f in drive.files.items())
        button(sheet, w["cancel"]).click()
        expect(b.locator("input[name=syncWords]")).to_have_value("•" * len(PASS))
        assert not status(b)["on"] and shops(b) == ["Godisboden Exempel", "Rav Butik"]
        assert before == dict((k, f["data"]) for k, f in drive.files.items()), "nothing was written"
        button(b, w["open"]).click()
        button(b.get_by_role("dialog"), w["combine"]).click()
        expect(b.locator("main")).to_contain_text(w["on"])
        idle(b)
        settle(a, b)
        assert shops(a) == shops(b) == ["Godisboden Exempel", "Havne Café", "Rav Butik"], (shops(a), shops(b))


# ---------- Deleting the copies without the passphrase ----------

def delete_copies(page, w, remove=None):
    page.locator("main").get_by_role("button", name=w["delete"]).click()
    sheet = page.get_by_role("dialog")
    expect(sheet).to_contain_text(w["remains"])
    expect(button(sheet, w["cancel"])).to_be_focused()
    expect(button(sheet, w["deleteyes"])).to_be_disabled()
    sheet.locator("input[name=confirm]").fill(w["deleteword"])
    button(sheet, w["deleteyes"]).click()
    sheet = page.get_by_role("dialog")
    expect(sheet).to_contain_text(w["permission"])
    expect(button(sheet, w["keep"])).to_be_focused()
    if remove:
        page.evaluate("ok => window.__spendFake.account.revokes(ok)", remove == "works")
        button(sheet, w["remove"]).click()
        if remove == "fails":
            link = page.get_by_role("dialog").get_by_role("link", name="myaccount.google.com/permissions")
            expect(link).to_have_attribute("href", "https://myaccount.google.com/permissions")
            shot(page, "sync", "permission-kept", full=False)
            page.get_by_role("dialog").locator(".dialog-actions .btn").click()
        else:
            expect(page.locator("#toast")).to_have_text(w["removed_permission"])
    else:
        button(sheet, w["keep"]).click()
    expect(button(page, w["signin"])).to_be_visible()


def forgotten(browser, url, lang):
    w = T[lang]
    drive = DriveFake()
    with device(browser, url, drive, w) as a, device(browser, url, drive, w) as b:
        paid(a, "Havne Café")
        turn_on(a, w, create=True)
        idle(a)
        # Another device that never knew the passphrase: signed in is enough.
        tab(b, "settings/sync")
        button(b, w["signin"]).click()
        expect(b.locator("input[name=syncWords]")).to_be_visible()
        for width in (390, 320):
            b.set_viewport_size({"width": width, "height": 800})
            no_overflow(b, f"passphrase page at {width}px")
        b.set_viewport_size(PHONE)
        shot(b, "sync", f"forgotten-{lang}")
        delete_copies(b, w, remove="fails")
        assert not drive.files, [f["name"] for f in drive.files.values()]
        assert sync_now(a) == "no-remote"

        # Paused, and signed in again.
        tab(a, "settings/sync")
        button(a.locator(".sync-trouble"), w["off"]).click()
        turn_on(a, w, create=True)
        idle(a)
        turn_off(a, w)
        button(a, w["signin"]).click()
        expect(a.locator("input[name=syncWords]")).to_be_visible()
        delete_copies(a, w, remove="works")
        assert not drive.files and shops(a) == ["Havne Café"]


def another_account(browser, url, lang):
    w = T[lang]
    drive = DriveFake()
    with device(browser, url, drive, w) as page:
        tab(page, "settings/sync")
        button(page, w["signin"]).click()
        expect(page.locator("input[name=syncWords]")).to_be_visible()
        for email, works in (("other@example.test", True), ("third@example.test", False)):
            page.evaluate("([email, ok]) => { window.__spendFake.account.pick(email); window.__spendFake.account.revokes(ok); }",
                          [email, works])
            button(page, w["another"]).click()
            if works:
                expect(page.locator("#toast")).to_have_text(w["another_removed"])
            else:
                expect(page.get_by_role("dialog").get_by_role("link")).to_have_text("myaccount.google.com/permissions")
                page.get_by_role("dialog").locator(".dialog-actions .btn").click()
            expect(page.locator("main")).to_contain_text(email)


def scenarios(browser, url):
    for lang in ("en", "da"):
        restores(browser, url, lang)
        paused(browser, url, lang)
        waiting(browser, url, lang)
        foreign(browser, url, lang)
        forgotten(browser, url, lang)
        another_account(browser, url, lang)


run(__file__, scenarios)
