"""The Drive transport and the sign-in of sync, against a small Drive in memory."""
from contextlib import contextmanager
from urllib.parse import parse_qs, urlsplit

from drive_fake import DriveFake
from lib import PHONE, run

MB = 1024 * 1024

# Loads the transport in the page. window.t counts what it asks for.
SETUP = """async () => {
  const { driveTransport } = await import('/js/sync/drive.js');
  window.t = { asked: [], token: 'test-token-1', next: null };
  window.drive = driveTransport(async (refused) => {
    window.t.asked.push(refused ?? null);
    if (refused) {
      if (!window.t.next) throw Object.assign(new Error('out'), { code: 'signed-out' });
      window.t.token = window.t.next;
    }
    return window.t.token;
  }, { backoff: 5 });
  window.blob = (size, seed) => {
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i += 1) bytes[i] = (i * 31 + (i >> 11) + seed) & 255;
    return bytes;
  };
  window.same = (a, b) => !!a && a.length === b.length && a.every((v, i) => v === b[i]);
  window.code = (job) => job.then(() => 'ok', (e) => `${e.name}:${e.code}`);
}"""


@contextmanager
def phone(browser, url, drive, test=True):
    context = browser.new_context(viewport=PHONE)
    if test:
        context.add_init_script("window.__SPENDVICE_TEST__ = true")
    context.route("https://api.frankfurter.dev/**", lambda route: route.abort())
    drive.install(context)
    errors = []
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    # Failed requests are part of these tests; a refused one by the content security policy is not.
    page.on("console", lambda m: "Content Security Policy" in m.text and errors.append(m.text))
    page.goto(url)
    page.wait_for_function("document.body.dataset.route")
    try:
        yield page
        assert not errors, errors
    finally:
        context.close()


def pieces(drive):
    return sum(1 for method, _, query in drive.log if method == "PUT" and "session" in query)


def round_trip(browser, url):
    drive = DriveFake()
    with phone(browser, url, drive) as one, phone(browser, url, drive) as two:
        one.evaluate(SETUP)
        two.evaluate(SETUP)
        assert one.evaluate("drive.list()") == []
        assert one.evaluate("drive.read('meta.svsync')") is None
        one.evaluate("drive.write('meta.svsync', blob(200, 1))")
        one.evaluate("drive.write('device-a.svsync', blob(6 * 1024 * 1024, 2))")
        assert pieces(drive) == 6, pieces(drive)
        listed = two.evaluate("drive.list()")
        assert sorted((f["name"], f["size"]) for f in listed) == [("device-a.svsync", 6 * MB), ("meta.svsync", 200)]
        assert all(f["modified"] > 1_600_000_000_000 and set(f) == {"name", "modified", "size"} for f in listed)
        assert two.evaluate("async () => same(await drive.read('device-a.svsync'), blob(6 * 1024 * 1024, 2))")
        assert two.evaluate("async () => same(await drive.read('meta.svsync'), blob(200, 1))")
        # Replaced in place, small and large, and across the two ways of uploading.
        for size, seed in ((100, 3), (5 * MB, 4), (0, 5)):
            two.evaluate("([s, n]) => drive.write('device-a.svsync', blob(s, n))", [size, seed])
            assert len(drive.files) == 2
            assert one.evaluate("async ([s, n]) => same(await drive.read('device-a.svsync'), blob(s, n))", [size, seed])
        one.evaluate("drive.remove('device-a.svsync')")
        one.evaluate("drive.remove('device-a.svsync')")
        assert [f["name"] for f in drive.files.values()] == ["meta.svsync"]
        # Several pages of files.
        drive.page_size = 2
        for n in range(5):
            drive.add(f"device-{n}.svsync", b"x")
        assert len(two.evaluate("drive.list()")) == 6


def duplicates(browser, url):
    drive = DriveFake()
    with phone(browser, url, drive) as page:
        page.evaluate(SETUP)
        drive.add("meta.svsync", b"old", modified=1_700_000_000)
        drive.add("meta.svsync", b"newest", modified=1_700_000_200)
        drive.add("meta.svsync", b"older", modified=1_700_000_100)
        assert page.evaluate("drive.list()") == [{"name": "meta.svsync", "size": 6, "modified": 1_700_000_200_000}]
        assert [f["data"] for f in drive.files.values()] == [b"newest"]
        drive.add("meta.svsync", b"again", modified=1_600_000_000)
        page.evaluate("drive.write('meta.svsync', new TextEncoder().encode('written'))")
        # A write goes to the file it knows by id; the next listing clears the others away.
        page.evaluate("drive.list()")
        assert [f["data"] for f in drive.files.values()] == [b"written"]
        drive.add("meta.svsync", b"twin")
        page.evaluate("drive.remove('meta.svsync')")
        assert not drive.files


def same_survivor(browser, url):
    """Every device keeps the same one of two files with a name, whatever order Drive lists them in."""
    for times in ((1_700_000_000.001, 1_700_000_000.002), (1_700_000_000.5, 1_700_000_000.5)):
        kept = set()
        for reverse, page_size in ((False, 100), (True, 100), (False, 1), (True, 1)):
            drive = DriveFake()
            drive.reverse, drive.page_size = reverse, page_size
            drive.add("meta.svsync", b"first", modified=times[0])
            drive.add("meta.svsync", b"second", modified=times[1])
            with phone(browser, url, drive) as page:
                page.evaluate(SETUP)
                listed = page.evaluate("drive.list()")
                assert [f["modified"] for f in listed] == [round(times[1] * 1000)], listed
                kept.add(page.evaluate("async () => new TextDecoder().decode(await drive.read('meta.svsync'))"))
                assert len(drive.files) == 1
        assert kept == {"second"}, kept


def too_large(browser, url):
    drive = DriveFake()
    with phone(browser, url, drive) as page:
        page.evaluate(SETUP)
        drive.add("device-a.svsync", bytes(50 * MB + 1))
        drive.add("device-b.svsync", b"fine")
        assert page.evaluate("code(drive.read('device-a.svsync'))") == "SyncError:damaged"
        assert not any(query.get("alt") == "media" for _, _, query in drive.log)
        assert page.evaluate("async () => (await drive.read('device-b.svsync')).length") == 4
        assert len(page.evaluate("drive.list()")) == 2


def failures(browser, url):
    drive = DriveFake()
    with phone(browser, url, drive) as page:
        page.evaluate(SETUP)
        drive.add("meta.svsync", b"meta")
        read = "code(drive.read('meta.svsync'))"
        write = "code(drive.write('device-a.svsync', blob(10, 1)))"

        for status, reason in ((429, "rateLimitExceeded"), (500, ""), (503, ""), (403, "userRateLimitExceeded")):
            drive.reset()
            drive.fail(status, reason, times=2)
            assert page.evaluate(read) == "ok", status
        for status, reason, code, calls in (
                (429, "", "failed", 4), (500, "", "failed", 4), (403, "storageQuotaExceeded", "quota", 1),
                (403, "insufficientPermissions", "signed-out", 1), (400, "badRequest", "failed", 1)):
            drive.reset()
            drive.fail(status, reason, times=99)
            assert page.evaluate(read) == f"SyncError:{code}", (status, reason)
            assert len(drive.log) == calls, (status, reason, drive.log)
        drive.reset()
        drive.fail(403, "storageQuotaExceeded", method="POST")
        assert page.evaluate(write) == "SyncError:quota"

        # A token Drive refuses is asked for once more.
        drive.reset()
        drive.revoked.add("test-token-1")
        page.evaluate("t.asked = []; t.next = 'test-token-2'")
        assert page.evaluate(read) == "ok"
        assert page.evaluate("t.asked").count("test-token-1") == 1
        drive.reset()
        page.evaluate("t.token = 'wrong'; t.next = 'also-wrong'; t.asked = []")
        assert page.evaluate(read) == "SyncError:signed-out"
        assert len(drive.log) == 2 and page.evaluate("t.asked") == [None, "wrong"], drive.log
        drive.reset()
        page.evaluate("t.token = 'wrong'; t.next = null")
        assert page.evaluate(read) == "SyncError:signed-out"
        page.evaluate("t.token = 'test-token-1'")

        drive.reset()
        drive.slow = 0.3
        assert page.evaluate(write) == "ok"
        drive.reset()

        # No network at all, and a network that is there but answers nothing.
        page.context.set_offline(True)
        assert page.evaluate(read) == "SyncError:offline"
        assert page.evaluate(write) == "SyncError:offline"
        page.context.set_offline(False)
        page.context.route("https://www.googleapis.com/**", lambda route: route.abort("internetdisconnected"))
        assert page.evaluate(read) == "SyncError:offline"


def interrupted_uploads(browser, url):
    drive = DriveFake()
    with phone(browser, url, drive) as page:
        page.evaluate(SETUP)
        check = "async (n) => same(await drive.read('device-a.svsync'), blob(6 * 1024 * 1024, n))"
        write = "n => code(drive.write('device-a.svsync', blob(6 * 1024 * 1024, n)))"
        seed = 0

        def upload():
            nonlocal seed
            seed += 1
            result = page.evaluate(write, seed)
            if result == "ok":
                assert page.evaluate(check, seed) and len(drive.files) == 1
            return result

        # Cut with half a piece arrived, then with nothing arrived; with and without a Range header.
        for hidden in (False, True):
            for partial in (MB // 2, 0):
                drive.reset()
                drive.hide_range = hidden
                drive.drop(times=2, after=2, partial=partial)
                assert upload() == "ok", (hidden, partial)
                assert len(drive.sessions) == 1, "resumed, not started again"
        drive.reset()
        drive.fail(500, method="PUT", after=3, times=2)
        assert upload() == "ok"
        # A session Drive has forgotten is started again.
        drive.reset()
        drive.fail(404, "notFound", method="PUT", after=2)
        assert upload() == "ok"
        assert len(drive.sessions) == 2
        # A token that expires half-way.
        drive.reset()
        drive.fail(401, "authError", method="PUT", after=3)
        page.evaluate("t.token = 'test-token-1'; t.next = 'test-token-2'; t.asked = []")
        assert upload() == "ok"
        assert "test-token-1" in page.evaluate("t.asked") and drive.tokens[-1] == "test-token-2"
        drive.reset()
        drive.fail(401, "authError", method="PUT", after=3, times=99)
        page.evaluate("t.next = null")
        assert upload() == "SyncError:signed-out"
        # A connection that never gets further is given up.
        drive.reset()
        drive.drop(times=99, after=1)
        assert upload() == "SyncError:offline"
        assert pieces(drive) < 20, pieces(drive)
        drive.reset()
        drive.fail(403, "storageQuotaExceeded", method="PUT", after=1)
        assert upload() == "SyncError:quota"


def fake_account(browser, url):
    with phone(browser, url, DriveFake()) as page:
        got = page.evaluate("""async () => {
            const { Account } = await import('/js/native/sync.js');
            const fake = window.__spendFake.account;
            const code = (job) => job.then((v) => v, (e) => e.code);
            const out = [await Account.available(), await Account.current(), await code(Account.token())];
            out.push(await Account.signIn(), await Account.current(), await Account.token());
            out.push(await Account.token('test-token-1'));
            fake.expire();
            out.push(await Account.current(), await code(Account.token()));
            fake.cancel();
            out.push(await code(Account.signIn()));
            await Account.signIn();
            await Account.signOut({ revoke: true });
            out.push(await Account.current());
            return out;
        }""")
        me = {"email": "test@example.test"}
        assert got == [True, None, "signed-out", me, me, "test-token-1", "test-token-2", None, "signed-out",
                       "signed-out", None], got


def web_sign_in(browser, url):
    """The web edition in a real browser: to Google and back by redirect."""
    drive = DriveFake()
    drive.email = "kim@example.test"
    asked = []

    def google(route):
        query = {k: v[0] for k, v in parse_qs(urlsplit(route.request.url).query).items()}
        asked.append(query)
        state = query["state"] if len(asked) != 2 else "forged"
        back = (f"{query['redirect_uri']}#access_token=test-token-web{len(asked)}&token_type=Bearer&expires_in=3599"
                f"&scope={query['scope']}&state={state}")
        route.fulfill(status=200, content_type="text/html",
                      body=f'<meta http-equiv="refresh" content="0;url={back.replace("&", "&amp;")}">')

    context = browser.new_context(viewport=PHONE)
    try:
        context.route("https://api.frankfurter.dev/**", lambda route: route.abort())
        drive.install(context)
        context.route("https://accounts.google.com/**", google)
        published = {"url": url}
        context.route("**/js/config.js", lambda route: route.fulfill(
            status=200, content_type="text/javascript", body="export const GOOGLE_WEB_CLIENT_ID = 'test-client';"
            f"export const WEB_APP_URL = '{published['url']}';"))
        page = context.new_page()
        page.goto(url + "#settings")
        page.wait_for_function("document.body.dataset.route")
        account = "async (job) => { const { Account } = await import('/js/native/sync.js'); return Account[job](); }"
        sign_in = "import('/js/native/sync.js').then(({ Account }) => { Account.signIn(); })"

        def go():
            count = len(asked)
            with page.expect_navigation(url=lambda u: u.startswith(url)):
                page.evaluate(sign_in)
            page.wait_for_function("document.body.dataset.route && !location.hash.includes('access_token')")
            assert len(asked) == count + 1

        assert page.evaluate(account, "available") is True
        assert page.evaluate(account, "current") is None
        go()
        query = asked[0]
        assert query["client_id"] == "test-client" and query["response_type"] == "token"
        assert query["redirect_uri"] == url and query["scope"] == "https://www.googleapis.com/auth/drive.appdata"
        assert len(query["state"]) == 32
        # Back where the person was, with nothing of the answer in the address.
        assert "access_token" not in page.url and "state=" not in page.url, page.url
        assert page.url.split("#")[1].startswith("settings"), page.url
        # The Sync screen takes returned() when the app starts; the node tests cover its values.
        assert page.evaluate(account, "token") == "test-token-web1"
        assert page.evaluate(account, "current") == {"email": "kim@example.test"}
        assert "test-token" not in page.evaluate("JSON.stringify(localStorage)")
        # A reload keeps the token for this tab.
        page.reload()
        page.wait_for_function("document.body.dataset.route")
        assert page.evaluate(account, "token") == "test-token-web1"
        page.evaluate(account, "signOut")
        assert page.evaluate(account, "current") is None
        assert "test-token" not in page.evaluate("JSON.stringify(sessionStorage)")
        # An answer with another state is thrown away.
        go()
        assert page.evaluate(account, "current") is None
        # An answer nobody asked for too, and silently.
        page.goto("about:blank")
        page.goto(url + "#access_token=test-token-planted&expires_in=3599&state=x")
        page.wait_for_function("document.body.dataset.route")
        assert "access_token" not in page.url
        assert page.evaluate(account, "current") is None
        # Nor one that turns up in the address while the app is open.
        page.evaluate("location.hash = 'settings'")
        page.evaluate("window.seen = []; addEventListener('hashchange', (e) => window.seen.push(e.newURL))")
        page.evaluate("location.hash = 'access_token=test-token-planted&expires_in=3599&state=x'")
        page.wait_for_function("location.hash === '#settings'")
        page.wait_for_timeout(200)
        assert not any("access_token" in heard for heard in page.evaluate("window.seen"))
        assert page.evaluate(account, "current") is None
        # A copy served from any other address can not sign in.
        published["url"] = "https://org.example.test/app/"
        page.reload()
        page.wait_for_function("document.body.dataset.route")
        assert page.evaluate(account, "available") is False
    finally:
        context.close()


def framed(browser, url):
    """Inside a frame nothing of the app runs."""
    context = browser.new_context(viewport=PHONE)
    try:
        context.route("**/framer.html", lambda route: route.fulfill(
            status=200, content_type="text/html", body=f'<iframe src="{url}" width="390" height="700"></iframe>'))
        page = context.new_page()
        ran = []
        page.on("request", lambda r: r.url.endswith(("/js/ui.js", "/js/store.js")) and ran.append(r.url))
        page.goto(url + "framer.html")
        page.wait_for_load_state("networkidle")
        frame = page.frames[1]
        assert frame.url == url, frame.url
        assert frame.evaluate("document.documentElement.textContent") == ""
        assert not ran, ran
        assert frame.evaluate("indexedDB.databases()") == []
    finally:
        context.close()


def scenarios(browser, url):
    for scenario in (round_trip, duplicates, same_survivor, too_large, failures, interrupted_uploads,
                     fake_account, web_sign_in, framed):
        scenario(browser, url)
        print(f"  {scenario.__name__}")


run(__file__, scenarios)
