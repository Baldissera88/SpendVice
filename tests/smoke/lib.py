"""Shared pieces of the browser tests: web server, browser, stand-in phone and screenshots.

A scenario file defines `scenarios(browser, url)` and ends with `run(__file__, scenarios)`.
"""
import json
import re
import socket
import subprocess
import sys
import time
import urllib.request
from contextlib import contextmanager
from datetime import date
from pathlib import Path

from playwright.sync_api import Error, Page, expect, sync_playwright  # noqa: F401 (re-exported)

ROOT = Path(__file__).resolve().parents[2]
SHOTS = ROOT / "tests" / "shots"
PHONE = {"width": 390, "height": 844}
# Units per 1 DKK; other bases are derived from these.
# The currencies the real service has, so that the app sees the same ones as on a phone.
PER_DKK = {
    "DKK": 1.0, "SEK": 1.5, "NOK": 1.6, "EUR": 0.134, "THB": 4.7, "USD": 0.156, "GBP": 0.115, "JPY": 23.5, "CHF": 0.125,
    "AUD": 0.24, "BRL": 0.85, "CAD": 0.215, "CNY": 1.12, "CZK": 3.3, "HKD": 1.22, "HUF": 52.0, "IDR": 2500.0, "ILS": 0.57,
    "INR": 13.0, "ISK": 21.5, "KRW": 215.0, "MXN": 3.0, "MYR": 0.7, "NZD": 0.27, "PHP": 9.0, "PLN": 0.57, "RON": 0.68,
    "SGD": 0.21, "TRY": 5.5, "ZAR": 2.8,
}


def _wait_for_function(page, expression, *, arg=None, timeout=30_000, **_):
    """Page.wait_for_function compiles its test with eval inside the page, which the app's content
    security policy rightly forbids. This polls from outside, so the policy stays on in the tests."""
    deadline = time.monotonic() + timeout / 1000
    while True:
        try:
            if page.evaluate(expression, arg):
                return
        except Error:
            # A reload or navigation is under way.
            if page.is_closed() or time.monotonic() >= deadline:
                raise
        if time.monotonic() >= deadline:
            raise TimeoutError(f"waited {timeout} ms for: {expression}")
        page.wait_for_timeout(50)


Page.wait_for_function = _wait_for_function


def serve():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(ROOT / "www")],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}/"
    for _ in range(100):
        try:
            urllib.request.urlopen(url, timeout=1)
            return server, url
        except OSError:
            time.sleep(0.1)
    server.kill()
    raise RuntimeError("server did not start")


def stand_in(context):
    """Turns on the stand-in phone (www/js/platform.js): without this a browser is the web edition."""
    context.add_init_script("window.__SPENDVICE_TEST__ = true")


def launch(p):
    try:
        return p.chromium.launch()
    except Exception:
        return p.chromium.launch(channel="chromium", args=["--no-sandbox"])


@contextmanager
def app(browser, url, locale="da-DK", scheme="light"):
    """A fresh phone with the app open. Yields (page, asked) where asked lists the rate requests.
    Fails on any error or warning in the browser console."""
    errors, asked = [], []
    context = browser.new_context(viewport=PHONE, locale=locale, color_scheme=scheme, accept_downloads=True)
    stand_in(context)

    def rates(route):
        address = route.request.url
        asked.append(address)
        base = re.search(r"base=([A-Z]{3})", address).group(1)
        table = {code: round(value / PER_DKK.get(base, 1.0), 6) for code, value in PER_DKK.items() if code != base}
        route.fulfill(status=200, content_type="application/json", headers={"access-control-allow-origin": "*"},
                      body=json.dumps({"base": base, "date": date.today().isoformat(), "rates": table}))

    context.route("https://api.frankfurter.dev/**", rates)
    page = context.new_page()
    page.on("console", lambda m: m.type in ("error", "warning") and errors.append(f"console: {m.text}"))
    page.on("pageerror", lambda e: errors.append(f"page: {e}"))
    page.goto(url)
    page.wait_for_function("document.body.dataset.route")
    try:
        yield page, asked
        assert not errors, "browser errors:\n" + "\n".join(errors)
        assert all(re.search(r"/v1/(latest|\d{4}-\d{2}-\d{2})\?base=[A-Z]{3}$", u) for u in asked), asked
    finally:
        context.close()


# ---------- The stand-in phone ----------

def notify(page, pkg, title, text, amount=None, currency="DKK", merchant="", home=None):
    """An item as the native listener delivers it. Without an amount it only shows in the log."""
    item = {"pkg": pkg, "title": title, "text": text, "amount": amount, "currency": currency, "merchant": merchant}
    if home:
        item["home"] = home
    page.evaluate("item => window.__spendFake.notify(item)", item)


def park(page, **item):
    """A notification that is still showing on the phone."""
    page.evaluate("item => window.__spendFake.park(item)", item)


def phone(page):
    return page.evaluate("window.__spendFake.data()")


# ---------- App state ----------

def stored(page):
    return page.evaluate("""() => new Promise((res) => { const r = indexedDB.open('spendvice'); r.onsuccess = () => {
        const g = r.result.transaction('kv').objectStore('kv').get('state'); g.onsuccess = () => res(g.result); }; })""")


def seed(page, state):
    """Replaces the stored state and restarts the app."""
    page.wait_for_load_state("networkidle")
    page.evaluate("""(state) => new Promise((res) => { const r = indexedDB.open('spendvice'); r.onsuccess = () => {
        const tx = r.result.transaction('kv', 'readwrite'); tx.objectStore('kv').put(state, 'state');
        tx.oncomplete = () => { r.result.close(); res(); }; }; })""", state)
    page.reload()
    page.wait_for_function("document.body.dataset.route")


def finish_setup(page):
    """Clicks through the three steps of the first run, in any language."""
    for step in range(3):
        expect(page.locator(".onboarding .eyebrow")).to_contain_text(str(step + 1))
        # Step 3 without notification access goes on with its quiet button.
        page.locator(".onboarding > :is(.btn.primary, .ux-finish)").click()
    page.wait_for_function("document.body.dataset.route === 'home'")


def tab(page, route):
    """Opens '#route', also 'split/<id>'."""
    page.goto(page.url.split("#")[0] + f"#{route}")
    page.wait_for_function("r => document.body.dataset.route === r", arg=route.split("/")[0])


# ---------- Layout and screenshots ----------

def no_overflow(page, where):
    wide = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert wide <= 0, f"horizontal overflow of {wide}px on {where}"


def shot(page, scenario, name, full=True):
    """tests/shots/<scenario>-<name>.png at phone width."""
    SHOTS.mkdir(parents=True, exist_ok=True)
    no_overflow(page, name)
    page.evaluate("document.getElementById('toast').classList.remove('show')")
    page.wait_for_timeout(250)
    size = page.viewport_size
    if full:
        # Grow the viewport so the fixed tab bar sits under the content, not across it.
        height = page.evaluate("document.documentElement.scrollHeight")
        page.set_viewport_size({"width": size["width"], "height": max(size["height"], height)})
    page.screenshot(path=str(SHOTS / f"{scenario}-{name}.png"))
    page.set_viewport_size(size)


def shoot_routes(page, scenario, routes):
    """Screenshots of each route, light and dark, and a check at 320 px."""
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        for route in routes:
            tab(page, route)
            shot(page, scenario, f"{route.split('/')[0]}-{scheme}")
    page.emulate_media(color_scheme="light")
    page.set_viewport_size({"width": 320, "height": 700})
    for route in routes:
        tab(page, route)
        no_overflow(page, f"{route} at 320px")
    page.set_viewport_size(PHONE)


def run(file, scenarios):
    name = Path(file).stem
    server, url = serve()
    try:
        with sync_playwright() as p:
            browser = launch(p)
            scenarios(browser, url)
            browser.close()
    finally:
        server.kill()
    print(f"OK: {name} passed")
