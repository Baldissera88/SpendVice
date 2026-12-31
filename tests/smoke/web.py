"""The web edition: a real browser (no stand-in phone) on the published files, under a sub-folder as
on GitHub Pages. First run, typing, backup and import, what is left out, the desktop layout, the
keyboard, a second tab and the offline copy."""
import json
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from contextlib import contextmanager
from datetime import date
from pathlib import Path

from lib import PER_DKK, ROOT, SHOTS, expect, no_overflow, run, stored

DESKTOP = {"width": 1280, "height": 800}
PASS = "test passphrase 1"
FOLDER = Path(tempfile.mkdtemp())


@contextmanager
def published():
    """The web edition as a fresh build makes it, served from /SpendVice/app/."""
    site = FOLDER / "site"
    subprocess.run(["node", str(ROOT / "scripts" / "build-web.mjs"), str(site / "SpendVice" / "app")], check=True,
                   stdout=subprocess.DEVNULL)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(site)],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}/SpendVice/app/"
    for _ in range(100):
        try:
            urllib.request.urlopen(url, timeout=1)
            break
        except OSError:
            time.sleep(0.1)
    try:
        yield url, site / "SpendVice" / "app"
    finally:
        server.kill()


def rates(route):
    base = re.search(r"base=([A-Z]{3})", route.request.url).group(1)
    table = {code: round(value / PER_DKK.get(base, 1.0), 6) for code, value in PER_DKK.items() if code != base}
    route.fulfill(status=200, content_type="application/json", headers={"access-control-allow-origin": "*"},
                  body=json.dumps({"base": base, "date": date.today().isoformat(), "rates": table}))


@contextmanager
def visit(browser, url, locale="da-DK", viewport=DESKTOP, scheme="light"):
    """A browser that has never seen the app. Fails on console errors and on requests to other hosts."""
    errors, outside = [], []
    context = browser.new_context(viewport=viewport, locale=locale, color_scheme=scheme, accept_downloads=True)
    context.route("https://api.frankfurter.dev/**", rates)
    context.on("request", lambda r: r.url.startswith((url, "data:", "blob:", "https://api.frankfurter.dev/")) or outside.append(r.url))
    page = context.new_page()
    page.on("console", lambda m: m.type in ("error", "warning") and errors.append(f"console: {m.text}"))
    page.on("pageerror", lambda e: errors.append(f"page: {e}"))
    page.goto(url)
    page.wait_for_function("document.body.dataset.route")
    try:
        yield page
        assert not errors, "browser errors:\n" + "\n".join(errors)
        assert not outside, outside
    finally:
        context.close()


def go(page, route):
    page.evaluate("r => { location.hash = r; }", route)
    page.wait_for_function("r => document.body.dataset.route === r", arg=route.split("/")[0])


def look(page, name, full=False):
    SHOTS.mkdir(parents=True, exist_ok=True)
    no_overflow(page, name)
    page.evaluate("document.getElementById('toast').classList.remove('show')")
    page.wait_for_timeout(300)
    page.screenshot(path=str(SHOTS / f"web-{name}.png"), full_page=full)


def start(page):
    page.get_by_role("button", name="Kom i gang").click()
    page.wait_for_function("document.body.dataset.route === 'home'")


def add(page, amount, shop, currency=None):
    page.locator("main .btn.primary", has_text="Tilføj køb").first.click()
    sheet = page.locator("dialog")
    sheet.locator("input[name=amount]").fill(amount)
    sheet.locator("input[name=merchant]").fill(shop)
    if currency:
        sheet.locator("select[name=currency]").select_option(currency)
    sheet.get_by_role("button", name="Gem").click()
    expect(sheet).to_have_count(0)


def first_run(page):
    onboarding = page.locator(".onboarding")
    expect(onboarding).to_contain_text("På en computer kommer køb fra din telefon")
    expect(onboarding.locator(".eyebrow")).to_have_count(0)
    expect(page.locator("select[name=language]")).to_be_visible()
    expect(page.locator('select[name="home"]')).to_have_value("DKK")
    expect(page.locator(".tabs")).to_be_hidden()
    assert page.evaluate("window.__spendFake?.data === undefined && window.__spendFake?.backup === undefined")
    look(page, "setup")
    page.locator("select[name=language]").select_option("en")
    expect(page.get_by_role("button", name="Get started")).to_be_visible()
    page.locator("select[name=language]").select_option("system")
    start(page)
    expect(page.locator(".notice")).to_have_count(0)


def typing(page):
    add(page, "45,50", "Bageriet Eksempel")
    add(page, "150", "Godisboden Exempel", "SEK")
    expect(page.locator(".purchases li")).to_have_count(2)
    expect(page.locator("#today-total strong")).to_have_text("145,50 kr.")
    page.locator(".purchase", has_text="Bageriet").click()
    # On a wide screen the Save button covers no field.
    note, save = (page.locator(f"dialog {s}").bounding_box() for s in ("input[name=note]", ".quick-save"))
    assert note["y"] + note["height"] <= save["y"], (note, save)
    page.locator("dialog input[name=amount]").fill("55,50")
    page.locator("dialog").get_by_role("button", name="Gem").click()
    expect(page.locator("dialog")).to_have_count(0)
    expect(page.locator("#today-total strong")).to_have_text("155,50 kr.")
    state = stored(page)
    assert sorted(p["amount"] for p in state["purchases"]) == [55.5, 150], state["purchases"]
    assert state["settings"]["watchedSetupDone"] and not state["settings"].get("consent")


def left_out(page):
    go(page, "settings")
    for gone in ("#access", "a[href='#settings/receipts']", "a[href='#settings/lock']", "a[href='#settings/teach']",
                 "a[href='#pro']", "ul.log", "input[name=app-search]"):
        expect(page.locator(f"main {gone}")).to_have_count(0)
    for kept in ("a[href='#settings/backup']", "a[href='#settings/import']", "select[name=export]", "a[href='#settings/privacy']"):
        expect(page.locator(f"main {kept}").first).to_be_visible()
    expect(page.locator("main")).to_contain_text("i denne browser")
    look(page, "settings", full=True)
    for route in ("pro", "settings/consent", "settings/teach", "settings/receipts", "settings/lock"):
        page.evaluate("r => { location.hash = r; }", route)
        page.wait_for_function("location.hash === '#settings' && document.body.dataset.route === 'settings'")
        expect(page.locator("main h1")).to_have_text("Indstillinger")
    go(page, "subscriptions")
    expect(page.locator(".reminder-card")).to_have_count(0)
    go(page, "settings/sync")
    expect(page.locator("main h1")).to_be_visible()
    page.wait_for_load_state("networkidle")
    look(page, "sync", full=True)
    go(page, "settings/backup")
    expect(page.locator(".backup-intro, .backup-status")).to_have_count(0)
    look(page, "backup", full=True)


def every_page(page):
    """The pages that work without a phone, each opened and used once."""
    go(page, "trips")
    page.locator("main .btn.primary").first.click()
    page.locator("dialog").get_by_label("Navn").fill("Prøvetur")
    page.locator("dialog").get_by_role("button", name="Gem").click()
    expect(page.locator("dialog")).to_have_count(0)
    expect(page.locator("main")).to_contain_text("Prøvetur")
    look(page, "trips")
    go(page, "split")
    expect(page.locator("main h1")).to_be_visible()
    go(page, "cash")
    expect(page.locator("main h1")).to_be_visible()
    look(page, "cash")
    go(page, "goals")
    page.get_by_role("button", name="Tilføj et mål").click()
    page.get_by_label("Højst pr. måned (DKK)").fill("2000")
    page.locator("dialog").get_by_role("button", name="Gem").click()
    expect(page.locator("dialog")).to_have_count(0)
    expect(page.locator(".goal")).to_have_count(1)
    for route in ("insights", "subscriptions", "year", "settings/privacy"):
        go(page, route)
        expect(page.locator("main h1").first).to_be_visible()
        page.wait_for_load_state("networkidle")
        look(page, route.replace("/", "-"))
    assert len(stored(page)["goals"]) == 1 and len(stored(page)["trips"]) == 1


def files(page):
    """CSV statement in, CSV export and a protected backup out."""
    go(page, "settings/import")
    expect(page.locator("main")).to_contain_text("læses i denne browser")
    day = date.today().strftime("%d-%m-%Y")
    page.locator("input[name=statement]").set_input_files(files=[{
        "name": "konto.csv", "mimeType": "text/csv",
        "buffer": f"Dato;Tekst;Beløb\n{day};Mataffaren Exempel;-312,50\n{day};Kiosk Eksempel;-27,00\n".encode()}])
    expect(page.locator(".imp-counts")).to_be_visible()
    look(page, "import")
    page.locator("button[name=save]").click()
    expect(page.locator(".imp-done")).to_be_visible()
    assert len(stored(page)["purchases"]) == 4

    go(page, "settings")
    with page.expect_download() as download:
        page.get_by_role("button", name="Eksportér CSV").click()
    path = FOLDER / download.value.suggested_filename
    download.value.save_as(path)
    assert path.suffix == ".csv" and "Kiosk Eksempel" in path.read_text(encoding="utf-8-sig")

    go(page, "settings/backup")
    page.locator("input[name=encrypt]").click()
    page.locator("dialog input[name=passphrase]").fill(PASS)
    page.locator("dialog input[name=passphrase2]").fill(PASS)
    page.locator("dialog button[type=submit]").click()
    expect(page.locator("input[name=encrypt]")).to_be_checked()
    with page.expect_download() as download:
        page.get_by_role("button", name="Gem sikkerhedskopi").or_(page.locator("main section.card:last-of-type button.btn")).last.click()
    sealed = FOLDER / download.value.suggested_filename
    download.value.save_as(sealed)
    assert "Kiosk Eksempel" not in sealed.read_text()
    return sealed


def restore(browser, url, sealed):
    with visit(browser, url) as page:
        page.locator("input[name=import]").set_input_files(str(sealed))
        page.locator("dialog input[name=passphrase]").fill(PASS)
        page.locator("dialog .btn.primary").click()
        page.locator("dialog .dialog-actions .btn").first.click()
        expect(page.locator("#toast")).to_have_text("Sikkerhedskopien er indlæst.")
        start(page)
        expect(page.locator(".purchases li")).to_have_count(4)
        assert stored(page)["backup"]["encrypted"]


def desktop(page):
    go(page, "home")
    page.wait_for_load_state("networkidle")
    rail = page.locator(".tabs").bounding_box()
    assert rail["x"] == 0 and 180 <= rail["width"] <= 260 and rail["y"] < 120, rail
    labels = page.locator(".tabs a span")
    expect(labels).to_have_count(4)
    boxes = [page.locator(".tabs a").nth(i).bounding_box() for i in range(4)]
    assert all(b["y"] > a["y"] for a, b in zip(boxes, boxes[1:])), boxes
    main, latest = page.locator("main").bounding_box(), page.locator("main .latest").bounding_box()
    slip = page.locator("main .slip").first.bounding_box()
    assert main["x"] >= rail["width"] and latest["x"] > slip["x"] + slip["width"] - 1, (main, slip, latest)
    for width, height in ((1280, 800), (1920, 1080), (900, 700), (1179, 800)):
        page.set_viewport_size({"width": width, "height": height})
        for scheme in ("light", "dark"):
            page.emulate_media(color_scheme=scheme)
            for route in ("home", "purchases", "trips", "insights", "settings"):
                go(page, route)
                no_overflow(page, f"{route} at {width}")
                if width >= 1280:
                    look(page, f"{route}-{width}-{scheme}")
    page.emulate_media(color_scheme="light")
    page.set_viewport_size(DESKTOP)
    go(page, "purchases")
    page.locator(".purchase").first.click()
    box = page.locator("dialog").bounding_box()
    assert abs(box["x"] + box["width"] / 2 - 640) < 12 and box["y"] > 20 and box["width"] <= 520, box
    look(page, "dialog-1280")
    page.keyboard.press("Escape")
    expect(page.locator("dialog")).to_have_count(0)
    # Below 900 px it is the phone's layout.
    page.set_viewport_size({"width": 390, "height": 844})
    bar = page.locator(".tabs").bounding_box()
    assert bar["y"] > 700 and bar["width"] == 390, bar
    for route in ("home", "purchases", "settings", "settings/backup"):
        go(page, route)
        no_overflow(page, f"{route} at 390")
    page.set_viewport_size(DESKTOP)


def keyboard(page):
    go(page, "home")
    for letter, route in (("p", "purchases"), ("t", "trips"), ("i", "insights"), ("s", "settings"), ("h", "home")):
        page.keyboard.press("g")
        page.keyboard.press(letter)
        page.wait_for_function("r => document.body.dataset.route === r", arg=route)
    page.keyboard.press("/")
    search = page.locator("main input[name=query]")
    expect(search).to_be_focused()
    # Typed into a field, the letters are only letters.
    page.keyboard.type("gn?/")
    expect(search).to_have_value("gn?/")
    expect(page.locator("dialog")).to_have_count(0)
    search.fill("")
    search.blur()
    page.keyboard.press("n")
    expect(page.locator("dialog input[name=amount]")).to_be_visible()
    page.locator("dialog h2").click()
    page.keyboard.press("?")
    page.keyboard.press("n")
    expect(page.locator("dialog")).to_have_count(1)
    page.keyboard.press("Escape")
    expect(page.locator("dialog")).to_have_count(0)
    page.keyboard.press("?")
    expect(page.locator("dialog")).to_contain_text("Tastaturgenveje")
    look(page, "shortcuts-1280")
    page.keyboard.press("Escape")
    expect(page.locator("dialog")).to_have_count(0)


def links(browser, url):
    """'#add?…', as an iPhone Shortcut opens it."""
    with visit(browser, url) as page:
        # Opened before the first run is done: the sheet follows it.
        page.goto(url + "#add?amount=kr%2045%2C50&shop=Bageriet%20Eksempel&note=%3Cb%3Ex")
        page.wait_for_function("document.body.dataset.route === 'setup'")
        start(page)
        sheet = page.locator("dialog")
        expect(sheet.locator("input[name=amount]")).to_have_value("45,50")
        expect(sheet.locator("input[name=merchant]")).to_have_value("Bageriet Eksempel")
        expect(sheet.locator("input[name=note]")).to_have_value("<b>x")
        expect(sheet.locator("select[name=currency]")).to_have_value("DKK")
        assert page.url == url + "#home" and not stored(page)["purchases"]
        look(page, "link-prefill")
        sheet.locator(".quick-save").click()
        expect(sheet.locator(".quick-done")).to_be_visible()
        sheet.locator(".dialog-actions .btn").click()
        assert [(p["amount"], p["note"]) for p in stored(page)["purchases"]] == [(45.5, "<b>x")]

        # A link never saves by itself, whatever it says; the app already open.
        address = "#add?amount=19%2C00&shop=Kiosk%20Eksempel&save=1"
        page.evaluate("a => { location.hash = a; }", address)
        expect(sheet.locator("input[name=amount]")).to_have_value("19,00")
        expect(sheet.locator(".quick-save")).to_be_focused()
        assert len(stored(page)["purchases"]) == 1
        # Closed without saving: the same link opens the sheet again without a question.
        page.keyboard.press("Escape")
        expect(sheet).to_have_count(0)
        page.evaluate("a => { location.hash = a; }", address)
        sheet.locator(".quick-save").click()
        expect(sheet.locator(".quick-done")).to_be_visible()
        sheet.locator(".dialog-actions .btn").click()
        assert len(stored(page)["purchases"]) == 2
        # A reload adds nothing, the same link again right after saving asks first.
        page.reload()
        page.wait_for_function("document.body.dataset.route === 'home'")
        expect(sheet).to_have_count(0)
        page.evaluate("a => { location.hash = a; }", address)
        expect(sheet).to_contain_text("Registrere det igen?")
        sheet.get_by_role("button", name="Annuller").click()
        expect(sheet).to_have_count(0)
        page.evaluate("a => { location.hash = a; }", address)
        sheet.get_by_role("button", name="Registrér igen").click()
        expect(sheet.locator("input[name=merchant]")).to_have_value("Kiosk Eksempel")
        assert len(stored(page)["purchases"]) == 2
        page.keyboard.press("Escape")
        expect(sheet).to_have_count(0)

        # Broken: the sheet opens with what could be read, and nothing is saved.
        page.goto("about:blank")
        page.goto(url + "#add?amount=abc&shop=%E0%A4%A&currency=ZZZ&save=1&x=%")
        expect(sheet.locator("input[name=amount]")).to_have_value("")
        expect(sheet.locator("select[name=currency]")).to_have_value("DKK")
        assert len(stored(page)["purchases"]) == 2
        page.keyboard.press("Escape")


def second_tab(page, url):
    go(page, "home")
    other = page.context.new_page()
    other.goto(url)
    other.wait_for_function("document.body.dataset.route === 'home'")
    expect(page.locator("main h1")).to_have_text("SpendVice er åben i en anden fane")
    expect(page.locator(".tabs")).to_be_hidden()
    look(page, "other-tab")
    page.get_by_role("button", name="Brug den her").click()
    page.wait_for_function("document.body.dataset.route === 'home'")
    expect(other.locator("main h1")).to_have_text("SpendVice er åben i en anden fane")
    other.close()


def stale_tab(browser, url):
    """A tab that has not heard of a newer one, as one asleep has not: what it saves is refused."""
    with visit(browser, url) as page:
        # Without the tabs' lock nothing tells it until it writes.
        page.context.add_init_script("Object.defineProperty(navigator, 'locks', { value: undefined })")
        page.reload()
        page.wait_for_function("document.body.dataset.route")
        start(page)
        add(page, "19", "Kiosk Eksempel")
        other = page.context.new_page()
        other.goto(url)
        other.wait_for_function("document.body.dataset.route === 'home'")
        add(other, "25", "Bageriet Eksempel")
        page.locator("main .btn.primary", has_text="Tilføj køb").first.click()
        page.locator("dialog input[name=amount]").fill("99")
        page.locator("dialog").get_by_role("button", name="Gem").click()
        expect(page.locator("main h1")).to_have_text("SpendVice er åben i en anden fane")
        assert sorted(p["merchant"] for p in stored(other)["purchases"]) == ["Bageriet Eksempel", "Kiosk Eksempel"]
        other.close()


def offline(browser, url, site):
    with visit(browser, url) as page:
        start(page)
        add(page, "19", "Kiosk Eksempel")
        page.wait_for_function("navigator.serviceWorker.controller !== null")
        cached = page.evaluate("""async () => {
            const names = await caches.keys();
            const keys = await (await caches.open(names[0])).keys();
            return { names, urls: keys.map((k) => k.url) };
        }""")
        assert len(cached["names"]) == 1 and cached["names"][0].startswith("spendvice-shell-"), cached["names"]
        assert all(u.startswith(url) for u in cached["urls"]) and url + "js/app.js" in cached["urls"], cached["urls"][:5]
        manifest = page.evaluate("fetch('manifest.webmanifest').then((r) => r.json())")
        assert manifest["start_url"] == "./"
        page.context.set_offline(True)
        # The rates are the one thing that needs the network.
        page.context.unroute("https://api.frankfurter.dev/**")
        page.reload()
        page.wait_for_function("document.body.dataset.route === 'home'")
        expect(page.locator(".purchases li")).to_have_count(1)
        go(page, "settings/import")
        page.goto(url + "#purchases")
        expect(page.locator(".purchases li")).to_have_count(1)
        page.context.set_offline(False)
        page.context.route("https://api.frankfurter.dev/**", rates)

        # A new build is fetched beside the running one, and said.
        worker = (site / "sw.js").read_text()
        (site / "sw.js").write_text(re.sub(r"const VERSION = '", "const VERSION = 'next-", worker))
        page.reload()
        page.wait_for_function("document.body.dataset.route")
        expect(page.locator("#toast")).to_contain_text("En ny version er klar")
        (site / "sw.js").write_text(worker)


def old_browser(browser, site):
    """On a hosted page the gate speaks of the browser, not of Android."""
    context = browser.new_context(viewport=DESKTOP, locale="da-DK")
    context.add_init_script("delete Object.hasOwn")
    host = "https://web.example.test/SpendVice/app/"
    kinds = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}

    def serve(route):
        name = route.request.url[len(host):].split("?")[0].split("#")[0] or "index.html"
        route.fulfill(status=200, content_type=kinds.get(Path(name).suffix, "application/octet-stream"), body=(site / name).read_bytes())

    context.route(host + "**", serve)
    page = context.new_page()
    page.goto(host)
    page.wait_for_url(host + "unsupported.html")
    expect(page.locator("h1")).to_have_text("SpendVice kræver en nyere browser")
    expect(page.locator("body")).not_to_contain_text("Android")
    context.close()


def scenarios(browser, _):
    with published() as (url, site):
        with visit(browser, url) as page:
            first_run(page)
            typing(page)
            left_out(page)
            every_page(page)
            sealed = files(page)
            desktop(page)
            keyboard(page)
            second_tab(page, url)
        restore(browser, url, sealed)
        links(browser, url)
        stale_tab(browser, url)
        offline(browser, url, site)
        old_browser(browser, site)
    shutil.rmtree(FOLDER, ignore_errors=True)


run(__file__, scenarios)
