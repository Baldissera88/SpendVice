import test from 'node:test';
import assert from 'node:assert/strict';
import {
  listUrl, fileUrl, uploadUrl, multipartBody, nextOffset, reasonOf, errorFor, isTransient, driveTransport, MAX_BYTES,
} from '../www/js/sync/drive.js';
import { SyncError } from '../www/js/sync/errors.js';
import {
  Account, SCOPE, PERMISSIONS_URL, authUrl, webAllowed, parseFragment, newState, readAnswer, emailOf,
  webAccount, nativeAccount, unlogger,
} from '../www/js/native/sync.js';

const fails = (code) => (error) => error instanceof SyncError && error.code === code;

test('the addresses of Drive', () => {
  const list = new URL(listUrl());
  assert.equal(list.origin + list.pathname, 'https://www.googleapis.com/drive/v3/files');
  assert.equal(list.searchParams.get('spaces'), 'appDataFolder');
  assert.equal(list.searchParams.get('fields'), 'nextPageToken,files(id,name,modifiedTime,size)');
  assert.equal(list.searchParams.has('pageToken'), false);
  assert.equal(new URL(listUrl('a&b=c')).searchParams.get('pageToken'), 'a&b=c');
  assert.equal(fileUrl('a/b?'), 'https://www.googleapis.com/drive/v3/files/a%2Fb%3F');
  assert.equal(uploadUrl('multipart'), 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id');
  assert.equal(uploadUrl('resumable', 'x1'), 'https://www.googleapis.com/upload/drive/v3/files/x1?uploadType=resumable&fields=id');
});

test('a multipart body carries the bytes unchanged', () => {
  const bytes = new Uint8Array([0, 13, 10, 45, 255]);
  const body = multipartBody({ name: 'a' }, bytes, 'edge');
  const text = Buffer.from(body).toString('latin1');
  assert.ok(text.startsWith('--edge\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"a"}\r\n--edge\r\n'));
  assert.ok(text.endsWith(`\r\n\r\n${Buffer.from(bytes).toString('latin1')}\r\n--edge--`));
});

test('the answers of Drive', () => {
  assert.equal(nextOffset('bytes=0-262143'), 262144);
  for (const range of [null, undefined, '', 'bytes=5-9']) assert.equal(nextOffset(range), null);
  assert.equal(reasonOf('{"error":{"errors":[{"reason":"storageQuotaExceeded"}]}}'), 'storageQuotaExceeded');
  assert.equal(reasonOf('{"error":{"details":[{"reason":"ACCESS_TOKEN_SCOPE_INSUFFICIENT"}]}}'), 'ACCESS_TOKEN_SCOPE_INSUFFICIENT');
  assert.equal(reasonOf('<html>'), '');
  assert.equal(reasonOf('{}'), '');
  assert.ok(isTransient(429) && isTransient(503) && isTransient(403, 'userRateLimitExceeded'));
  assert.ok(!isTransient(403, 'storageQuotaExceeded') && !isTransient(404) && !isTransient(401));
  assert.equal(errorFor(401).code, 'signed-out');
  assert.equal(errorFor(403, 'insufficientPermissions').code, 'signed-out');
  assert.equal(errorFor(403, 'storageQuotaExceeded').code, 'quota');
  assert.equal(errorFor(403, 'rateLimitExceeded').code, 'failed');
  assert.equal(errorFor(500).code, 'failed');
});

test('what getToken throws reaches the caller as a SyncError', async () => {
  const never = () => assert.fail('no request without a token');
  const out = driveTransport(async () => { throw new SyncError('signed-out'); }, { fetcher: never });
  await assert.rejects(out.list(), fails('signed-out'));
  const empty = driveTransport(async () => null, { fetcher: never });
  await assert.rejects(empty.read('a'), fails('signed-out'));
  const odd = driveTransport(async () => { throw new TypeError('x'); }, { fetcher: never });
  await assert.rejects(odd.write('a', new Uint8Array(1)), fails('failed'));
});

test('the token is only sent to www.googleapis.com, also for an upload session', async () => {
  const seen = [];
  const fetcher = async (url, init) => {
    seen.push([url, init.headers.Authorization]);
    if (url.includes('uploadType=resumable')) return new Response('', { headers: { location: 'https://elsewhere.test/x' } });
    return Response.json({ files: [] });
  };
  const drive = driveTransport(async () => 'tok', { fetcher });
  await assert.rejects(drive.write('big', new Uint8Array(5 * 1024 * 1024)), fails('failed'));
  assert.ok(seen.every(([url, auth]) => url.startsWith('https://www.googleapis.com/') && auth === 'Bearer tok' && !url.includes('tok&')));
});

test('the address of the web sign-in', () => {
  const url = new URL(authUrl('id-1', 'https://example.test/app/', 'abc'));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    client_id: 'id-1', redirect_uri: 'https://example.test/app/', response_type: 'token', scope: SCOPE,
    state: 'abc', prompt: 'select_account',
  });
  const state = newState(globalThis.crypto);
  assert.match(state, /^[0-9a-f]{32}$/);
  assert.notEqual(state, newState(globalThis.crypto));
});

test('only an answer of Google is read from the address', () => {
  for (const hash of ['', '#home', '#purchases/abc', '#settings/sync', '#add/cash', '#error=x']) {
    assert.equal(parseFragment(hash), null, hash);
  }
  assert.equal(parseFragment('#access_token=a&state=s').get('access_token'), 'a');
  assert.equal(parseFragment('#error=access_denied&state=s').get('error'), 'access_denied');
});

test('the state is checked before anything is used', () => {
  const read = (query, expected = 's') => readAnswer(new URLSearchParams(query), expected, 1000);
  assert.deepEqual(read('access_token=a&expires_in=3600&state=s'), { token: 'a', expires: 1000 + 3540_000 });
  assert.deepEqual(read(`access_token=a&expires_in=3600&state=s&scope=email+${encodeURIComponent(SCOPE)}`).token, 'a');
  assert.deepEqual(read('access_token=a&expires_in=3600&state=other'), { error: 'state' });
  assert.deepEqual(read('access_token=a&expires_in=3600'), { error: 'state' });
  assert.deepEqual(read('access_token=a&expires_in=3600&state=s', null), { error: 'state' });
  assert.deepEqual(read('access_token=a&expires_in=3600&state=s&scope=email'), { error: 'scope' });
  assert.deepEqual(read('access_token=a&state=s'), { error: 'failed' });
  assert.deepEqual(read('error=access_denied&state=s'), { error: 'access_denied' });
  assert.deepEqual(read('error=<script>&state=s'), { error: 'failed' });
});

test('the email is a courtesy', async () => {
  assert.equal(await emailOf('t', async () => Response.json({ user: { emailAddress: 'a@example.test' } })), 'a@example.test');
  assert.equal(await emailOf('t', async () => new Response('', { status: 403 })), null);
  assert.equal(await emailOf('t', async () => { throw new TypeError('offline'); }), null);
});

const APP = 'https://example.test/app/';

function browser(hash, kept = {}) {
  const data = new Map(Object.entries(kept).map(([k, v]) => [k, JSON.stringify(v)]));
  const listeners = {};
  const win = {
    location: { origin: 'https://example.test', pathname: '/app/', search: '', hash, assign: (url) => { win.left = url; } },
    history: { state: null, replaceState: (_, __, url) => { win.location.hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; } },
    sessionStorage: {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => data.set(k, v),
      removeItem: (k) => data.delete(k),
    },
    crypto: globalThis.crypto,
    addEventListener: (name, f) => { (listeners[name] ??= []).push(f); },
  };
  /** The address changes while the page is open; true when others may hear of it. */
  const go = (next) => {
    win.location.hash = next;
    let heard = true;
    const event = { newURL: `${APP}${next}`, stopImmediatePropagation: () => { heard = false; } };
    for (const name of ['popstate', 'hashchange']) for (const f of listeners[name] ?? []) f(event);
    return heard;
  };
  const open = (options = {}) => webAccount({
    clientId: 'id', appUrl: APP, win, fetcher: async () => new Response('', { status: 403 }), ...options,
  });
  return { win, data, go, open };
}

test('web: the answer leaves the address at once and the token expires', async () => {
  const { win, data, open } = browser('#access_token=tok&expires_in=3600&state=s', {
    'spendvice-google-state': { state: 's', hash: '#settings/sync' },
  });
  let time = 0;
  const account = open({ now: () => time });
  assert.equal(win.location.hash, '#settings/sync');
  assert.deepEqual(await account.returned(), { ok: true });
  assert.equal(await account.token(), 'tok');
  assert.deepEqual(await account.current(), { email: null });
  time = 3600_000;
  assert.equal(await account.current(), null);
  await assert.rejects(account.token(), fails('signed-out'));
  assert.equal(data.size, 0);
});

test('web: a token Drive refused is dropped', async () => {
  const { open } = browser('', { 'spendvice-google-token': { token: 'tok', expires: Date.now() + 100_000 } });
  const account = open();
  assert.equal(await account.token(), 'tok');
  await assert.rejects(account.token('tok'), fails('signed-out'));
  await assert.rejects(account.token(), fails('signed-out'));
});

test('web: a token in the address of an open page is removed and never used', async () => {
  const { win, data, go, open } = browser('#home');
  const account = open();
  assert.equal(go('#purchases'), true);
  assert.equal(go('#access_token=planted&expires_in=3600&state=s'), false);
  assert.equal(win.location.hash, '#purchases');
  assert.equal(data.size, 0);
  await assert.rejects(account.token(), fails('signed-out'));
  assert.equal(await account.returned(), null);
});

test('web: sign-in only at the published address', async () => {
  const at = (pathname, origin = 'https://example.test') => ({ origin, pathname });
  assert.ok(webAllowed('id', APP, at('/app/')) && webAllowed('id', APP, at('/app/index.html')));
  assert.ok(webAllowed('id', 'http://127.0.0.1:8000/', at('/', 'http://127.0.0.1:8000')));
  for (const [id, url, where] of [
    ['', APP, at('/app/')], ['id', '', at('/app/')], ['id', APP, at('/other/')], ['id', APP, at('/app')],
    ['id', APP, at('/app/', 'https://someone.github.test')], ['id', 'https://example.test/app', at('/app-copy/')],
    ['id', 'https://example.test', at('/', 'https://example.test.evil.test')],
    ['id', 'http://example.test/app/', at('/app/', 'http://example.test')], ['id', `${APP}?x=1`, at('/app/')],
  ]) assert.equal(webAllowed(id, url, where), false, `${id} ${url} ${where.origin}${where.pathname}`);

  // Anywhere else nothing starts, and an answer is removed without being used.
  const { win, data, open } = browser('#access_token=tok&expires_in=3600&state=s', {
    'spendvice-google-state': { state: 's', hash: '' },
    'spendvice-google-token': { token: 'old', expires: Date.now() + 100_000 },
  });
  const account = open({ appUrl: 'https://elsewhere.test/app/' });
  assert.equal(win.location.hash, '');
  assert.equal(await account.available(), false);
  assert.equal(await account.current(), null);
  await assert.rejects(account.token(), fails('signed-out'));
  await assert.rejects(account.signIn(), fails('failed'));
  assert.equal(win.left, undefined);
  assert.equal(data.has('spendvice-google-state'), false);
});

test('web: the redirect address is the published one, and permission is removed at Google', async () => {
  const { win, open } = browser('', { 'spendvice-google-token': { token: 'tok', expires: Date.now() + 100_000 } });
  win.location.pathname = '/app/index.html';
  const account = open();
  assert.deepEqual(await account.signOut(), { revoked: false });
  assert.deepEqual(await account.signOut({ revoke: true }), { revoked: false, url: PERMISSIONS_URL });
  assert.equal(PERMISSIONS_URL, 'https://myaccount.google.com/permissions');
  account.signIn();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(new URL(win.left).searchParams.get('redirect_uri'), APP);
});

function phone(answers = {}) {
  const calls = [];
  const data = new Map();
  const plugin = Object.fromEntries(['available', 'signIn', 'token', 'signOut'].map((name) => [name, async (options) => {
    calls.push([name, options]);
    const answer = answers[name];
    if (answer?.code) throw Object.assign(new Error(answer.code), { code: answer.code });
    return answer ?? {};
  }]));
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  const account = nativeAccount({ plugin, storage, fetcher: async () => Response.json({ user: { emailAddress: 'a@example.test' } }) });
  return { account, calls, data };
}

test('phone: the token is never stored or sent back, and signing out sticks', async () => {
  const { account, calls, data } = phone({
    signIn: { token: 'secret', email: 'b@example.test' }, token: { token: 'secret' }, signOut: { revoked: true },
  });
  await assert.rejects(account.token(), fails('signed-out'));
  assert.equal(calls.length, 0);
  assert.deepEqual(await account.signIn(), { email: 'b@example.test' });
  assert.equal(await account.token(), 'secret');
  await account.token('secret');
  assert.deepEqual(await account.signOut({ revoke: true }), { revoked: true });
  assert.equal(await account.current(), null);
  await assert.rejects(account.token(), fails('signed-out'));
  // What a debug build's bridge could log: nothing that names anyone or opens anything.
  assert.deepEqual(calls, [['signIn', { another: false }], ['token', {}], ['token', { refused: true }], ['signOut', { revoke: true }]]);
  assert.ok(![...data.values()].join().includes('secret'));
});

test('phone: another account, and a permission that could not be removed', async () => {
  const { account, calls } = phone({ signIn: { token: 't', revoked: true }, signOut: { revoked: false } });
  // Without a name from the plugin the account is asked of Drive.
  assert.deepEqual(await account.signIn({ another: true }), { email: 'a@example.test', revoked: true });
  assert.deepEqual(calls[0], ['signIn', { another: true }]);
  assert.deepEqual(await account.signOut({ revoke: true }), { revoked: false, url: PERMISSIONS_URL });
});

test('phone: the codes of the plugin', async () => {
  for (const [native, code, extra] of [['CANCELLED', 'signed-out', 'cancelled'], ['OFFLINE', 'offline'], ['SETUP', 'failed'], ['FAILED', 'failed']]) {
    const { account } = phone({ signIn: { code: native } });
    await assert.rejects(account.signIn(), (e) => fails(code)(e) && (!extra || e[extra] === true));
  }
  const { account, data } = phone({ token: { code: 'SIGNED_OUT' } });
  data.set('spendvice-account', '{"email":null}');
  await assert.rejects(account.token(), fails('signed-out'));
  assert.equal(await account.current(), null);
});

test('phone: a cancelled consent screen does not remove the sign-in', async () => {
  const { account, data } = phone({ token: { code: 'CANCELLED' } });
  data.set('spendvice-account', '{"email":"a@example.test"}');
  await assert.rejects(account.token(), (e) => fails('signed-out')(e) && e.cancelled === true);
  assert.deepEqual(await account.current(), { email: 'a@example.test' });
});

test('web: asking for another account and not choosing keeps the sign-in', async () => {
  const { win, open } = browser('', { 'spendvice-google-token': { token: 'tok', expires: Date.now() + 100_000 } });
  const account = open();
  account.signIn({ another: true });
  await new Promise((resolve) => setTimeout(resolve));
  assert.ok(win.left);
  assert.equal(await account.token(), 'tok');
});

test('a file over the size cap is not downloaded', async () => {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    return url.includes('alt=media') ? new Response('ok') : Response.json({ files: [
      { id: '1', name: 'big', size: String(MAX_BYTES + 1), modifiedTime: '2026-01-01T00:00:00.000Z' },
      { id: '2', name: 'fits', size: String(MAX_BYTES), modifiedTime: '2026-01-01T00:00:00.123Z' },
    ] });
  };
  const drive = driveTransport(async () => 't', { fetcher });
  await assert.rejects(drive.read('big'), fails('damaged'));
  assert.ok(!asked.some((url) => url.includes('alt=media')));
  assert.equal((await drive.read('fits')).length, 2);
  const listed = await drive.list();
  assert.equal(listed.find((f) => f.name === 'fits').modified, Date.parse('2026-01-01T00:00:00Z') + 123);
});

test('a listing that does not end is given up', async () => {
  let pages = 0;
  const fetcher = async () => Response.json({ files: [], nextPageToken: String(++pages) });
  await assert.rejects(driveTransport(async () => 't', { fetcher }).list(), fails('failed'));
  assert.equal(pages, 20);
});

test('under Node the stand-in signs in without any screen', async () => {
  assert.deepEqual(await Account.signIn(), { email: 'test@example.test' });
  assert.equal(await Account.token(), 'test-token-1');
  assert.deepEqual(await Account.signIn({ another: true }), { email: 'test@example.test', revoked: false });
  assert.deepEqual(await Account.signOut({ revoke: true }), { revoked: true });
});
