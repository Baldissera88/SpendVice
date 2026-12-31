// The Google Drive transport of sync: named files in the app's hidden folder (appDataFolder),
// over the Drive v3 REST API. Every failure leaves here as a SyncError.

import { SyncError } from './errors.js';
import { timeLimit } from '../rates.js';

export const FILES_URL = 'https://www.googleapis.com/drive/v3/files';
export const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'appDataFolder';
const TYPE = 'application/octet-stream';

/** Larger files are uploaded in pieces that can be resumed. */
export const SIMPLE_MAX = 4 * 1024 * 1024;
/** No file of the app comes near this; a larger one is not downloaded. */
export const MAX_BYTES = 50 * 1024 * 1024;
// Pages of 1000 files each. More than this is not the app's doing.
const MAX_PAGES = 20;
// Drive wants a multiple of 256 KiB.
const CHUNK = 1024 * 1024;
const TRIES = 4;
// Failures in a row, without a byte more being confirmed, before a resumable upload is given up.
const UPLOAD_FAILURES = 6;
const BASE_TIME = 30_000;
// The slowest connection that is still waited for, in bytes per millisecond (20 kB/s).
const SLOWEST = 20;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function listUrl(pageToken) {
  const query = new URLSearchParams({
    spaces: FOLDER, fields: 'nextPageToken,files(id,name,modifiedTime,size)', pageSize: '1000',
  });
  if (pageToken) query.set('pageToken', pageToken);
  return `${FILES_URL}?${query}`;
}

export const fileUrl = (id) => `${FILES_URL}/${encodeURIComponent(id)}`;

/** Where a file is uploaded to: a new one without `id`, otherwise over the one with that id. */
export function uploadUrl(type, id) {
  const target = id ? `${UPLOAD_URL}/${encodeURIComponent(id)}` : UPLOAD_URL;
  return `${target}?uploadType=${type}&fields=id`;
}

/** The body of a multipart upload: the file's description, then its bytes. */
export function multipartBody(metadata, bytes, boundary) {
  const encoder = new TextEncoder();
  const head = encoder.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`
    + `${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${TYPE}\r\n\r\n`);
  const tail = encoder.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  return body;
}

/** The first byte Drive does not have yet, from the Range header of a 308; null without one. */
export function nextOffset(range) {
  const match = /^bytes=0-(\d+)$/.exec(range ?? '');
  return match ? Number(match[1]) + 1 : null;
}

/** The reason Google gives in an error answer, '' when it gives none. */
export function reasonOf(text) {
  try {
    const { error } = JSON.parse(text);
    return error?.errors?.[0]?.reason ?? error?.details?.find((d) => d.reason)?.reason ?? '';
  } catch {
    return '';
  }
}

const RATE_LIMITS = ['rateLimitExceeded', 'userRateLimitExceeded'];
// The person left the box for Drive unticked, or the token is for something else.
const NO_PERMISSION = ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'insufficientScopes'];

export const isTransient = (status, reason = '') => status === 429 || (status >= 500 && status < 600)
  || (status === 403 && RATE_LIMITS.includes(reason));

/** The SyncError for an answer that is not a success. Only the status and Google's reason are kept. */
export function errorFor(status, reason = '') {
  const code = status === 401 || (status === 403 && NO_PERMISSION.includes(reason)) ? 'signed-out'
    : status === 403 && /quota.*exceeded/i.test(reason) && !RATE_LIMITS.includes(reason) ? 'quota'
      : 'failed';
  return new SyncError(code, `Drive ${status}${reason ? ` ${reason}` : ''}`, { status, reason });
}

const isOffline = () => globalThis.navigator?.onLine === false;

/**
 * driveTransport(getToken) -> { list, read, write, remove }.
 * getToken(rejected) resolves to an access token; `rejected` is one that Drive has just refused.
 * The options are for tests.
 */
export function driveTransport(getToken, options = {}) {
  const {
    fetcher = (...args) => fetch(...args), sleep = wait, backoff = 500, chunk = CHUNK, baseTime = BASE_TIME,
  } = options;

  const pause = (attempt, retryAfter) => {
    const asked = Math.min(Number(retryAfter) || 0, 30) * 1000;
    return sleep(Math.max(asked, backoff * 2 ** attempt * (1 + Math.random() / 4)));
  };

  async function token(rejected) {
    try {
      const value = await getToken(rejected);
      if (!value) throw new SyncError('signed-out');
      return value;
    } catch (error) {
      if (error instanceof SyncError) throw error;
      // An error class of another copy, or a plain one with a code.
      throw new SyncError(error?.code === 'offline' || isOffline() ? 'offline'
        : error?.code === 'signed-out' ? 'signed-out' : 'failed');
    }
  }

  /**
   * One exchange with Drive, inside a time limit that grows with the bytes moved.
   * A refused token is replaced once. Network failures throw SyncError 'offline'.
   */
  async function exchange(url, { method = 'GET', headers = {}, body, expect = 0 } = {}) {
    let value = await token();
    for (let renewed = false; ; renewed = true) {
      if (isOffline()) throw new SyncError('offline');
      const limit = timeLimit(baseTime + Math.ceil(Math.max(expect, body?.length ?? 0) / SLOWEST));
      let answer;
      try {
        const response = await fetcher(url, {
          method, body, signal: limit.signal, headers: { ...headers, Authorization: `Bearer ${value}` },
          // The token is the only credential, and nothing is to be kept on disk.
          credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        });
        answer = {
          status: response.status,
          header: (name) => response.headers.get(name),
          bytes: new Uint8Array(await response.arrayBuffer()),
        };
      } catch (error) {
        throw new SyncError('offline', `no answer (${error?.name ?? 'Error'})`);
      } finally {
        limit.done();
      }
      if (answer.status !== 401) return answer;
      if (renewed) throw errorFor(401);
      value = await token(value);
    }
  }

  const textOf = (answer) => new TextDecoder().decode(answer.bytes);
  const jsonOf = (answer) => {
    try {
      return JSON.parse(textOf(answer));
    } catch {
      throw new SyncError('failed', 'Drive: unreadable answer');
    }
  };

  /**
   * A request that must succeed, tried again after 429, 5xx and, unless it creates something,
   * a lost connection. `allow` lists other statuses that are handed back.
   */
  async function request(url, init = {}, allow = []) {
    for (let attempt = 0; ; attempt++) {
      let answer;
      try {
        answer = await exchange(url, init);
      } catch (error) {
        if (error.code !== 'offline' || init.method === 'POST' || isOffline() || attempt >= 2) throw error;
        await pause(attempt);
        continue;
      }
      if ((answer.status >= 200 && answer.status < 300) || allow.includes(answer.status)) return answer;
      const reason = reasonOf(textOf(answer));
      if (!isTransient(answer.status, reason) || attempt >= TRIES - 1) throw errorFor(answer.status, reason);
      await pause(attempt, answer.header('retry-after'));
    }
  }

  async function allFiles() {
    const files = [];
    let pageToken;
    let pages = 0;
    do {
      // Half a list is worse than none: the meta document could be in the other half.
      if (++pages > MAX_PAGES) throw new SyncError('failed', 'Drive: too many files');
      const page = jsonOf(await request(listUrl(pageToken)));
      files.push(...(page.files ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files.map((f) => ({ id: f.id, name: f.name, size: Number(f.size) || 0, modified: Date.parse(f.modifiedTime) || 0 }));
  }

  const erase = (id) => request(fileUrl(id), { method: 'DELETE' }, [404]);

  /**
   * One file per name. Drive allows several with the same name: the newest is kept and the
   * others are removed, which may wait for another time if it fails now. Of two equally new the
   * one with the higher id stays, so that every device keeps the same one.
   */
  async function byName() {
    const sorted = (await allFiles()).sort((a, b) => b.modified - a.modified || (a.id < b.id ? 1 : -1));
    const kept = new Map();
    for (const file of sorted) {
      if (!kept.has(file.name)) kept.set(file.name, file);
      else await erase(file.id).catch(() => {});
    }
    return kept;
  }

  /** A multipart upload of a small file. False when the file to replace is gone. */
  async function simple(id, metadata, bytes) {
    const boundary = `spendvice-${crypto.getRandomValues(new Uint32Array(4)).join('')}`;
    const answer = await request(uploadUrl('multipart', id), {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipartBody(metadata, bytes, boundary),
    }, id ? [404] : []);
    return answer.status !== 404;
  }

  /** Opens an upload session and gives its address, null when the file to replace is gone. */
  async function session(id, metadata, size) {
    const answer = await request(uploadUrl('resumable', id), {
      method: id ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': TYPE,
        'X-Upload-Content-Length': String(size),
      },
      body: new TextEncoder().encode(JSON.stringify(metadata)),
    }, id ? [404] : []);
    if (answer.status === 404) return null;
    const location = answer.header('location');
    // The token and the data go nowhere else.
    if (!location?.startsWith('https://www.googleapis.com/')) throw new SyncError('failed', 'Drive: no upload session');
    return location;
  }

  /**
   * A large file, piece by piece. After a failure Drive is asked how far it got and the upload
   * goes on from there; a session that is gone is started again. False when the file to
   * replace is gone.
   */
  async function resumable(id, metadata, bytes) {
    const size = bytes.length;
    let url = await session(id, metadata, size);
    if (!url) return false;
    let offset = 0;
    let furthest = 0;
    let failures = 0;
    let ask = false;
    for (;;) {
      const end = Math.min(offset + chunk, size);
      let answer = null;
      let failure;
      try {
        answer = await exchange(url, ask
          ? { method: 'PUT', headers: { 'Content-Range': `bytes */${size}` } }
          : { method: 'PUT', headers: { 'Content-Range': `bytes ${offset}-${end - 1}/${size}` }, body: bytes.subarray(offset, end) });
      } catch (error) {
        if (error.code !== 'offline' || isOffline()) throw error;
        failure = error;
      }
      if (answer) {
        if (answer.status === 200 || answer.status === 201) return true;
        if (answer.status === 308) {
          // Without a Range header the piece just sent is taken to have arrived; after a
          // question, what was confirmed before still holds.
          const asked = ask;
          offset = Math.min(nextOffset(answer.header('range')) ?? (asked ? offset : end), size);
          // All sent but not finished: ask. A Drive that never finishes is not asked for ever.
          ask = offset >= size;
          if (offset > furthest) {
            furthest = offset;
            failures = 0;
            continue;
          }
          // The answer to a question may be further back: send from there.
          if (asked && offset < size) continue;
          failure = new SyncError('failed', 'Drive: the upload does not advance');
        } else if (answer.status === 404 || answer.status === 410) {
          failure = errorFor(answer.status);
          url = null;
        } else {
          const reason = reasonOf(textOf(answer));
          failure = errorFor(answer.status, reason);
          if (!isTransient(answer.status, reason)) throw failure;
        }
      }
      if (++failures >= UPLOAD_FAILURES) throw failure;
      await pause(failures - 1, answer?.header('retry-after'));
      if (url) {
        ask = true;
      } else {
        url = await session(id, metadata, size);
        if (!url) return false;
        offset = 0;
        furthest = 0;
        ask = false;
      }
    }
  }

  const upload = (id, metadata, bytes) => (bytes.length > SIMPLE_MAX ? resumable : simple)(id, metadata, bytes);

  return {
    async list() {
      return [...(await byName()).values()].map(({ name, modified, size }) => ({ name, modified, size }));
    },
    async read(name) {
      const file = (await byName()).get(name);
      if (!file) return null;
      // Refused before anything is downloaded.
      if (file.size > MAX_BYTES) throw new SyncError('damaged', 'Drive: file too large', { file: name });
      const answer = await request(`${fileUrl(file.id)}?alt=media`, { expect: file.size }, [404]);
      return answer.status === 404 ? null : answer.bytes;
    },
    async write(name, bytes) {
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const file = (await byName()).get(name);
      if (file && await upload(file.id, { name }, data)) return;
      // New, or removed by another device while it was being written.
      await upload(null, { name, parents: [FOLDER] }, data);
    },
    async remove(name) {
      for (const file of await allFiles()) {
        if (file.name === name) await erase(file.id);
      }
    },
  };
}
