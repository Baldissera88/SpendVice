// Sign-in with Google, for sync.
//
// Account.available()   → boolean: false when sign-in cannot work here
// Account.signIn()      → { email }  Google's own account and consent screen. On the web the page
//                         leaves for Google and the promise never settles; see returned().
// Account.signIn({ another: true }) → { email, revoked }  the account is asked for again; on the
//                         phone the permission of the account before is removed when another is
//                         picked, and `revoked` says whether it was.
// Account.current()     → { email } or null, without UI. email is null when it is not known.
// Account.token(refused) → an access token; SyncError 'signed-out' when the person must sign in
//                         again. `refused` is a token that Drive has turned down.
// Account.signOut({ revoke }) → { revoked }  revoke: also remove the permission. When that could
//                         not be done (always on the web) the answer has `url`, Google's page
//                         where the person can remove it.
// Account.returned()    → once after a web sign-in: { ok: true } or { error }, otherwise null
// All of them are async. Errors are SyncError.
//
// The token is never written to disk: on the phone Play services keeps it, on the web it lives
// in memory and in sessionStorage.
//
// app.js imports this module first: the answer of a web sign-in is in the address, and it must be
// gone before anything else reads it.

import { SyncError } from '../sync/errors.js';
import { GOOGLE_WEB_CLIENT_ID, WEB_APP_URL } from '../config.js';
import { fakeStore, expose } from './fake.js';
import { environment } from '../platform.js';

export const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const PERMISSIONS_URL = 'https://myaccount.google.com/permissions';
const ABOUT_URL = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)';

const TOKEN_KEY = 'spendvice-google-token';
const PENDING_KEY = 'spendvice-google-state';
const EMAIL_KEY = 'spendvice-google-email';
// Kept on the phone: that the person has signed in, and as whom. No token.
const MARKER_KEY = 'spendvice-account';
// A token is given up a little before Google does.
const MARGIN = 60_000;

// ---------- Pure parts of the web flow ----------

export function authUrl(clientId, redirectUri, state) {
  return `${AUTH_URL}?${new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'token', scope: SCOPE, state, prompt: 'select_account',
  })}`;
}

/**
 * Sign-in only runs at the address the web edition is published on, so that a copy served from
 * anywhere else can not use it. `appUrl` is also the redirect address, exactly as registered.
 */
export const webAllowed = (clientId, appUrl, { origin, pathname }) => !!clientId
  && /^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)\/([^?#]*\/)?$/.test(appUrl)
  && `${origin}${pathname}`.startsWith(appUrl);

/** The parameters of Google's answer in a '#…' address, or null for any other address. */
export function parseFragment(hash) {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  return params.has('access_token') || (params.has('error') && params.has('state')) ? params : null;
}

/** 32 hex characters of chance. */
export const newState = (crypto) => [...crypto.getRandomValues(new Uint8Array(16))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * What an answer is worth: { token, expires } or { error }. `expected` is the state that was sent;
 * without one, or with another, nothing of the answer is used.
 */
export function readAnswer(params, expected, now) {
  if (!expected || params.get('state') !== expected) return { error: 'state' };
  if (params.has('error')) return { error: params.get('error') === 'access_denied' ? 'access_denied' : 'failed' };
  const token = params.get('access_token');
  const seconds = Number(params.get('expires_in'));
  if (!token || !(seconds > 0)) return { error: 'failed' };
  const scope = params.get('scope');
  if (scope !== null && !scope.split(' ').includes(SCOPE)) return { error: 'scope' };
  return { token, expires: now + seconds * 1000 - MARGIN };
}

/** The account a token belongs to, or null: nothing depends on knowing it. */
export async function emailOf(token, fetcher = (...args) => fetch(...args)) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetcher(ABOUT_URL, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
      credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    });
    if (!response.ok) return null;
    const email = (await response.json())?.user?.emailAddress;
    return typeof email === 'string' ? email : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const revoked = (asked, done) => ({ revoked: done, ...(asked && !done && { url: PERMISSIONS_URL }) });

// ---------- The web edition ----------

export function webAccount({ clientId, appUrl, win = window, fetcher, now = Date.now }) {
  const allowed = webAllowed(clientId, appUrl, win.location);
  // Storage can be switched off in a browser; the token then lives as long as the page.
  const session = {
    get(key) {
      try { return JSON.parse(win.sessionStorage.getItem(key)); } catch { return null; }
    },
    set(key, value) {
      try { win.sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* memory only */ }
    },
    drop(key) {
      try { win.sessionStorage.removeItem(key); } catch { /* nothing kept */ }
    },
  };
  let held = null;
  let email = null;
  let result = null;

  function forget() {
    held = null;
    email = null;
    session.drop(TOKEN_KEY);
    session.drop(EMAIL_KEY);
  }

  function valid() {
    if (!allowed) return null;
    held ??= session.get(TOKEN_KEY);
    if (held && !(held.expires > now())) forget();
    return held?.token ?? null;
  }

  async function who() {
    email ??= session.get(EMAIL_KEY);
    const token = valid();
    if (!email && token) {
      email = await emailOf(token, fetcher);
      if (email) session.set(EMAIL_KEY, email);
    }
    return { email };
  }

  /** Reads and removes Google's answer from the address. Runs once, when the page starts. */
  function takeAnswer() {
    const params = parseFragment(win.location.hash);
    if (!params) return;
    const pending = session.get(PENDING_KEY);
    // Back to where the person was, if that is an ordinary page of the app.
    const back = /^#[a-z][\w/-]*$/i.test(pending?.hash ?? '') ? pending.hash : '';
    // First of all: the token leaves the address and the history.
    win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search + back);
    session.drop(PENDING_KEY);
    if (!allowed) return;
    const answer = readAnswer(params, pending?.state, now());
    if (answer.error) {
      // An answer nobody asked for is not worth a message.
      if (pending) result = { error: answer.error };
      return;
    }
    forget();
    held = answer;
    session.set(TOKEN_KEY, held);
    result = { ok: true };
  }
  takeAnswer();

  // An answer that turns up while the app is open was not asked for by this page: it is removed
  // before the router sees it, and never used.
  const ordinary = () => (parseFragment(win.location.hash) ? '' : win.location.hash);
  let safe = ordinary();
  function scrub(event) {
    if (!parseFragment(win.location.hash)) {
      safe = win.location.hash;
    } else {
      win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search + safe);
    }
    // The event of a change carries the whole address: nobody else is given it.
    if (event?.newURL && parseFragment(new URL(event.newURL).hash)) event.stopImmediatePropagation();
  }
  // popstate comes first, hashchange after it.
  win.addEventListener('popstate', () => scrub());
  win.addEventListener('hashchange', scrub);

  return {
    available: async () => allowed,
    async signIn({ another = false } = {}) {
      if (!allowed) throw new SyncError('failed', 'sign-in is not set up', { reason: 'setup' });
      // The sign-in there is stays until Google has answered: a cancelled choice changes nothing.
      if (!another && valid()) return who();
      if (win.navigator?.onLine === false) throw new SyncError('offline');
      const state = newState(win.crypto);
      session.set(PENDING_KEY, { state, hash: win.location.hash });
      // Without the state the answer could not be checked.
      if (session.get(PENDING_KEY)?.state !== state) throw new SyncError('failed', 'no session storage');
      win.location.assign(authUrl(clientId, appUrl, state));
      // The page is leaving. It only settles if the browser brings this page back as it was.
      return new Promise((resolve, reject) => {
        win.addEventListener('pageshow', (event) => {
          if (event.persisted) reject(new SyncError('signed-out', 'cancelled', { cancelled: true }));
        }, { once: true });
      });
    },
    current: async () => (valid() ? who() : null),
    async token(refused) {
      const token = valid();
      if (token && token !== refused) return token;
      forget();
      throw new SyncError('signed-out');
    },
    // Access can only be removed at Google itself: the app talks to no other host, so the person
    // is given the page to open.
    async signOut({ revoke = false } = {}) {
      forget();
      session.drop(PENDING_KEY);
      return revoked(revoke, false);
    },
    async returned() {
      const value = result;
      result = null;
      return value;
    },
  };
}

// ---------- The phone ----------

const NATIVE_CODES = { SIGNED_OUT: 'signed-out', CANCELLED: 'signed-out', OFFLINE: 'offline' };

function fromNative(error) {
  if (error instanceof SyncError) return error;
  const code = error?.code;
  return new SyncError(NATIVE_CODES[code] ?? 'failed', code ?? 'FAILED', {
    ...(code === 'CANCELLED' && { cancelled: true }),
    ...(code === 'SETUP' && { reason: 'setup' }),
    ...(code === 'UNAVAILABLE' && { reason: 'unavailable' }),
  });
}

/**
 * Debug builds have the bridge write every plugin result to the console, and these calls answer
 * with the access token. The bridge asks `isLoggingEnabled` when the answer arrives, so it is off
 * until then. Release builds do not log at all.
 */
export function unlogger(bridge = () => globalThis.window?.Capacitor) {
  let waiting = 0;
  let was;
  return async (work) => {
    const cap = bridge();
    if (!cap) return work();
    if (!waiting++) {
      was = cap.isLoggingEnabled;
      cap.isLoggingEnabled = false;
    }
    try {
      return await work();
    } finally {
      if (!--waiting) cap.isLoggingEnabled = was;
    }
  };
}

export function nativeAccount({ plugin, storage = localStorage, fetcher, unlogged = unlogger() }) {
  const marker = () => {
    try { return JSON.parse(storage.getItem(MARKER_KEY)); } catch { return null; }
  };
  const call = async (method, options) => {
    try {
      // signIn and token answer with the token.
      return await unlogged(() => plugin[method](options));
    } catch (error) {
      throw fromNative(error);
    }
  };
  return {
    async available() {
      try {
        return !!(await plugin.available()).available;
      } catch {
        return false;
      }
    },
    async signIn({ another = false } = {}) {
      const answer = await call('signIn', { another });
      const account = { email: answer.email ?? await emailOf(answer.token, fetcher) };
      storage.setItem(MARKER_KEY, JSON.stringify(account));
      return another ? { ...account, revoked: !!answer.revoked } : account;
    },
    current: async () => marker(),
    async token(refused) {
      // Play services would hand out a token after "sign out" too, so the app's own note counts.
      if (!marker()) throw new SyncError('signed-out');
      try {
        // The plugin knows which token it gave out: the token itself is not sent back.
        return (await call('token', refused ? { refused: true } : {})).token;
      } catch (error) {
        // A consent screen that was closed says nothing about the sign-in.
        if (error.code === 'signed-out' && !error.cancelled) storage.removeItem(MARKER_KEY);
        throw error;
      }
    },
    async signOut({ revoke = false } = {}) {
      storage.removeItem(MARKER_KEY);
      const answer = await call('signOut', { revoke });
      return revoked(revoke, !!answer?.revoked);
    },
    returned: async () => null,
  };
}

// ---------- The stand-in for tests ----------

function fakeAccount() {
  const initial = {
    signedIn: false, expired: false, available: true, cancel: false, issued: 1, email: 'test@example.test',
    next: null, revokes: true,
  };
  // Node tests have no localStorage.
  let memory = structuredClone(initial);
  const store = globalThis.localStorage ? fakeStore('account', initial) : {
    load: () => memory,
    change: (edit) => { edit(memory); return memory; },
  };
  const tokenOf = (d) => `test-token-${d.issued}`;
  const signedIn = () => {
    const d = store.load();
    return d.signedIn && !d.expired;
  };
  const out = () => new SyncError('signed-out');

  expose('account', {
    data: store.load,
    /** The token is no longer good: the person must sign in again. */
    expire() { store.change((d) => { d.expired = true; }); },
    /** Signed out from outside the app. */
    signOut() { store.change((d) => { d.signedIn = false; }); },
    available(value) { store.change((d) => { d.available = value; }); },
    /** The account that is picked the next time the person asks for another one. */
    pick(email) { store.change((d) => { d.next = email; }); },
    /** false: Google does not remove the permission when asked. */
    revokes(value) { store.change((d) => { d.revokes = value; }); },
    /** The next sign-in screen is closed without a choice. */
    cancel() { store.change((d) => { d.cancel = true; }); },
  });

  return {
    available: async () => store.load().available,
    async signIn({ another = false } = {}) {
      const { available, cancel, email, next, revokes } = store.load();
      if (!available) throw new SyncError('failed', 'UNAVAILABLE', { reason: 'unavailable' });
      if (cancel) {
        store.change((d) => { d.cancel = false; });
        throw new SyncError('signed-out', 'cancelled', { cancelled: true });
      }
      const picked = (another && next) || email;
      store.change((d) => { d.signedIn = true; d.expired = false; d.email = picked; });
      return another ? { email: picked, revoked: revokes && picked !== email } : { email };
    },
    current: async () => (signedIn() ? { email: store.load().email } : null),
    async token(refused) {
      if (!signedIn()) throw out();
      const d = store.load();
      return refused === tokenOf(d) ? tokenOf(store.change((x) => { x.issued += 1; })) : tokenOf(d);
    },
    async signOut({ revoke = false } = {}) {
      const { revokes } = store.change((d) => { d.signedIn = false; d.expired = false; });
      return revoked(revoke, revoke && revokes);
    },
    returned: async () => null,
  };
}

// ---------- Which one ----------

const here = environment();
export const Account = here === 'native' ? nativeAccount({ plugin: window.Capacitor.Plugins.SpendSync })
  : here === 'test' ? fakeAccount()
    : webAccount({ clientId: GOOGLE_WEB_CLIENT_ID, appUrl: WEB_APP_URL });
