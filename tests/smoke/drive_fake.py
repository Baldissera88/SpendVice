"""A small Google Drive for the browser tests: the v3 REST calls the app makes, answered from one
store in memory. Install it in several browser contexts and they are phones on the same account.

    drive = DriveFake()
    drive.install(context)

Switches: drive.fail(status, reason, times), drive.drop(times, after, partial), drive.offline_calls,
drive.slow (seconds per call), drive.revoked (tokens that get 401), drive.page_size, drive.hide_range.
Every request is noted in drive.log as (method, path, query).
"""
import json
import re
import time
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlsplit

HOST = "https://www.googleapis.com"
CORS = {"access-control-allow-origin": "*", "access-control-expose-headers": "Location, Range, Retry-After",
        "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, PATCH, PUT, DELETE"}


class DriveFake:
    def __init__(self):
        self.files = {}  # id -> {name, data, modified}
        self.sessions = {}
        self.log = []
        self.tokens = []  # the token of each request
        self.revoked = set()
        self.page_size = 100
        self.reverse = False  # lists the files in the opposite order
        self.slow = 0
        self.hide_range = False
        self.email = "test@example.test"
        self._failures = []
        self._drops = []
        self._next = 0

    # ---------- For the tests ----------

    def add(self, name, data, modified=None):
        """A file put there by somebody else. Gives its id."""
        self._next += 1
        key = f"file-{self._next}"
        self.files[key] = {"name": name, "data": bytes(data), "modified": modified or time.time() + self._next / 1000}
        return key

    def named(self, name):
        return [f for f in self.files.values() if f["name"] == name]

    def fail(self, status, reason="", times=1, method=None, after=0):
        """The next `times` requests (of `method`, after letting `after` through) get this answer."""
        self._failures.append({"status": status, "reason": reason, "times": times, "method": method, "after": after})

    def drop(self, times=1, after=0, partial=0):
        """Cuts the connection of an upload piece; the first `partial` bytes of it did arrive."""
        self._drops.append({"times": times, "after": after, "partial": partial})

    def reset(self):
        self._failures.clear()
        self._drops.clear()
        self.revoked.clear()
        self.log.clear()
        self.tokens.clear()
        self.sessions.clear()
        self.slow = 0
        self.hide_range = False

    def install(self, context):
        context.route(f"{HOST}/drive/v3/**", self._handle)
        context.route(f"{HOST}/upload/drive/v3/**", self._handle)

    # ---------- The service ----------

    def _answer(self, route, status, body=None, headers=None, raw=None):
        headers = {**CORS, **(headers or {})}
        if raw is None:
            raw = b"" if body is None else json.dumps(body).encode()
            if body is not None:
                headers["content-type"] = "application/json"
        route.fulfill(status=status, headers=headers, body=raw)

    def _error(self, route, status, reason="", headers=None):
        self._answer(route, status, {"error": {"code": status, "errors": [{"reason": reason}] if reason else []}}, headers)

    def _injected(self, method):
        for failure in self._failures:
            if failure["method"] not in (None, method) or not failure["times"]:
                continue
            if failure["after"]:
                failure["after"] -= 1
                return None
            failure["times"] -= 1
            return failure
        return None

    def _dropped(self):
        for drop in self._drops:
            if not drop["times"]:
                continue
            if drop["after"]:
                drop["after"] -= 1
                return None
            drop["times"] -= 1
            return drop
        return None

    def _handle(self, route):
        request = route.request
        method = request.method
        parts = urlsplit(request.url)
        query = {k: v[0] for k, v in parse_qs(parts.query).items()}
        if method == "OPTIONS":
            return self._answer(route, 204)
        self.log.append((method, parts.path, query))
        headers = request.all_headers()
        token = headers.get("authorization", "").removeprefix("Bearer ")
        self.tokens.append(token)
        if self.slow:
            time.sleep(self.slow)
        if not token.startswith("test-token") or token in self.revoked:
            return self._error(route, 401, "authError")
        failure = self._injected(method)
        if failure:
            extra = {"retry-after": "0"} if failure["status"] == 429 else None
            return self._error(route, failure["status"], failure["reason"], extra)

        if parts.path == "/drive/v3/about":
            return self._answer(route, 200, {"user": {"emailAddress": self.email}})
        upload = re.fullmatch(r"/upload/drive/v3/files(?:/([^/]+))?", parts.path)
        if upload:
            return self._upload(route, method, upload.group(1), query, headers)
        match = re.fullmatch(r"/drive/v3/files(?:/([^/]+))?", parts.path)
        if not match:
            return self._error(route, 404, "notFound")
        key = match.group(1)
        if key is None:
            assert method == "GET" and query["spaces"] == "appDataFolder", request.url
            assert query["fields"] == "nextPageToken,files(id,name,modifiedTime,size)", request.url
            keys = sorted(self.files, reverse=self.reverse)
            start = int(query.get("pageToken", 0))
            page = {"files": [self._describe(k) for k in keys[start:start + self.page_size]]}
            if start + self.page_size < len(keys):
                page["nextPageToken"] = str(start + self.page_size)
            return self._answer(route, 200, page)
        if key not in self.files:
            return self._error(route, 404, "notFound")
        if method == "DELETE":
            del self.files[key]
            return self._answer(route, 204)
        assert method == "GET" and query.get("alt") == "media", request.url
        return self._answer(route, 200, raw=self.files[key]["data"], headers={"content-type": "application/octet-stream"})

    def _describe(self, key):
        f = self.files[key]
        stamp = datetime.fromtimestamp(f["modified"], timezone.utc).isoformat(timespec="milliseconds")
        return {"id": key, "name": f["name"], "size": str(len(f["data"])), "modifiedTime": stamp.replace("+00:00", "Z")}

    def _store(self, key, name, data):
        if key is None:
            return self.add(name, data)
        self._next += 1
        self.files[key].update(data=bytes(data), modified=time.time() + self._next / 1000)
        return key

    def _upload(self, route, method, key, query, headers):
        if "session" in query:
            return self._piece(route, query["session"], headers)
        if key is not None and key not in self.files:
            return self._error(route, 404, "notFound")
        assert method == ("PATCH" if key else "POST"), method
        body = route.request.post_data_buffer
        if query["uploadType"] == "resumable":
            metadata = json.loads(body)
            self._check(key, metadata)
            session = str(len(self.sessions) + 1)
            self.sessions[session] = {"key": key, "name": metadata["name"], "data": bytearray(), "done": None,
                                      "total": int(headers["x-upload-content-length"])}
            kind = f"/{key}" if key else ""
            return self._answer(route, 200, headers={
                "location": f"{HOST}/upload/drive/v3/files{kind}?uploadType=resumable&session={session}"})
        assert query["uploadType"] == "multipart", query
        boundary = re.search(r"multipart/related; boundary=(\S+)", headers["content-type"]).group(1).encode()
        sections = body.split(b"--" + boundary)
        assert len(sections) == 4 and sections[3] == b"--", "bad multipart body"
        metadata = json.loads(sections[1].split(b"\r\n\r\n", 1)[1][:-2])
        self._check(key, metadata)
        data = sections[2].split(b"\r\n\r\n", 1)[1][:-2]
        return self._answer(route, 200, {"id": self._store(key, metadata["name"], data)})

    @staticmethod
    def _check(key, metadata):
        assert metadata.get("parents") == (None if key else ["appDataFolder"]), metadata

    def _piece(self, route, number, headers):
        session = self.sessions.get(number)
        if session is None:
            return self._error(route, 404, "notFound")
        content_range = headers["content-range"]
        piece = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", content_range)
        if piece:
            first, last, total = map(int, piece.groups())
            body = route.request.post_data_buffer
            assert total == session["total"] and len(body) == last - first + 1, content_range
            drop = self._dropped()
            have = len(session["data"])
            if first > have:
                return self._error(route, 400, "badContent")
            if drop:
                session["data"][first:] = body[:drop["partial"]]
                return route.abort("connectionreset")
            session["data"][first:] = body
        else:
            assert content_range == f"bytes */{session['total']}", content_range
        if len(session["data"]) == session["total"]:
            if session["done"] is None:
                session["done"] = self._store(session["key"], session["name"], session["data"])
            return self._answer(route, 200, {"id": session["done"]})
        have = len(session["data"])
        answer = {"range": f"bytes=0-{have - 1}"} if have and not self.hide_range else {}
        return self._answer(route, 308, headers=answer)
