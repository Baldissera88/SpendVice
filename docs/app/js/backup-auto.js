// Automatic backup to a folder that survives uninstall (state.backup).
//
// state.backup  folder     name of the picked folder, or null (the permission is held natively)
//               auto       write after changes, at most once a day
//               last       time of the last written file; lastName, lastId, lastHash describe it
//               keep       how many files stay in the folder
//               encrypted  protect the files with the key made from the passphrase
//               failedSince, error   the first failure since the last success, and its code
//               written   [{ id, name }] of the files this install has written; only these are pruned

import { Backup } from './native/backup.js';
import { backupText, BackupError } from './backup.js';
import { isoDate } from './dates.js';
import { onChanged } from './hooks.js';

export const PREFIX = 'SpendVice-backup-';
// " (1)" is what Android adds when the name is taken.
const NAME = /^SpendVice-backup-(\d{4}-\d{2}-\d{2})(?: \(\d+\)|-\d+)?\.json$/;
export const WARN_AFTER_DAYS = 3;
const RETRY_MS = 60_000;
const MAX_WRITTEN = 100;

export const backupName = (now = new Date()) => `${PREFIX}${isoDate(now)}.json`;
export const nameDate = (name) => NAME.exec(String(name))?.[1] ?? null;

/** The app's own backups among the files of a folder, newest first. */
export function newestBackups(files) {
  return files.filter((f) => nameDate(f.name)).sort((a, b) => nameDate(b.name).localeCompare(nameDate(a.name))
    || (b.modified || 0) - (a.modified || 0) || b.name.localeCompare(a.name));
}

const writtenList = (backup) => (Array.isArray(backup.written) ? backup.written : []);

/** Whether this install wrote the file. Another phone, or an earlier install, may share the folder. */
export const isOwn = (backup, file) => writtenList(backup).some((w) => w?.id === file.id && w.name === file.name);

/**
 * The files to delete so that the newest `keep` of this install's own remain. `latest` is never
 * among them, and a file this install did not write is never among them.
 */
export function surplus(files, backup, latest) {
  const others = newestBackups(files).filter((f) => f.id !== latest && isOwn(backup, f));
  return others.slice(Math.max(0, (backup.keep || 7) - (latest ? 1 : 0)));
}

export const isEmpty = (state) => !state.purchases.length && !state.trips.length && !state.rules.length;

export const writtenToday = (state, now = new Date()) => !!state.backup.last && isoDate(state.backup.last) === isoDate(now);

/** True when automatic backup has been failing long enough to say so on Home. */
export function isOverdue(state, now = new Date()) {
  const { auto, failedSince } = state.backup;
  return !!(auto && failedSince) && now - new Date(failedSince) >= WARN_AFTER_DAYS * 86_400_000;
}

/** Changes when the data worth saving does. Rates and what was looked at do not count. */
export async function fingerprint(state) {
  const { rates, backup, billing, insights, settings, ...data } = state;
  const { pro, proSource, consent, pausedApps, watchedSetupDone, ...kept } = settings;
  const bytes = new TextEncoder().encode(JSON.stringify([data, kept]));
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- The encryption key ----------
// Kept beside the state, never in it, so it can not end up in a backup. "Delete all data"
// clears the whole store and takes it along.

function store(mode, work) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('spendvice', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', mode);
      const request = work(tx.objectStore('kv'));
      tx.oncomplete = () => { open.result.close?.(); resolve(request?.result); };
      tx.onerror = tx.onabort = () => reject(tx.error);
    };
  });
}

export const keyStore = {
  get: () => store('readonly', (s) => s.get('backupKey')).then((key) => key ?? null),
  set: (key) => store('readwrite', (s) => s.put(key, 'backupKey')),
  clear: () => store('readwrite', (s) => s.delete('backupKey')),
};

// ---------- Writing ----------

let queue = Promise.resolve();
let lastFailure = 0;
let checkedOn = null;
let held = 0;

/**
 * No automatic backup is written until the returned function is called, for as long as a
 * question about the folder is open.
 */
export function holdBackups() {
  held++;
  let done = false;
  return () => {
    if (!done) held--;
    done = true;
  };
}

const errorCode = (error) => (typeof error?.code === 'string' ? error.code : 'FAILED');

async function attempt(ctx, { force, now, plugin, keys }) {
  const { state } = ctx;
  const b = state.backup;
  if (!b.folder || (!force && !b.auto)) return 'off';
  if (!force) {
    if (held) return 'wait';
    if (isEmpty(state)) return 'empty';
    if (!b.failedSince && writtenToday(state, now)) return 'today';
    if (b.failedSince && now - lastFailure >= 0 && now - lastFailure < RETRY_MS) return 'wait';
  }
  const fail = (code) => {
    lastFailure = now.getTime();
    b.failedSince ||= now.toISOString();
    b.error = code;
    return 'failed';
  };
  const hash = await fingerprint(state);
  if (!force && !b.failedSince && hash === b.lastHash) {
    // Nothing new to save, but a removed folder is still worth knowing about. Once a day.
    if (checkedOn === isoDate(now)) return 'unchanged';
    checkedOn = isoDate(now);
    const folder = await plugin.folder().catch(() => null);
    if (ctx.state !== state) return 'replaced';
    return folder?.ok ? 'unchanged' : fail('NO_ACCESS');
  }
  try {
    const key = b.encrypted ? await keys.get() : null;
    // Never fall back to an unprotected file.
    if (b.encrypted && !key) throw new BackupError('KEY', 'errorKey');
    const data = await backupText(state, key, now);
    const name = backupName(now);
    // Only the file this phone wrote earlier today is replaced; another one keeps its place.
    const replace = b.lastName && nameDate(b.lastName) === isoDate(now) ? b.lastId : null;
    // Deleted or restored while the file was being made: that data must not be written.
    if (ctx.state !== state) return 'replaced';
    const written = await plugin.write({ name, data, replace });
    if (ctx.state !== state) return 'replaced';
    Object.assign(b, { last: now.toISOString(), lastName: written.name, lastId: written.id, lastHash: hash });
    delete b.failedSince;
    delete b.error;
    b.written = [...writtenList(b).filter((w) => w.id !== written.id && w.id !== replace),
      { id: written.id, name: written.name }].slice(-MAX_WRITTEN);
    // A failure to tidy up does not undo the backup that was just written.
    try {
      const { files } = await plugin.list();
      for (const file of surplus(files, b, written.id)) {
        await plugin.remove({ id: file.id });
        b.written = b.written.filter((w) => w.id !== file.id);
      }
    } catch (error) {
      console.warn('old backups were not removed', errorCode(error));
    }
    return 'written';
  } catch (error) {
    if (ctx.state !== state) return 'replaced';
    return fail(errorCode(error));
  }
}

/**
 * Writes a backup when one is due, or now with `force`. One at a time. Resolves with what
 * happened: 'written', 'failed', or why nothing was done. Saves the state when it changed.
 */
export function runBackup(ctx, { force = false, now = new Date(), plugin = Backup, keys = keyStore } = {}) {
  const run = queue.then(async () => {
    const { state } = ctx;
    const before = JSON.stringify(state.backup);
    const result = await attempt(ctx, { force, now, plugin, keys });
    if (ctx.state === state && JSON.stringify(state.backup) !== before) {
      await ctx.save();
      // Only the screens that show it are drawn again.
      const route = ctx.route?.();
      if (route === 'home' || (route === 'settings' && ctx.param() === 'backup')) await ctx.render();
    }
    return result;
  });
  queue = run.catch((error) => console.error(error));
  return run;
}

// Not awaited: a slow folder must not hold back the sync.
onChanged.push((ctx) => { runBackup(ctx).catch((error) => console.error(error)); });
