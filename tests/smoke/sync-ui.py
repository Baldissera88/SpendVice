"""Settings → Sync, the line on Home and "I already use SpendVice" in the first run, on the app's own
engine and Drive transport, with the stand-in sign-in and a small Drive in memory.
"""
import re
from contextlib import contextmanager

from drive_fake import DriveFake
from lib import seed, PHONE, expect, finish_setup, no_overflow, run, shot, stand_in, stored, tab

PASS = "red fox ran home"
SYNC = "async () => (await import('/js/sync/index.js')).Sync"
JOIN = "I already use SpendVice on another device"
JOIN_DA = "Jeg bruger allerede SpendVice på en anden enhed"


@contextmanager
def app(browser, url, drive, locale="en-GB", test=True, scheme="light"):
    """A phone on the account of `drive`. Refused requests are part of these tests, so the console's
    note about them is allowed, as are the app's own warnings; errors in the page are not."""
    context = browser.new_context(viewport=PHONE, locale=locale, color_scheme=scheme)
    if test:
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
    try:
        yield page
        assert not errors, "browser errors:\n" + "\n".join(errors)
    finally:
        context.close()


# ---------- Helpers ----------

def main(page):
    return page.locator("main")


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def sync_now(page):
    """A run that nobody asked for on the screen."""
    return page.evaluate(f"async () => {{ const s = await ({SYNC})(); try {{ return await s.now(); }} "
                         "catch (e) { return e.code; } }")


def account(page, call):
    page.evaluate(f"window.__spendFake.account.{call}")


def status(page):
    return page.evaluate(f"async () => (await ({SYNC})()).status()")


DOT = "•"


def add_purchase(page, shop, amount):
    tab(page, "home")
    page.get_by_role("button", name=re.compile(r"^\+")).click()
    page.get_by_label(re.compile("^(Shop|Butik)$")).fill(shop)
    page.get_by_label(re.compile("^(Amount|Beløb)$")).fill(amount)
    button(page, "Save" if page.locator("html").get_attribute("lang").startswith("en") else "Gem").click()
    expect(page.locator(".purchases li").filter(has_text=shop)).to_have_count(1)


def phone_with_sync(page, shop="Corner Deli", passphrase=PASS):
    """A set up phone that is the first of its account, with one purchase."""
    finish_setup(page)
    add_purchase(page, shop, "45")
    tab(page, "settings/sync")
    button(page, "Sign in with Google").click()
    page.locator("input[name=syncWords]").fill(passphrase)
    page.locator("input[name=syncWords2]").fill(passphrase)
    button(page, "Turn on sync").click()
    expect(main(page)).to_contain_text("Sync is on")
    page.wait_for_function(f"async () => !!(await ({SYNC})()).status().lastSync")


def narrow(page, where):
    for width in (390, 320):
        page.set_viewport_size({"width": width, "height": 800})
        no_overflow(page, f"{where} at {width}px")
    page.set_viewport_size(PHONE)


def large_text(page, where):
    """200 % system font size, as Android's WebView applies it."""
    page.set_viewport_size({"width": 320, "height": 800})
    page.evaluate("""() => {
        const all = [...document.querySelectorAll('body, body *')].filter((e) => !(e instanceof SVGElement));
        const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
        all.forEach((e, i) => e.style.setProperty('font-size', `${sizes[i] * 2}px`, 'important'));
    }""")
    no_overflow(page, f"{where} at 200 %")
    cut = page.evaluate("""() => [...document.querySelectorAll('main .btn, main h1, main h2, main p, main li')]
        .filter((e) => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 40))""")
    assert not cut, f"{where}: cut off at 200 %: {cut}"
    shot(page, "sync", f"{where}-200")
    page.evaluate("() => document.querySelectorAll('body, body *').forEach((e) => e.style.removeProperty('font-size'))")
    page.set_viewport_size(PHONE)


# ---------- The first device, in Danish ----------

def danish(browser, url):
    drive = DriveFake()
    with app(browser, url, drive, locale="da-DK") as page:
        finish_setup(page)
        tab(page, "settings")
        page.locator("a[href='#settings/sync']").click()
        expect(main(page)).to_contain_text("Synkronisering holder dine køb ens på dine telefoner og din computer.")
        expect(main(page)).to_contain_text(
            "SpendVice har ingen server: krypterede kopier gemmes i dit eget Google Drev, og kun din adgangssætning kan åbne dem.")
        shot(page, "sync", "off-da")
        narrow(page, "off")

        account(page, "cancel()")
        button(page, "Log ind med Google").click()
        expect(main(page)).to_contain_text("Du blev ikke logget ind. Intet er ændret.")

        button(page, "Log ind med Google").click()
        expect(page.get_by_role("heading", name="Vælg en adgangssætning til synkronisering")).to_be_visible()
        expect(main(page)).to_contain_text(
            "Skriv den ned: uden den kan dine synkroniserede kopier ikke åbnes, og ingen kan nulstille den.")
        expect(main(page)).to_contain_text("Logget ind som test@example.test")
        first, second = page.locator("input[name=syncWords]"), page.locator("input[name=syncWords2]")
        # Nothing a password manager takes for a password to keep: a text field that holds dots.
        for node in (first, second):
            expect(node).to_have_attribute("autocomplete", "off")
            expect(node).to_have_attribute("type", "text")
            expect(node).to_have_attribute("autocapitalize", "off")
            expect(node).to_have_attribute("autocorrect", "off")
            expect(node).to_have_attribute("spellcheck", "false")
        assert page.locator("input[type=password]").count() == 0
        expect(main(page)).to_contain_text("Gem den ikke i din Google-konto.")
        expect(main(page)).to_contain_text("Mindst 12 tegn. Fire ord eller flere er et godt valg.")
        create = button(page, "Slå synkronisering til")

        create.click()
        expect(main(page)).to_contain_text("Skriv din adgangssætning til synkronisering.")
        first.fill("kort")
        create.click()
        expect(main(page)).to_contain_text("Brug mindst 12 tegn.")
        expect(first).to_be_focused()
        for trivial in ("a a a a", "123456789012", "aaaaaaaaaaaa", "password1234"):
            first.fill(trivial)
            create.click()
            expect(main(page)).to_contain_text("Kun tal, gentagelser og almindelige adgangskoder er ikke nok.")
        button(page, "Foreslå en").click()
        words = first.input_value()
        assert len(words.split()) == 5 and second.input_value() == words, words
        expect(main(page)).to_contain_text("Et forslag: fem tilfældige ord.")
        shot(page, "sync", "suggest-da")
        button(page, "Skjul adgangssætningen").click()
        first.fill(PASS)
        second.fill(PASS + "x")
        create.click()
        expect(main(page)).to_contain_text("De to er ikke ens.")
        expect(second).to_be_focused()

        def words_in(node, text):
            """Dots while masked, the words when shown, dots again."""
            expect(node).to_have_value(DOT * len(text))
            button(page, "Vis adgangssætningen").click()
            expect(node).to_have_value(text)
            button(page, "Skjul adgangssætningen").click()
            expect(node).to_have_value(DOT * len(text))

        words_in(first, PASS)
        # Typing, deleting, inserting and replacing a selection in the masked field.
        second.fill("")
        second.press_sequentially("blå cykel")
        for key in ("Home", "ArrowRight", "ArrowRight", "ArrowRight", "Delete", "Backspace"):
            second.press(key)
        second.press_sequentially("å-")
        second.press("End")
        second.press("Shift+ArrowLeft")
        second.press_sequentially("L")
        words_in(second, "blå-cykeL")
        # Characters outside the basic plane: one dot each, and never cut in half.
        page.context.grant_permissions(["clipboard-read", "clipboard-write"])
        page.evaluate("navigator.clipboard.writeText('1\U0001F600' + '2')")
        second.fill("")
        second.press_sequentially("ab\U0001F600")
        expect(second).to_have_value(DOT * 3)
        second.press("Backspace")
        second.press_sequentially("x")
        words_in(second, "abx")
        second.press("End")
        second.press("Control+V")
        words_in(second, "abx1\U0001F6002")
        second.press("End")
        second.press("ArrowLeft")
        second.press("ArrowLeft")
        second.press_sequentially("Y")
        second.press("Delete")
        words_in(second, "abx1Y2")
        second.press("End")
        second.press("ArrowLeft")
        second.press("Control+V")
        words_in(second, "abx1Y1\U0001F60022")
        second.press("Home")
        second.press_sequentially("\U0001F388")
        second.press("ArrowRight")
        second.press("Backspace")
        words_in(second, "\U0001F388bx1Y1\U0001F60022")
        second.press("Home")
        second.press("Shift+ArrowRight")
        second.press_sequentially("z")
        words_in(second, "zbx1Y1\U0001F60022")
        # Half a character, however it got there, is refused.
        first.evaluate("e => { e.value = 'en lang saetning \\uD83D'; e.dispatchEvent(new Event('input')); }")
        create.click()
        expect(main(page)).to_contain_text("Adgangssætningen indeholder et ødelagt tegn.")
        first.fill(PASS)
        # What the accessibility tree holds, with the field in focus and not: never the words.
        tree = page.context.new_cdp_session(page)
        for focus in (True, False):
            second.fill("hemmelige ord her")
            if focus:
                second.focus()
            else:
                first.focus()
            nodes = str(tree.send("Accessibility.getFullAXTree")["nodes"])
            assert "hemmelige" not in nodes and PASS not in nodes and DOT * 4 in nodes
        second.focus()
        page.keyboard.press("Control+A")
        page.keyboard.press("Control+Z")
        expect(second).to_have_value(DOT * 17)

        # Half typed, while the app redraws by itself and syncs.
        second.fill("halvt skre")
        second.evaluate("e => e.setSelectionRange(4, 4)")
        page.evaluate("window.dispatchEvent(new Event('languagechange'))")
        page.evaluate("window.__spendFake.notify({ pkg: 'x', title: 'y' })")
        sync_now(page)
        page.wait_for_timeout(600)
        expect(first).to_have_value(DOT * len(PASS))
        expect(second).to_have_value(DOT * len("halvt skre"))
        expect(second).to_be_focused()
        words_in(second, "halvt skre")
        shot(page, "sync", "create-da")
        narrow(page, "create")

        second.fill(PASS)
        second.press("Enter")
        expect(main(page)).to_contain_text("Synkronisering er slået til")
        expect(page.locator(".sync-last")).to_have_text("Sidst synkroniseret lige nu")
        expect(page.locator(".sync-devices li")).to_have_count(1)
        expect(page.locator(".sync-devices li")).to_contain_text("Denne enhed")
        assert len(drive.named("meta.svsync")) == 1 and len(drive.files) == 2
        # Neither the passphrase nor what it protects is kept in the page or the state.
        assert PASS not in str(stored(page)) and page.locator("input.sync-secret").count() == 0
        assert not any(PASS.encode() in f["data"] for f in drive.files.values())

        button(page, "Synkroniser nu").click()
        expect(page.locator(".sync-result")).to_have_text("Alt er opdateret")
        name = page.get_by_label("Navnet på denne enhed")
        name.fill("")
        button(page, "Omdøb").click()
        expect(main(page)).to_contain_text("Skriv et navn.")
        name.fill("Min telefon")
        sync_now(page)
        expect(name).to_have_value("Min telefon")
        name.press("Enter")
        expect(page.locator(".sync-devices li strong")).to_have_text("Min telefon")
        shot(page, "sync", "on-da")
        narrow(page, "on")

        # Delete the copies: only after the word has been typed.
        page.get_by_role("button", name="Slet synkroniserede kopier fra Google Drev").click()
        sheet = page.get_by_role("dialog")
        expect(sheet).to_contain_text("synkronisering stopper på dine andre enheder. Hver enhed beholder sine egne data.")
        confirm = sheet.get_by_role("button", name="Slet kopierne")
        expect(confirm).to_be_disabled()
        expect(sheet.get_by_role("button", name="Annuller")).to_be_focused()
        sheet.locator("input[name=confirm]").fill("slet")
        expect(confirm).to_be_enabled()
        shot(page, "sync", "delete-da", full=False)
        confirm.click()
        page.get_by_role("dialog").get_by_role("button", name="Behold den").click()
        expect(main(page)).to_contain_text("Synkronisering holder dine køb ens")
        assert not drive.files, drive.files
        assert stored(page)["purchases"] == []
        assert not status(page)["on"]


def unavailable(browser, url):
    with app(browser, url, DriveFake()) as page:
        finish_setup(page)
        account(page, "available(false)")
        tab(page, "settings/sync")
        expect(main(page)).to_contain_text(re.compile("Google Play services|not set up for this address"))
        expect(button(page, "Sign in with Google")).to_have_count(0)
    # A real browser without a client id.
    with app(browser, url, DriveFake(), locale="da-DK", test=False) as page:
        expect(page.get_by_role("button", name=JOIN_DA)).to_have_count(0)
        page.locator(".onboarding > .btn.primary").click()
        page.wait_for_function("document.body.dataset.route === 'home'")
        tab(page, "settings/sync")
        expect(main(page)).to_contain_text("Login er ikke sat op for denne adresse endnu.")


# ---------- Two devices, in English: joining, errors, Home, turning off ----------

def english(browser, url):
    drive = DriveFake()
    with app(browser, url, drive) as one, app(browser, url, drive) as two:
        phone_with_sync(one)
        expect(main(one)).to_contain_text("Signed in as test@example.test")

        finish_setup(two)
        tab(two, "settings/sync")
        expect(main(two)).to_contain_text(
            "SpendVice has no server: encrypted copies are stored in your own Google Drive, and only your passphrase can open them.")
        button(two, "Sign in with Google").click()
        expect(two.get_by_role("heading", name="Enter your sync passphrase")).to_be_visible()
        expect(main(two)).to_contain_text(
            "There are already synced copies in this Google Drive. Type the passphrase you chose on your first device.")
        field = two.locator("input[name=syncWords]")
        expect(field).to_have_attribute("autocomplete", "off")
        expect(two.locator("input[name=syncWords2]")).to_have_count(0)

        # Sign out, and in again.
        button(two, "Sign out").click()
        expect(button(two, "Sign in with Google")).to_be_visible()
        button(two, "Sign in with Google").click()

        field.fill("the wrong passphrase")
        button(two, "Open and sync").click()
        expect(main(two)).to_contain_text("That passphrase does not open your synced copies.")
        expect(field).to_be_focused()
        expect(field).to_have_attribute("aria-invalid", "true")
        shot(two, "sync", "join-wrong-en")
        narrow(two, "join")
        field.fill(PASS)
        field.press("Enter")
        expect(main(two)).to_contain_text("Sync is on")
        expect(two.locator(".sync-result")).to_have_text(re.compile(r"\d+ changes? received|Up to date"))
        expect(two.locator(".sync-devices li")).to_have_count(2)
        tab(two, "home")
        expect(two.locator(".purchases li")).to_contain_text("Corner Deli")

        add_purchase(two, "Night Market", "20")
        sync_now(two)
        tab(one, "settings/sync")
        button(one, "Sync now").click()
        expect(one.locator(".sync-result")).to_have_text(re.compile(r"^\d+ changes? received$"))
        button(one, "Sync now").click()
        expect(one.locator(".sync-result")).to_have_text("Up to date")
        expect(one.locator(".sync-devices li")).to_have_count(2)
        shot(one, "sync", "on-two-devices-en")
        large_text(one, "on")

        errors(one, drive)
        home_warning(one, drive)
        turn_off(two, drive)
        deleted_elsewhere(one, two, drive)


def trouble(page, sentence, action):
    box = page.locator(".sync-trouble")
    expect(box).to_contain_text(sentence)
    expect(box.get_by_role("button", name=action)).to_be_visible()


def errors(page, drive):
    tab(page, "settings/sync")
    expect(page.locator(".sync-trouble")).to_be_hidden()

    page.context.route("https://www.googleapis.com/**", lambda route: route.abort())
    button(page, "Sync now").click()
    trouble(page, "Google Drive cannot be reached. Check the internet connection.", "Try again")
    expect(main(page)).to_contain_text("Sync needs your attention")
    shot(page, "sync", "offline-en")
    narrow(page, "offline")
    page.context.unroute("https://www.googleapis.com/**")
    button(page, "Try again").click()
    expect(page.locator(".sync-trouble")).to_be_hidden()

    drive.fail(403, "storageQuotaExceeded", times=50)
    button(page, "Sync now").click()
    trouble(page, "Your Google Drive is full. Make room there, then try again.", "Try again")
    drive.reset()

    drive.fail(400, "badRequest", times=50)
    button(page, "Sync now").click()
    trouble(page, "Sync did not work. Try again in a while.", "Try again")
    drive.reset()
    button(page, "Try again").click()
    expect(page.locator(".sync-trouble")).to_be_hidden()

    account(page, "expire()")
    button(page, "Sync now").click()
    trouble(page, "You are signed out of Google, so nothing is synced.", "Sign in again")
    shot(page, "sync", "signed-out-en")
    button(page, "Sign in again").click()
    expect(page.locator(".sync-trouble")).to_be_hidden()
    expect(main(page)).to_contain_text("Sync is on")


def home_warning(page, drive):
    tab(page, "home")
    expect(page.locator(".sync-warning")).to_have_count(0)
    account(page, "expire()")
    sync_now(page)
    warning = page.locator(".sync-warning")
    expect(warning).to_contain_text("You are signed out of Google.")
    expect(warning).to_contain_text("Open Sync")
    shot(page, "sync", "home-signed-out-en")
    narrow(page, "home warning")
    warning.click()
    page.wait_for_function("document.body.dataset.route === 'settings'")
    button(page, "Sign in again").click()
    expect(page.locator(".sync-trouble")).to_be_hidden()
    tab(page, "home")
    expect(page.locator(".sync-warning")).to_have_count(0)

    # Twice is not yet worth a word on Home; three times is.
    drive.fail(400, "badRequest", times=500)
    for times in (1, 2, 3):
        sync_now(page)
        expect(page.locator(".sync-warning")).to_have_count(1 if times == 3 else 0)
    expect(page.locator(".sync-warning")).to_contain_text("The last three attempts to sync failed.")
    drive.reset()
    sync_now(page)
    expect(page.locator(".sync-warning")).to_have_count(0)


def turn_off(page, drive):
    # It may have run while the other phone was being made to fail.
    sync_now(page)
    tab(page, "settings/sync")
    files = len(drive.files)
    button(page, "Turn off on this device").click()
    sheet = page.get_by_role("dialog")
    expect(sheet).to_contain_text("The copies in your Google Drive stay there.")
    sheet.get_by_role("button", name="Cancel").click()
    expect(main(page)).to_contain_text("Sync is on")
    button(page, "Turn off on this device").click()
    sheet.get_by_role("button", name="Turn off", exact=True).click()
    expect(button(page, "Sign in with Google")).to_be_visible()
    assert len(drive.files) == files, "the copies stay"
    assert not status(page)["on"]


def deleted_elsewhere(one, two, drive):
    """The copies are deleted from one device; the other says so and turns off."""
    drive.files.clear()
    tab(one, "settings/sync")
    button(one, "Sync now").click()
    trouble(one, "The synced copies are no longer in your Google Drive", "Turn off on this device")
    one.locator(".sync-trouble").get_by_role("button").click()
    expect(button(one, "Sign in with Google")).to_be_visible()

    # Made anew with another passphrase while a device still has the old key.
    button(one, "Sign in with Google").click()
    one.locator("input[name=syncWords]").fill(PASS)
    one.locator("input[name=syncWords2]").fill(PASS)
    button(one, "Turn on sync").click()
    expect(main(one)).to_contain_text("Sync is on")
    one.wait_for_function(f"async () => !(await ({SYNC})()).status().busy")
    drive.files.clear()
    tab(two, "settings/sync")
    button(two, "Sign in with Google").click()
    two.locator("input[name=syncWords]").fill("another long passphrase")
    two.locator("input[name=syncWords2]").fill("another long passphrase")
    button(two, "Turn on sync").click()
    expect(main(two)).to_contain_text("Sync is on")
    two.wait_for_function(f"async () => !(await ({SYNC})()).status().busy")

    sync_now(one)
    expect(main(one)).to_contain_text(
        "The synced copies cannot be opened with the passphrase this device has. Enter the current passphrase.")
    tab(one, "home")
    expect(one.locator(".sync-warning")).to_contain_text("The sync passphrase has to be entered again.")
    one.locator(".sync-warning").click()
    one.locator("input[name=syncWords]").fill("another long passphrase")
    button(one, "Open and sync").click()
    # Copies made anew are not made from what is on this device: it is asked first.
    sheet = one.get_by_role("dialog")
    expect(sheet).to_contain_text("The synced copies in test@example.test were not made from the data on this device.")
    expect(sheet.get_by_role("button", name="Cancel")).to_be_focused()
    sheet.get_by_role("button", name="Combine", exact=True).click()
    expect(main(one)).to_contain_text("Sync is on")
    expect(one.locator(".sync-trouble")).to_be_hidden()


# ---------- The first run on another device ----------

def first_run(browser, url):
    drive = DriveFake()
    with app(browser, url, drive) as one:
        phone_with_sync(one)
        with app(browser, url, drive) as two:
            link = two.get_by_role("button", name=JOIN)
            expect(link).to_be_visible()
            shot(two, "sync", "first-link-en")
            narrow(two, "first step")

            # Cancelled: back on step 1 with nothing changed.
            link.click()
            expect(two.get_by_role("heading", name="Get your purchases")).to_be_visible()
            account(two, "cancel()")
            button(two, "Sign in with Google").click()
            expect(main(two)).to_contain_text("The sign-in was not completed. Nothing has changed.")
            button(two, "Sign in with Google").click()
            field = two.locator("input[name=syncWords]")
            expect(field).to_be_focused()
            field.fill("half typed")
            sync_now(two)
            two.evaluate("window.dispatchEvent(new Event('languagechange'))")
            two.wait_for_timeout(500)
            expect(field).to_have_value(DOT * len("half typed"))
            button(two, "Back").click()
            expect(two.get_by_role("heading", name="Welcome to SpendVice")).to_be_visible()
            assert not two.evaluate("window.__spendFake.account.data().signedIn")
            assert not status(two)["on"] and not (stored(two) or {}).get("purchases")

            # Android's Back does the same.
            link.click()
            assert two.evaluate("window.spendviceBack()")
            expect(link).to_be_visible()

            link.click()
            button(two, "Sign in with Google").click()
            field.fill("not the passphrase")
            button(two, "Open and sync").click()
            expect(main(two)).to_contain_text("That passphrase does not open your synced copies.")
            expect(field).to_be_focused()
            field.fill(PASS)
            shot(two, "sync", "first-pass-en")
            narrow(two, "first passphrase")
            button(two, "Open and sync").click()
            # On with the setup of this device: notification access is per phone.
            expect(two.get_by_role("heading", name="SpendVice reads payment notifications")).to_be_visible()
            assert [p["merchant"] for p in stored(two)["purchases"]] == ["Corner Deli"]
            assert not stored(two)["settings"]["watchedSetupDone"] and not stored(two)["settings"].get("consent")
            button(two, "I agree, continue").click()
            two.locator(".onboarding > .ux-finish").click()
            two.wait_for_function("document.body.dataset.route === 'home'")
            expect(two.locator(".purchases li")).to_contain_text("Corner Deli")

    # An account without copies.
    with app(browser, url, DriveFake(), locale="da-DK") as page:
        page.get_by_role("button", name=JOIN_DA).click()
        button(page, "Log ind med Google").click()
        # No passphrase is asked for when there is nothing to open.
        expect(main(page)).to_contain_text("Der er ingen synkroniserede kopier på denne Google-konto.")
        expect(page.locator("input[name=syncWords]")).to_have_count(0)
        # Google is asked for another account at once; this one has no copies either.
        button(page, "Brug en anden konto").click()
        expect(main(page)).to_contain_text("Der er ingen synkroniserede kopier på denne Google-konto.")
        button(page, "Tilbage").click()
        expect(page.get_by_role("heading", name="Velkommen til SpendVice")).to_be_visible()

    # A failure while the purchases are fetched leaves the device as it was.
    with app(browser, url, drive) as page:
        page.get_by_role("button", name=JOIN).click()
        button(page, "Sign in with Google").click()
        page.locator("input[name=syncWords]").fill(PASS)
        # The meta document is read, then the run fails at the device files.
        page.context.route(re.compile(r"spaces=appDataFolder"), lambda route: route.fallback())
        drive.fail(400, "badRequest", times=50, method="PATCH")
        drive.fail(400, "badRequest", times=50, method="POST")
        button(page, "Open and sync").click()
        expect(main(page)).to_contain_text("Nothing on this device was changed.")
        assert not status(page)["on"]
        drive.reset()
        button(page, "Back").click()
        expect(page.get_by_role("heading", name="Welcome to SpendVice")).to_be_visible()


# ---------- Keyboard only ----------

def focused(page):
    return page.evaluate("document.activeElement.getAttribute('data-key') || document.activeElement.name || "
                         "document.activeElement.textContent.trim().slice(0, 40)")


def tab_to(page, key, limit=40):
    seen = []
    for _ in range(limit):
        page.keyboard.press("Tab")
        seen.append(focused(page))
        if seen[-1] == key:
            return seen
    raise AssertionError(f"{key} not reached: {seen}")


def keyboard(browser, url):
    with app(browser, url, DriveFake()) as page:
        finish_setup(page)
        tab(page, "settings/sync")
        tab_to(page, "sync-signin")
        page.keyboard.press("Enter")
        expect(page.get_by_role("heading", name="Choose a sync passphrase")).to_be_visible()
        tab_to(page, "syncWords")
        page.keyboard.type(PASS)
        page.keyboard.press("Tab")
        assert focused(page) == "syncWords2"
        page.keyboard.type(PASS)
        page.keyboard.press("Tab")
        assert focused(page) == "sync-show"
        page.keyboard.press("Tab")
        assert focused(page) == "sync-suggest"
        page.keyboard.press("Tab")
        assert focused(page) == "sync-submit"
        page.keyboard.press("Enter")
        expect(main(page)).to_contain_text("Sync is on")
        page.wait_for_function("document.activeElement.tagName === 'H1'")
        order = tab_to(page, "sync-delete")
        keys = [k for k in order if k.startswith("sync-") or k == "deviceName"]
        assert keys == ["sync-now", "deviceName", "sync-rename", "sync-turnoff", "sync-delete"], keys
        # Focus stays on the button that was used.
        page.keyboard.press("Shift+Tab")
        page.keyboard.press("Enter")
        expect(page.get_by_role("dialog")).to_be_visible()
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).to_have_count(0)
        assert focused(page) == "sync-turnoff"

    for scheme in ("light", "dark"):
        with app(browser, url, DriveFake(), scheme=scheme) as page:
            finish_setup(page)
            tab(page, "settings/sync")
            shot(page, "sync", f"off-{scheme}")
            large_text(page, f"off-{scheme}")
            tab(page, "home")
            tab(page, "settings/sync")
            button(page, "Sign in with Google").click()
            expect(page.locator("input[name=syncWords]")).to_be_visible()
            shot(page, "sync", f"create-{scheme}")
            large_text(page, f"create-{scheme}")


# ---------- Figures with a check mark, the folded notes, the phone's field, a stored replace ----------

def check_marks(browser, url):
    with app(browser, url, DriveFake()) as page:
        finish_setup(page)
        state = stored(page)
        today = page.evaluate("() => new Date().toISOString().slice(0, 10)")
        mark = lambda n: {"n": n, "in": "SEK"}
        state["settings"].update(monthBudget=3000, budgetCheck=mark(3000), home="DKK", pro=True, proSource="play")
        state["goals"] = [{"id": "g1", "kind": "category", "category": "groceries", "period": "month",
                           "limit": 900, "from": today, "note": "", "check": mark(900)}]
        state["trips"] = [{"id": "t1", "name": "Example Coast", "from": today, "to": today, "budget": 5000,
                           "dailyBudget": None, "currency": None, "check": mark(5000)}]
        seed(page, state)
        line = re.compile(r"Typed as .*SEK.*: check the amount|Typed as .*kr.*: check the amount")
        note = page.locator("main .check-note")
        for route, count in (("home", 1), ("trips", 1), ("goals", 1), ("settings", 1)):
            tab(page, route)
            assert note.count() >= count, route
            expect(note.first).to_contain_text(line)
            narrow(page, f"check {route}")
            shot(page, "sync", f"check-{route}")
        tab(page, "home")
        expect(note).to_have_count(3)  # the trip that is on, the month and the closest goal
        note.filter(has_text=re.compile("3.000")).get_by_role("button", name="Change").click()
        expect(page.locator("input[name=monthBudget]")).to_be_focused()
        for route, key in (("settings", "budgetCheck"), ("goals", "goals"), ("trips", "trips")):
            tab(page, route)
            note.first.get_by_role("button", name=re.compile("^Keep ")).click()
            expect(note).to_have_count(0)
        page.reload()
        page.wait_for_function("document.body.dataset.route")
        kept = stored(page)
        assert "budgetCheck" not in kept["settings"] and "check" not in kept["goals"][0] and "check" not in kept["trips"][0]
        assert kept["settings"]["monthBudget"] == 3000 and kept["goals"][0]["limit"] == 900


def check_marks_synced(browser, url):
    """The home currency changes on one device while the other types a budget in the old one, and no
    rate is known: the mark appears, and Keep and Change clear it for good."""
    drive = DriveFake()
    with app(browser, url, drive) as one, app(browser, url, drive) as two:
        finish_setup(one)
        state = stored(one)
        state["settings"].update(home="SEK", pro=True, proSource="play", monthBudget=3000)
        seed(one, state)
        finish_setup(two)
        for page in (one, two):
            tab(page, "settings/sync")
            button(page, "Sign in with Google").click()
            page.locator("input[name=syncWords]").fill(PASS)
            if page is one:
                page.locator("input[name=syncWords2]").fill(PASS)
            button(page, "Turn on sync" if page is one else "Open and sync").click()
            expect(main(page)).to_contain_text("Sync is on")
            page.wait_for_function(f"async () => !!(await ({SYNC})()).status().lastSync")

        def type_budget(page, amount):
            tab(page, "settings")
            page.locator("input[name=monthBudget]").fill(amount)
            page.locator("input[name=monthBudget]").press("Enter")

        def settings(page):
            return stored(page)["settings"]

        state = stored(one)
        state["settings"]["home"] = "DKK"
        seed(one, state)
        sync_now(one)
        type_budget(two, "4000")
        sync_now(two)
        sync_now(one)
        sync_now(two)
        assert settings(two)["home"] == "DKK" and settings(two)["budgetCheck"] == {"n": 4000, "in": "SEK"}, settings(two)

        def stays_cleared(figure, shop):
            sync_now(two)
            add_purchase(one, shop, "45")
            sync_now(one)
            sync_now(two)
            assert shop in [p["merchant"] for p in stored(two)["purchases"]]
            assert "budgetCheck" not in settings(two) and settings(two)["monthBudget"] == figure, settings(two)

        tab(two, "settings")
        two.locator(".check-note").get_by_role("button", name=re.compile("^Keep ")).click()
        expect(two.locator(".check-note")).to_have_count(0)
        stays_cleared(4000, "Corner Deli")

        # Once more, and this time the figure is changed.
        sync_now(one)
        state = stored(two)
        state["settings"]["home"] = "SEK"
        seed(two, state)
        sync_now(two)
        type_budget(one, "5000")
        sync_now(one)
        sync_now(two)
        assert settings(two)["budgetCheck"] == {"n": 5000, "in": "DKK"}, settings(two)
        tab(two, "home")
        two.locator(".check-note").get_by_role("button", name="Change").click()
        field = two.locator("input[name=monthBudget]")
        expect(field).to_be_focused()
        field.fill("2800")
        field.press("Enter")
        expect(two.locator(".check-note")).to_have_count(0)
        stays_cleared(2800, "Night Market")


def notes_and_phone(browser, url):
    drive = DriveFake()
    with app(browser, url, drive) as page:
        finish_setup(page)
        tab(page, "settings/sync")
        know = page.locator("details.sync-know")
        assert not know.evaluate("e => e.open"), "folded on a phone"
        know.locator("summary").click()
        expect(know.locator("li")).to_have_count(6)
        expect(know).to_contain_text("A lost passphrase cannot be reset.")
        narrow(page, "good to know")
        large_text(page, "good-to-know")
        page.set_viewport_size({"width": 900, "height": 800})
        tab(page, "home")
        tab(page, "settings/sync")
        assert know.evaluate("e => e.open"), "open on a wide screen"
        page.set_viewport_size(PHONE)

        # The phone: a password field, and the hint about another account, also in the first run.
        page.evaluate("window.Capacitor = { isNativePlatform: () => true }")
        button(page, "Sign in with Google").click()
        field = page.locator("input[name=syncWords]")
        expect(field).to_have_attribute("type", "password")
        expect(field).to_have_attribute("autocomplete", "off")
        expect(page.locator(".sync-another")).to_be_visible()
        field.fill(PASS)
        button(page, "Show passphrase").click()
        expect(field).to_have_attribute("type", "text")
        expect(field).to_have_value(PASS)
        button(page, "Hide passphrase").click()
        expect(field).to_have_attribute("type", "password")
        page.evaluate("delete window.Capacitor")

    with app(browser, url, DriveFake()) as page:
        page.get_by_role("button", name=JOIN).click()
        page.evaluate("window.Capacitor = { isNativePlatform: () => true }")
        button(page, "Sign in with Google").click()
        expect(main(page)).to_contain_text("There are no synced copies")
        expect(page.locator(".sync-another")).to_be_visible()


def stored_replace(browser, url):
    """The engine's second question: the screen asks with the numbers and the word, then adopts."""
    with app(browser, url, DriveFake()) as page:
        finish_setup(page)
        tab(page, "settings/sync")
        button(page, "Sign in with Google").click()
        page.evaluate("""async () => {
            const { Sync } = await import('/js/sync/index.js');
            const { SyncError } = await import('/js/sync/errors.js');
            window.__calls = [];
            Sync.start = async () => { window.__calls.push('start'); throw new SyncError('needs-choice', 'needs-choice',
                { reason: 'replace-confirm', counts: { added: 1, changed: 2, removedElsewhere: 7 } }); };
            Sync.adopt = async (mode, how) => { window.__calls.push(`adopt ${mode} ${how?.confirmed}`); };
        }""")
        page.locator("input[name=syncWords]").fill(PASS)
        page.locator("input[name=syncWords2]").fill(PASS)
        sheet = page.get_by_role("dialog")
        for answer in ("Cancel", "Replace everywhere"):
            button(page, "Turn on sync").click()
            expect(sheet).to_contain_text("7 purchases will be removed from your other devices.")
            expect(sheet).to_contain_text("Trips, cash, goals, splits and rules are replaced too, not only purchases.")
            expect(button(sheet, "Replace everywhere")).to_be_disabled()
            sheet.locator("input[name=confirm]").fill("replace")
            button(sheet, answer).click()
            if answer == "Cancel":
                # Back to the three answers; Cancel there leaves it all waiting.
                expect(sheet).to_contain_text("A backup was loaded on this device.")
                button(sheet, "Cancel").click()
            expect(sheet).to_have_count(0)
        page.wait_for_function("window.__calls.length === 3")
        assert page.evaluate("window.__calls") == ["start", "start", "adopt replace true"]


def scenarios(browser, url):
    check_marks(browser, url)
    check_marks_synced(browser, url)
    notes_and_phone(browser, url)
    stored_replace(browser, url)
    danish(browser, url)
    unavailable(browser, url)
    english(browser, url)
    first_run(browser, url)
    keyboard(browser, url)


run(__file__, scenarios)
