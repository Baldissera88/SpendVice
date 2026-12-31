"""Speed in the browser with 15,000 purchases, and that nothing is lost when the app is left at once.

Most limits asserted here are generous (five times the budgets and more): they catch work that has
grown out of hand, not a busy machine. Those of Trips, adding and syncing are closer, below what
these took before the speed work. Environment:
  PERF_PRINT=1       print every time measured
  PERF_THROTTLE=4    slow the processor down (Chromium), as a stand-in for a slower phone
  PERF_RUNS=3        runs per measurement, of which the median counts
"""
import json
import os
import socket
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import date, datetime, timezone

from lib import PHONE, ROOT, app, expect, finish_setup, run, seed, stored

PRINT = bool(os.environ.get("PERF_PRINT"))
THROTTLE = float(os.environ.get("PERF_THROTTLE") or 1)
RUNS = int(os.environ.get("PERF_RUNS") or 3)
TIMES = {}

# Runs before the app: when the first screen is in place, and every long task.
MARKS = """
window.__long = [];
try { new PerformanceObserver((l) => window.__long.push(...l.getEntries().map((e) => [e.startTime, e.duration])))
  .observe({ type: 'longtask', buffered: true }); } catch {}
new MutationObserver((_, o) => {
  if (!document.body?.dataset.route) return;
  o.disconnect();
  document.body.offsetHeight;
  requestAnimationFrame(() => setTimeout(() => { window.__usable = performance.now(); }));
}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-route'] });
"""

# Times one action: until `done` holds, the layout is made and a frame has gone by.
TIMER = """
window.__time = (action, done) => new Promise((resolve) => {
  const check = () => {
    if (!done()) return false;
    observer.disconnect();
    document.body.offsetHeight;
    const laidOut = performance.now() - start;
    requestAnimationFrame(() => setTimeout(() => resolve([laidOut, performance.now() - start])));
    return true;
  };
  const observer = new MutationObserver(check);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true });
  window.__long.length = 0;
  const start = performance.now();
  window.__start = start;
  action();
  check();
});
"""


def note(name, value):
    TIMES.setdefault(name, []).append(value)


def median(name):
    return statistics.median(TIMES[name])


def quiet(page):
    """Waits until the page has had no long task for a while: saving and the hooks are over."""
    page.wait_for_function(
        "performance.now() - Math.max(0, ...window.__long.map(([s, d]) => s + d), window.__start || 0) > 700")


def blocked(page):
    """How long after the start of the last action the main thread was still held."""
    return page.evaluate("Math.max(0, ...window.__long.map(([s, d]) => s + d - (window.__start || 0)))")


def timed(page, name, action, done, settle=True):
    _, painted = page.evaluate(f"window.__time(() => {{ {action} }}, () => {done})")
    note(name, painted)
    if settle:
        quiet(page)
        note(name + " (until quiet)", max(painted, blocked(page)))
    return painted


def fresh_main(action):
    """An action whose end is a redrawn screen."""
    return f"window.__old = document.getElementById('main').firstElementChild; {action}"


REDRAWN = "document.getElementById('main').firstElementChild !== window.__old"


def big_state():
    script = str(ROOT / "tests" / "fixtures" / "big-state.mjs")
    out = subprocess.run(["node", script, json.dumps({"end": date.today().isoformat()})],
                         check=True, capture_output=True, text=True).stdout
    data = json.loads(out)
    # The data has purchases at 7 to 11 today. Before those hours they would lie in the future and sit above
    # whatever a scenario adds.
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    data["state"]["purchases"] = [p for p in data["state"]["purchases"] if p["at"] <= now]
    late = max(i["postedAt"] for i in data["inbox"]) - int(datetime.now().timestamp() * 1000)
    for item in data["inbox"]:
        item["postedAt"] -= max(late, 0)
    return data


def boot(page):
    page.reload()
    page.wait_for_function("window.__usable !== undefined")
    note("boot: first paint", page.evaluate(
        "performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0"))
    note("boot: usable", page.evaluate("window.__usable"))
    page.evaluate("() => {" + TIMER + "}")
    page.evaluate("window.__start = 0")
    quiet(page)
    note("boot: until quiet", max(page.evaluate("window.__usable"), blocked(page)))


def speed(browser, url, data):
    with app(browser, url) as (page, _):
        finish_setup(page)
        state = data["state"]
        kept = stored(page)["settings"]
        state["settings"].update({k: kept[k] for k in ("consent", "watchedSetupDone") if k in kept})
        page.add_init_script(MARKS)
        seed(page, state)
        page.wait_for_load_state("networkidle")
        if THROTTLE > 1:
            session = page.context.new_cdp_session(page)
            session.send("Emulation.setCPUThrottlingRate", {"rate": THROTTLE})

        for _ in range(RUNS):
            boot(page)

        def tab_to(name, route):
            timed(page, name, fresh_main(f"location.hash = '{route}';"),
                  f"document.body.dataset.route === '{route.split('/')[0]}' && {REDRAWN}")

        year = date.today().year
        for _ in range(RUNS):
            tab_to("tab: purchases", "purchases")
            tab_to("tab: trips", "trips")
            tab_to("tab: insights", "insights")
            tab_to("tab: home", "home")
            tab_to("open: year", f"year/{year}")
            tab_to("tab: home", "home")

        tab_to("tab: purchases", "purchases")
        for _ in range(RUNS):
            for text in ("n", "no", "nor", "nord", "nordl", "nordly", "nordlys", "nordlys k", "nordlys", ""):
                _, painted = page.evaluate(f"""window.__time(() => {{
                  const box = document.querySelector('input[name=query]');
                  box.value = '{text}';
                  box.dispatchEvent(new Event('input', {{ bubbles: true }}));
                }}, () => true)""")
                note("search: keystroke", painted)
                page.wait_for_timeout(30)
        quiet(page)

        for _ in range(RUNS):
            timed(page, "edit sheet: open", "document.querySelector('.day .purchase').click();",
                  "!!document.querySelector('dialog[open] input[name=amount]')", settle=False)
            page.keyboard.press("Escape")
            expect(page.locator("dialog[open]")).to_have_count(0)

        tab_to("tab: home", "home")
        for n in range(RUNS):
            page.locator("#main button.btn.primary.big", has_text="Tilføj køb").first.click()
            page.locator("dialog[open] input[name=amount]").fill("12,50")
            page.locator("dialog[open] input[name=merchant]").fill(f"Speed Kiosk {n}")
            quiet(page)
            timed(page, "add a purchase", fresh_main("document.querySelector('dialog[open] button[type=submit]').click();"),
                  f"!document.querySelector('dialog[open]') && {REDRAWN}")
        expect(page.locator("#main")).to_contain_text(f"Speed Kiosk {RUNS - 1}")

        for n in range(RUNS):
            items = [dict(item, id=f"{item['id']}-{n}", postedAt=item["postedAt"] - n * 3000) for item in data["inbox"]]
            last = items.pop()
            page.evaluate("""(items) => {
              const phone = JSON.parse(localStorage.getItem('spendvice-fake') || '{}');
              phone.inbox = [...(phone.inbox || []), ...items];
              localStorage.setItem('spendvice-fake', JSON.stringify(phone));
            }""", items)
            timed(page, "sync: 50 new notifications",
                  fresh_main(f"window.__spendFake.notify({json.dumps(dict(last, merchant='Speed Sync'))});"),
                  REDRAWN)
            expect(page.locator("#main")).to_contain_text("Speed")
        assert not page.evaluate("window.__spendFake.data().inbox"), "the inbox was not taken in"


def left_at_once(browser, url, data):
    """A change followed at once by the page being hidden, or gone, is on disk."""
    with app(browser, url) as (page, _):
        finish_setup(page)
        state = data["state"]
        kept = stored(page)["settings"]
        state["settings"].update({k: kept[k] for k in ("consent", "watchedSetupDone") if k in kept})
        seed(page, state)
        page.wait_for_load_state("networkidle")

        def add(name, after):
            page.locator("#main button.btn.primary.big", has_text="Tilføj køb").first.click()
            page.locator("dialog[open] input[name=amount]").fill("7")
            page.locator("dialog[open] input[name=merchant]").fill(name)
            page.evaluate(f"""() => {{
              document.querySelector('dialog[open] button[type=submit]').click();
              {after}
            }}""")

        hide = """
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
          document.dispatchEvent(new Event('visibilitychange'));
          dispatchEvent(new PageTransitionEvent('pagehide'));
        """
        add("Hidden Kiosk", hide)
        # Read in the same turn of the event loop as the change: the write is already under way.
        names = [p["merchant"] for p in stored(page)["purchases"]]
        assert "Hidden Kiosk" in names, "not written when the page was hidden"
        page.evaluate("delete document.visibilityState")
        add("Reload Kiosk", "location.reload();")
        page.wait_for_load_state("load")
        page.wait_for_function("document.body.dataset.route === 'home'")
        expect(page.locator("#main")).to_contain_text("Reload Kiosk")
        assert "Reload Kiosk" in [p["merchant"] for p in stored(page)["purchases"]]


# Milliseconds. Trips, add and sync took 664, 557 and 442 before the speed work and must stay below
# that; they take about 50, 110 to 210 and 130 to 170 now. The others are five times the budgets and more.
LIMITS = {
    "boot: usable": 9000, "tab: home": 1500, "tab: purchases": 1500, "tab: trips": 300, "tab: insights": 2500,
    "open: year": 2500, "search: keystroke": 500, "edit sheet: open": 1500, "add a purchase": 450,
    "sync: 50 new notifications": 400,
}


def texts_asked(page):
    """A list that fills with the language files the page asks for."""
    asked = []
    page.on("request", lambda r: "/js/i18n/" in r.url and not r.url.endswith("/index.js")
            and asked.append(r.url.rsplit("/", 1)[1]))
    return asked


def codes(asked):
    return sorted({name.split(".")[-2] for name in asked})


# Notes the words of the tab bar and the heading at the first moment a screen is there.
FIRST_WORDS = """
new MutationObserver((_, o) => {
  if (!document.body?.dataset.route) return;
  o.disconnect();
  window.__words = [document.documentElement.lang, document.querySelector('.tabs a span').textContent];
}).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-route'] });
"""


def one_language(browser, url):
    """Only the language in use is read at start, another when it is picked; no other one first."""
    with app(browser, url) as (page, _):
        asked = texts_asked(page)
        page.reload()
        page.wait_for_function("document.body.dataset.route")
        assert codes(asked) == ["da", "en"], codes(asked)
        finish_setup(page)
        del asked[:]
        page.goto(url + "#settings")
        page.locator("select[name=language]").select_option("de")
        expect(page.locator(".tabs")).to_contain_text("Käufe")
        assert codes(asked) == ["de"], codes(asked)
        # The next start reads the picked language, not the phone's, and shows nothing before it.
        page.add_init_script(FIRST_WORDS)
        del asked[:]
        page.reload()
        page.wait_for_function("window.__words !== undefined")
        assert codes(asked) == ["de", "en"], codes(asked)
        assert page.evaluate("window.__words") == ["de-DE", "Übersicht"], page.evaluate("window.__words")


def web_offline(browser):
    """The web edition has every language in its offline copy."""
    with tempfile.TemporaryDirectory() as out:
        subprocess.run(["node", str(ROOT / "scripts" / "build-web.mjs"), out], check=True, capture_output=True)
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        server = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1",
                                   "--directory", out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        context = browser.new_context(viewport=PHONE, locale="en-GB")
        context.route("https://api.frankfurter.dev/**", lambda route: route.abort())
        try:
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            address = f"http://127.0.0.1:{port}/"
            for _ in range(100):
                try:
                    urllib.request.urlopen(address, timeout=1)
                    break
                except OSError:
                    time.sleep(0.1)
            page.goto(address)
            page.wait_for_function("navigator.serviceWorker.controller !== null || "
                                   "navigator.serviceWorker.ready.then((r) => !!r.active)")
            page.reload()
            page.wait_for_function("!!navigator.serviceWorker.controller && !!document.body.dataset.route")
            server.kill()
            server.wait()
            context.set_offline(True)
            page.locator("select[name=language]").select_option("zh")
            expect(page.locator(".tabs")).to_contain_text("消费")
            page.reload()
            expect(page.locator(".tabs")).to_contain_text("消费")
            assert not errors, errors
        finally:
            context.close()
            server.kill()


def scenarios(browser, url):
    one_language(browser, url)
    web_offline(browser)
    data = big_state()
    left_at_once(browser, url, data)
    speed(browser, url, data)
    if PRINT:
        for name, values in TIMES.items():
            print(f"PERF\t{name}\t{statistics.median(values):.0f}\t{min(values):.0f}\t{max(values):.0f}")
    slow = [f"{name}: {median(name):.0f} ms, limit {limit}" for name, limit in LIMITS.items()
            if THROTTLE == 1 and median(name) > limit]
    assert not slow, "; ".join(slow)


run(__file__, scenarios)
