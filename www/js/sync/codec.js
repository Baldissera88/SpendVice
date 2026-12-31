// What is stored in the Drive app folder: meta.svsync (small, readable) and one encrypted file
// per device. The encryption is that of backup.js: PBKDF2-SHA-256 to a master key that cannot be
// taken out of the browser, a key per file from HKDF, AES-256-GCM with the header authenticated.

import { createKey, deriveMaster, toBase64, MIN_ITERATIONS } from '../backup.js';
import { SyncError } from './errors.js';
import { STAMP } from './clock.js';

export const FORMAT = 1;
export const META = 'meta.svsync';
export const deviceFile = (id) => `device-${id}.svsync`;
export const DEVICE_FILE = /^device-([A-Za-z0-9]{1,40})\.svsync$/;

const KDF = 'PBKDF2-SHA256';
const CHECK = 'spendvice-sync';
const MAX_ITERATIONS = 5_000_000;

const subtle = () => globalThis.crypto.subtle;
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const utf8 = (s) => new TextEncoder().encode(s);
const fromUtf8 = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const fileKey = (master, salt, use) => subtle().deriveKey(
  { name: 'HKDF', hash: 'SHA-256', salt, info: utf8('spendvice-sync') }, master,
  { name: 'AES-GCM', length: 256 }, false, [use]);

async function seal(master, plain, additionalData, fileSalt, iv) {
  return new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData }, await fileKey(master, fileSalt, 'encrypt'), plain));
}

async function open(master, data, additionalData, fileSalt, iv) {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, additionalData }, await fileKey(master, fileSalt, 'decrypt'), data));
}

// ---------- meta.svsync ----------

/** As it is checked for strength and as the key is made from it: no difference a keyboard makes. */
export const normalizePassphrase = (passphrase) => String(passphrase ?? '').normalize('NFC').trim();

/** A new key from a passphrase, and the meta document for it. */
export async function createMeta(passphrase) {
  const { master, salt, iterations } = await createKey(normalizePassphrase(passphrase));
  const fileSalt = random(16);
  const iv = random(12);
  const data = await seal(master, utf8(CHECK), utf8(CHECK), fileSalt, iv);
  const meta = {
    app: 'spendvice', v: FORMAT, kdf: { name: KDF, iterations, salt },
    check: { salt: toBase64(fileSalt), iv: toBase64(iv), data: toBase64(data) }, devices: [],
  };
  return { meta, key: master };
}

export const encodeMeta = (meta) => utf8(JSON.stringify(meta));

/** The meta document from its bytes; SyncError 'newer' or 'damaged'. */
export function decodeMeta(bytes) {
  let meta;
  try {
    meta = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new SyncError('damaged');
  }
  if (meta?.app === 'spendvice' && meta.v > FORMAT) throw new SyncError('newer');
  const { kdf, check } = meta ?? {};
  if (meta?.app !== 'spendvice' || meta.v !== FORMAT || kdf?.name !== KDF || typeof kdf.salt !== 'string'
    || !Number.isInteger(kdf.iterations) || kdf.iterations < MIN_ITERATIONS || kdf.iterations > MAX_ITERATIONS
    || [check?.salt, check?.iv, check?.data].some((x) => typeof x !== 'string')) throw new SyncError('damaged');
  meta.devices = (Array.isArray(meta.devices) ? meta.devices : []).filter((d) => typeof d?.id === 'string')
    .slice(0, 50).map((d) => ({ id: d.id, name: String(d.name ?? '').slice(0, 40), seen: Number(d.seen) || 0 }));
  return meta;
}

/** Whether `key` is the one the meta document was made with. */
export async function fitsKey(meta, key) {
  try {
    const { salt, iv, data } = meta.check;
    return fromUtf8(await open(key, fromBase64(data), utf8(CHECK), fromBase64(salt), fromBase64(iv))) === CHECK;
  } catch {
    return false;
  }
}

/** The key for a passphrase, checked against the meta document; SyncError 'wrong-passphrase'. */
export async function keyFor(meta, passphrase) {
  const clean = normalizePassphrase(passphrase);
  if (!clean) throw new SyncError('wrong-passphrase');
  const key = await deriveMaster(clean, fromBase64(meta.kdf.salt), meta.kdf.iterations);
  if (!(await fitsKey(meta, key))) throw new SyncError('wrong-passphrase');
  return key;
}

// ---------- Device files ----------

const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

const EXTRA = ['to', 't', 'ch', 'x', 'nf', 'dt'];
const LISTS = ['nf', 'dt'];

/** The records of a replica as plain JSON, keys in order: equal replicas give equal text. */
export function replicaText({ device = '', name = '', at = 0, pruned = 0, w, records }) {
  const r = [...records.keys()].sort().map((key) => {
    const rec = records.get(key);
    const { u, v, d, o } = rec;
    const extra = EXTRA.filter((field) => rec[field]).map((field) => [field, rec[field]]);
    if (extra.length) return [key, u, d ? null : v, o ?? null, Object.fromEntries(extra)];
    return [key, u, d ? null : v, ...(o ? [o] : [])];
  });
  return JSON.stringify({ app: 'spendvice', v: FORMAT, device, name, at, pruned, ...(w ? { w } : {}), r });
}

export function parseReplica(plain) {
  const file = JSON.parse(plain);
  if (file?.app === 'spendvice' && file.v > FORMAT) throw new SyncError('newer');
  if (file?.app !== 'spendvice' || file.v !== FORMAT || !Array.isArray(file.r)) throw new SyncError('damaged');
  const records = new Map();
  for (const [key, u, v, o, extra] of file.r) {
    if (typeof key !== 'string' || !key.includes('/') || typeof u !== 'string' || !STAMP.test(u)) throw new SyncError('damaged');
    const rec = { u, ...(v === null && !key.startsWith('=/') ? { d: true } : { v }), ...(Array.isArray(o) ? { o } : {}) };
    for (const field of EXTRA) if (extra?.[field] && (!LISTS.includes(field) || Array.isArray(extra[field]))) rec[field] = extra[field];
    records.set(key, rec);
  }
  return {
    device: String(file.device ?? ''), name: String(file.name ?? '').slice(0, 40),
    at: Number(file.at) || 0, pruned: Number(file.pruned) || 0, w: String(file.w ?? ''), records,
  };
}

/** Replica → bytes: one line of header, then the encrypted content. */
export async function encode(replica, key) {
  const fileSalt = random(16);
  const iv = random(12);
  let plain = utf8(replicaText(replica));
  const gz = typeof CompressionStream === 'function';
  if (gz) plain = await through(plain, new CompressionStream('gzip'));
  const header = utf8(`${JSON.stringify({ app: 'spendvice', sync: FORMAT, gz, salt: toBase64(fileSalt), iv: toBase64(iv) })}\n`);
  const data = await seal(key, plain, header, fileSalt, iv);
  const out = new Uint8Array(header.length + data.length);
  out.set(header);
  out.set(data, header.length);
  return out;
}

/** Bytes → replica. SyncError 'newer' for a file of a later format, 'damaged' for anything else. */
export async function decode(bytes, key) {
  try {
    const end = bytes.indexOf(10);
    if (end < 0 || end > 500) throw new SyncError('damaged');
    const header = JSON.parse(fromUtf8(bytes.subarray(0, end)));
    if (header?.app === 'spendvice' && header.sync > FORMAT) throw new SyncError('newer');
    if (header?.app !== 'spendvice' || header.sync !== FORMAT) throw new SyncError('damaged');
    let plain = await open(key, bytes.subarray(end + 1), bytes.subarray(0, end + 1), fromBase64(header.salt), fromBase64(header.iv));
    if (header.gz) {
      // A browser that cannot unpack was not what wrote it.
      if (typeof DecompressionStream !== 'function') throw new SyncError('newer');
      plain = await through(plain, new DecompressionStream('gzip'));
    }
    return parseReplica(fromUtf8(plain));
  } catch (error) {
    if (error instanceof SyncError) throw error;
    throw new SyncError('damaged');
  }
}
