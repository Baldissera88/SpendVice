// The backup page, restoring, and what other screens show about backups.

import { h, icon, toast, dialog, confirmDialog, field, select, dateText } from '../ui.js';
import { t, tn, setLocale, fmtNumber, currencyName } from '../i18n/index.js';
import {
  exportBackup, readBackup, openBackup, isEncrypted, summarize, keepPhoneSettings, restoredRules, createKey, BackupError,
} from '../backup.js';
import { runBackup, keyStore, newestBackups, nameDate, isEmpty, isOverdue, isOwn, holdBackups } from '../backup-auto.js';
import { Backup } from '../native/backup.js';
import { isNative } from '../native/fake.js';
import { isWeb } from '../platform.js';
import { replaceState } from '../replace.js';
import { Sync } from '../sync/index.js';
import { confirmReplace, pauseSync, restoreAnswers, problemText } from './sync.js';
import { isoDate, timeOfDay } from '../dates.js';
import { backLink } from './common.js';

const KEEP = [3, 7, 14, 30];
const MIN_PASSPHRASE = 8;

const errorText = (code) => {
  if (code === 'NO_ACCESS' || code === 'NO_FOLDER') return t('backup.errorAccess');
  if (code === 'KEY') return t('backup.errorKey');
  if (code === 'TOO_LARGE') return t('backup.tooLargeWrite');
  return t('backup.errorWrite');
};

const when = (at) => (isoDate(at) === isoDate() ? t('backup.todayAt', { time: timeOfDay(at) }) : `${dateText(at)} ${timeOfDay(at)}`);

const failedDialog = (text) => dialog({ title: t('settings.restoreFailed'), text });

// ---------- Restore ----------

/**
 * Asks for the passphrase until the file opens or the person gives up. Resolves with
 * { backup, passphrase }, or null.
 */
async function unlock(text) {
  let problem = null;
  for (;;) {
    const input = h('input', { type: 'password', name: 'passphrase', autocomplete: 'off', 'aria-label': t('backup.passField') });
    const ok = await dialog({
      title: t('backup.passTitle'),
      text: t('backup.passAsk'),
      body: (close) => h('form', { onsubmit: (e) => { e.preventDefault(); close(true); } },
        field(t('backup.passField'), input),
        problem ? h('p', { class: 'danger-text', role: 'alert' }, problem) : null),
      actions: [{ label: t('backup.open'), value: true, kind: 'primary' }, { label: t('common.cancel'), value: false }],
      onOpen: () => input.focus(),
    });
    if (!ok) return null;
    toast(t('backup.busy'));
    try {
      const passphrase = input.value;
      return { backup: await openBackup(text, passphrase), passphrase };
    } catch (error) {
      if (!['WRONG', 'PASSPHRASE'].includes(error.code)) throw error;
      problem = error.message;
    }
  }
}

/** True with sync on or paused: what the restore means for the other devices is then asked. */
const synced = () => !!(Sync.status().on || Sync.status().paused);

/**
 * The preview, and for a synced device the answer: false, true (no sync), 'only', 'combine' or
 * 'replace'. Cancelling the last question goes back to the preview.
 */
async function confirmRestore(ctx, backup, passphrase) {
  for (;;) {
    const answer = await preview(ctx, backup, passphrase);
    if (answer !== 'replace') return answer;
    if (await confirmReplace({ state: keepPhoneSettings(structuredClone(backup.state), ctx.state) })) return answer;
  }
}

function preview(ctx, backup, passphrase) {
  // As it would be after the restore: what is too broad to be let in is already gone.
  const restored = restoredRules(backup.state.rules, ctx.state.rules);
  const s = summarize({ ...backup, state: { ...backup.state, rules: restored.rules } });
  const row = (label, value) => h('div', { class: 'kv' }, h('dt', {}, label), h('dd', {}, value));
  const has = ctx.state.purchases.length;
  const protects = !!ctx.state.backup.encrypted;
  return dialog({
    title: t('backup.previewTitle'),
    body: h('div', {},
      // A plain file can have been written or changed by anyone.
      protects && !passphrase ? h('p', { class: 'danger-text backup-plain' }, t('backup.notEncrypted')) : null,
      h('dl', {},
        row(t('backup.made'), s.exportedAt ? `${dateText(s.exportedAt)} ${timeOfDay(s.exportedAt)}` : t('backup.unknown')),
        row(t('backup.purchases'), fmtNumber(s.purchases)),
        s.from ? row(t('backup.period'), t('backup.periodValue', { from: dateText(s.from), to: dateText(s.to) })) : null,
        row(t('backup.trips'), fmtNumber(s.trips)),
        s.people ? row(t('backup.people'), fmtNumber(s.people)) : null,
        s.rules ? row(t('backup.rules'), fmtNumber(s.rules)) : null,
        s.rules ? row(t('backup.ruleApps'), h('span', {}, s.ruleApps.map((a) => h('span', { class: 'rule-app' },
          a.name, a.name === a.pkg ? null : h('small', {}, a.pkg))))) : null,
        s.ignoreRules ? row(t('backup.ruleIgnores'), fmtNumber(s.ignoreRules)) : null,
        row(t('backup.currency'), currencyName(s.home))),
      restored.dropped ? h('p', { class: 'danger-text' }, tn('backup.broadSkipped', restored.dropped)) : null,
      s.skipped ? h('p', { class: 'danger-text' }, tn('backup.skipped', s.skipped)) : null,
      isEmpty(ctx.state) ? null : h('p', { class: 'backup-replaces' },
        has ? tn('backup.replaces', has) : t('backup.replacesAll')),
      passphrase && !protects ? h('p', {}, t('backup.willProtect')) : null,
      // What the backup lacks must not be taken for deleted on the other devices.
      synced() ? h('div', { class: 'backup-sync sync-question' },
        h('p', {}, h('strong', {}, t(Sync.status().on ? 'sync.restoreChoose' : 'sync.restorePaused'))),
        restoreAnswers().map((line) => h('p', {}, line))) : null,
      h('p', { class: 'muted small' }, t('backup.keptPhone'))),
    actions: [
      ...(synced() ? [
        // The first one changes nothing anywhere else, and has the focus.
        { label: t('sync.ask.only'), value: 'only', kind: 'primary' },
        { label: t('sync.ask.combine'), value: 'combine' },
        { label: t('sync.ask.replace'), value: 'replace', kind: 'danger' },
      ] : [{ label: t('settings.restoreYes'), value: true, kind: has ? 'danger' : 'primary' }]),
      { label: t('common.cancel'), value: false },
    ],
  });
}

/**
 * A sheet that can not be closed, so that nothing is typed into a page that is about to be
 * replaced. Returns what takes it away again.
 */
function busy(text) {
  // Marked as unsaved input, so that a link from outside does not move the page either.
  const node = h('dialog', { class: 'dialog', 'aria-label': text, 'data-busy': true, 'data-dirty': true },
    h('p', { role: 'status', tabindex: '-1', autofocus: true }, text));
  let over = false;
  node.addEventListener('cancel', (e) => e.preventDefault());
  node.addEventListener('close', () => { if (!over) node.showModal(); });
  document.body.append(node);
  node.showModal();
  return () => {
    if (over) return;
    over = true;
    // A message shown meanwhile must not leave the page with the sheet.
    const box = document.getElementById('toast');
    if (box && node.contains(box)) document.body.append(box);
    node.close();
    node.remove();
  };
}

async function apply(ctx, backup, passphrase, answer) {
  const inSetup = !ctx.state.settings.watchedSetupDone;
  // A protected backup is never followed by unprotected ones. A passphrase this phone already
  // uses stays; otherwise the key is made from the one that opened the file.
  const adopt = passphrase && !(ctx.state.backup.encrypted && await keyStore.get());
  if (adopt) await keyStore.set(await createKey(passphrase));
  // Nothing is typed into a page that is about to be replaced (replace.js has the rest).
  const done = busy(t('backup.busy'));
  let state;
  try {
    state = await replaceState(ctx, (before) => {
      const next = keepPhoneSettings(backup.state, before);
      // Restored in the first run, this phone still has to be set up.
      if (inSetup) next.settings.watchedSetupDone = false;
      // Today's file may hold more than what was just restored: the next backup goes beside it.
      next.backup = { ...next.backup };
      delete next.backup.lastId;
      delete next.backup.lastName;
      delete next.backup.lastHash;
      if (passphrase) {
        next.backup.encrypted = true;
        if (next.backup.error === 'KEY') {
          delete next.backup.error;
          delete next.backup.failedSince;
        }
      }
      return next;
    });
  } catch (error) {
    // What waited in the inbox goes into the state that stays.
    done();
    ctx.render();
    ctx.sync();
    throw error;
  } finally {
    ctx.replacing = false;
    done();
  }
  await setLocale(state.settings.language);
  ctx.applyTheme();
  // The restored state is not taken for changes until this says what it is (sync/index.js).
  if (answer === 'only') await pauseSync();
  else if (answer === 'combine' || answer === 'replace') {
    // Offline and the like: the answer is kept, and carried out by the next run.
    // Off, no numbers were shown, so a replace is kept unconfirmed and asked about again.
    await Sync.adopt(answer, { confirmed: answer === 'replace' && !!Sync.status().on }).catch((error) => toast(problemText(error?.code)));
  }
  ctx.chosen = null;
  ctx.categoryMonth = '';
  ctx.filter = { month: '', trip: '', category: '' };
  if (inSetup) {
    ctx.setupStep = 2;
    toast(t('backup.restoredSetup'));
    await ctx.render();
  } else {
    toast(t('settings.restored'));
    ctx.go('home');
  }
  ctx.sync();
}

/**
 * Runs `work`, during which the state may be replaced. Purchases that arrive wait in the phone's
 * inbox, and then go into whichever state is left.
 */
async function holdingInbox(ctx, work) {
  const was = ctx.replacing;
  ctx.replacing = true;
  try {
    return await work();
  } finally {
    ctx.replacing = was;
    if (!was) ctx.sync();
  }
}

/** Takes the text of a backup file through passphrase, preview and replacement. */
export const restoreText = (ctx, text) => holdingInbox(ctx, () => restore(ctx, text));

async function restore(ctx, text) {
  let replacing = false;
  try {
    const opened = isEncrypted(text) ? await unlock(text) : { backup: readBackup(text), passphrase: null };
    // The preview says what the restore does to sync, so that has to be known.
    if (opened) await Sync.load();
    const answer = opened ? await confirmRestore(ctx, opened.backup, opened.passphrase) : null;
    if (answer) {
      replacing = true;
      await apply(ctx, opened.backup, opened.passphrase, answer);
      return true;
    }
  } catch (error) {
    if (!(error instanceof BackupError)) console.warn('restore failed', error?.name);
    // Past the preview the file has been read: it is storing it that failed.
    await failedDialog(error instanceof BackupError ? error.message : t(replacing ? 'error.save' : 'backup.readFailed'));
  }
  return false;
}

/** Reads a file of the backup folder or one picked by hand, and restores it. */
function restoreFrom(ctx, read) {
  return holdingInbox(ctx, async () => {
    let text;
    try {
      text = await read();
    } catch (error) {
      await failedDialog(error?.code === 'TOO_LARGE' ? t('backup.tooLarge') : t('backup.readFailed'));
      return false;
    }
    return typeof text === 'string' && restoreText(ctx, text);
  });
}

/** The button that opens a file: Android's picker on the phone, a file input in a browser. */
function filePicker(ctx, label, cls = 'btn') {
  if (isNative) {
    return h('button', {
      type: 'button', class: cls,
      onclick: () => restoreFrom(ctx, async () => {
        const picked = await Backup.pickFile();
        return picked.cancelled ? null : picked.data;
      }),
    }, label);
  }
  const input = h('input', {
    type: 'file', accept: 'application/json,.json', name: 'import', 'aria-label': label,
    onchange: () => {
      const chosen = input.files?.[0];
      input.value = '';
      if (!chosen) return;
      restoreFrom(ctx, () => {
        if (chosen.size > 20 * 1024 * 1024) throw Object.assign(new Error('large'), { code: 'TOO_LARGE' });
        return chosen.text();
      });
    },
  });
  return h('label', { class: `${cls} file` }, label, input);
}

// ---------- Folder and passphrase ----------

async function backUpNow(ctx) {
  const result = await runBackup(ctx, { force: true });
  if (result === 'written') toast(t('backup.written'));
  else if (result === 'failed') toast(errorText(ctx.state.backup.error));
  await ctx.render();
}

/**
 * Asked when the folder holds backups this install did not write: after a reinstall, or a folder
 * shared with another phone. Nothing in the folder is changed here. Returns false when the
 * question was closed without an answer.
 */
async function foundBackup(ctx, newest) {
  const empty = isEmpty(ctx.state);
  const read = async () => (await Backup.read({ id: newest.id })).data;
  const protectedThere = !ctx.state.backup.encrypted && isEncrypted(await read().catch(() => ''));
  const date = dateText(nameDate(newest.name));
  const answer = await dialog({
    title: t('backup.foundTitle'),
    text: empty ? t('backup.foundText', { date }) : t('backup.foundTextData', { date }),
    body: protectedThere ? h('p', { class: 'danger-text' }, t('backup.foundProtected')) : undefined,
    actions: [
      { label: t('backup.foundYes'), value: 'look', kind: 'primary' },
      { label: empty ? t('backup.foundNo') : t('backup.foundKeep'), value: 'keep' },
    ],
  });
  if (answer === 'look' && await restoreFrom(ctx, read)) return false;
  // Looked and cancelled is the same as keeping what is here.
  return answer === 'keep' || answer === 'look';
}

async function chooseFolder(ctx) {
  let chosen;
  try {
    chosen = await Backup.chooseFolder();
  } catch {
    toast(t('backup.folderFailed'));
    return;
  }
  if (chosen.cancelled) return;
  // Nothing is written before it is known what the folder holds and what the user wants.
  const release = holdBackups();
  try {
    const b = ctx.state.backup;
    Object.assign(b, { folder: chosen.name || 'SpendVice', auto: true });
    for (const key of ['lastHash', 'lastId', 'lastName', 'failedSince', 'error']) delete b[key];
    await ctx.save();
    await ctx.render();
    const files = (await Backup.list().catch(() => ({ files: [] }))).files;
    const newest = newestBackups(files).find((f) => !isOwn(b, f));
    if (newest && !(await foundBackup(ctx, newest))) return;
  } finally {
    release();
  }
  if (!isEmpty(ctx.state)) await backUpNow(ctx);
  else toast(t('backup.folderReady'));
}

async function forgetFolder(ctx) {
  if (!(await confirmDialog(t('backup.forgetTitle'), t('backup.forgetText'), t('backup.forgetYes')))) return;
  await Backup.forget();
  const { keep, encrypted, written } = ctx.state.backup;
  ctx.state.backup = {
    folder: null, auto: false, last: null, keep, ...(encrypted ? { encrypted } : {}), ...(written ? { written } : {}),
  };
  await ctx.save();
  await ctx.render();
}

async function newPassphrase(ctx) {
  const input = (name, label) => h('input', { type: 'password', name, autocomplete: 'new-password', 'aria-label': label });
  const first = input('passphrase', t('backup.passNew'));
  const second = input('passphrase2', t('backup.passAgain'));
  const problem = h('p', { class: 'danger-text', role: 'alert' });
  const check = () => {
    if (first.value.length < MIN_PASSPHRASE) return t('backup.passShort');
    return first.value === second.value ? '' : t('backup.passDiffer');
  };
  const ok = await dialog({
    title: t('backup.passTitle'),
    text: t('backup.passWarning'),
    body: (close) => {
      const form = h('form', {
        onsubmit: (e) => {
          e.preventDefault();
          problem.textContent = check();
          if (!problem.textContent) close(true);
        },
      }, field(t('backup.passNew'), first), field(t('backup.passAgain'), second), problem,
      // A button of the form itself, so that a mistake keeps the sheet open.
      h('button', { type: 'submit', class: 'btn primary big' }, t('backup.passSave')));
      return form;
    },
    actions: [{ label: t('common.cancel'), value: false }],
    onOpen: () => first.focus(),
  });
  if (!ok) return;
  toast(t('backup.busy'));
  await keyStore.set(await createKey(first.value));
  ctx.state.backup.encrypted = true;
  delete ctx.state.backup.lastHash;
  await ctx.save();
  if (ctx.state.backup.folder && !isEmpty(ctx.state)) await runBackup(ctx, { force: true });
  toast(t('backup.passOn'));
  await ctx.render();
}

async function removePassphrase(ctx) {
  if (!(await confirmDialog(t('backup.passOffTitle'), t('backup.passOffText'), t('backup.passOffYes'), 'danger'))) return;
  await keyStore.clear();
  delete ctx.state.backup.encrypted;
  delete ctx.state.backup.lastHash;
  if (ctx.state.backup.error === 'KEY') {
    delete ctx.state.backup.error;
    delete ctx.state.backup.failedSince;
  }
  await ctx.save();
  await ctx.render();
}

// ---------- The page ----------

function introCard(ctx) {
  return [
    h('section', { class: 'slip backup-intro' },
      h('p', { class: 'welcome-line' }, t('backup.lead')),
      h('p', {}, t('backup.how'))),
    h('button', { type: 'button', class: 'btn primary big', onclick: () => chooseFolder(ctx) }, t('backup.choose')),
    h('p', { class: 'muted small gap' }, t('backup.chooseHint')),
  ];
}

function statusCard(ctx, folderOk) {
  const b = ctx.state.backup;
  const broken = !folderOk || !!b.failedSince;
  const [cls, label] = broken ? ['bad', t('backup.failing')] : b.auto ? ['on', t('backup.working')] : ['off', t('backup.off')];
  const row = (term, value) => h('div', { class: 'kv' }, h('dt', {}, term), h('dd', {}, value));
  const auto = h('input', {
    type: 'checkbox', name: 'auto', checked: b.auto,
    onchange: async () => {
      b.auto = auto.checked;
      delete b.failedSince;
      delete b.error;
      await ctx.save();
      if (b.auto) await runBackup(ctx);
      await ctx.render();
    },
  });
  const keep = select({ name: 'keep', value: String(b.keep), 'aria-label': t('backup.keep') },
    [...new Set([...KEEP, b.keep])].sort((x, y) => x - y).map((n) => [String(n), fmtNumber(n)]));
  keep.addEventListener('change', async () => {
    b.keep = Number(keep.value);
    await ctx.save();
  });
  return h('section', { class: 'card backup-status' },
    h('p', { class: `state ${cls}`, role: 'status' }, label),
    h('h2', {}, b.last ? t('backup.lastAt', { when: when(b.last) }) : t('backup.never')),
    broken ? [
      h('p', { class: 'danger-text' }, errorText(folderOk ? b.error : 'NO_ACCESS')),
      b.error === 'KEY'
        ? h('button', { type: 'button', class: 'btn primary big gap-below', onclick: () => newPassphrase(ctx) }, t('backup.passChange'))
        : h('button', { type: 'button', class: 'btn primary big gap-below', onclick: () => chooseFolder(ctx) }, t('backup.choose')),
    ] : null,
    h('dl', {},
      row(t('backup.folder'), b.folder),
      b.lastName ? row(t('backup.file'), b.lastName) : null,
      row(t('backup.protection'), b.encrypted ? t('backup.encryptedYes') : t('backup.encryptedNo'))),
    h('button', { type: 'button', class: `btn big${broken ? '' : ' primary'}`, onclick: () => backUpNow(ctx) }, t('backup.now')),
    h('label', { class: 'choice gap' }, auto, h('span', {}, h('strong', {}, t('backup.auto')), h('small', {}, t('backup.autoHint')))),
    h('div', { class: 'gap' }, field(t('backup.keep'), keep, t('backup.keepHint'))),
    h('div', { class: 'backup-links' },
      h('button', { type: 'button', class: 'btn quiet', onclick: () => chooseFolder(ctx) }, t('backup.change')),
      h('button', { type: 'button', class: 'btn quiet', onclick: () => forgetFolder(ctx) }, t('backup.forget'))));
}

function passphraseCard(ctx) {
  const on = !!ctx.state.backup.encrypted;
  const box = h('input', {
    type: 'checkbox', name: 'encrypt', checked: on,
    onchange: async () => {
      const wanted = box.checked;
      // The box follows what was actually done, not the tap.
      box.checked = on;
      await (wanted ? newPassphrase(ctx) : removePassphrase(ctx));
    },
  });
  return h('section', { class: 'card' },
    h('h2', {}, t('backup.passTitle')),
    h('label', { class: 'choice' }, box, h('span', {}, h('strong', {}, t('backup.passUse')), h('small', {}, t('backup.passHint')))),
    on ? h('button', { type: 'button', class: 'btn gap', onclick: () => newPassphrase(ctx) }, t('backup.passChange')) : null);
}

function restoreCard(ctx, files) {
  return h('section', { class: 'card' },
    h('h2', {}, t('backup.restoreTitle')),
    h('p', { class: 'muted small' }, t('backup.restoreText')),
    files.length ? [
      h('h3', {}, t('backup.folderFiles')),
      h('div', { class: 'stack backup-files' }, files.map((f) => h('button', {
        type: 'button', class: 'btn left', title: f.name,
        onclick: () => restoreFrom(ctx, async () => (await Backup.read({ id: f.id })).data),
      }, t('backup.fileRow', { date: dateText(nameDate(f.name)), size: fmtNumber(Math.max(1, Math.round(f.size / 1024))) })))),
    ] : null,
    h('div', { class: 'stack' }, filePicker(ctx, t('backup.pick'))));
}

function copyCard(ctx) {
  return h('section', { class: 'card' },
    h('h2', {}, t('backup.copyTitle')),
    h('p', { class: 'muted small' }, t('backup.copyText')),
    h('button', {
      type: 'button', class: 'btn',
      onclick: async () => {
        try {
          const key = ctx.state.backup.encrypted ? await keyStore.get() : null;
          if (ctx.state.backup.encrypted && !key) throw new BackupError('KEY', 'errorKey');
          await exportBackup(ctx.state, key);
          toast(t('settings.backupDone'));
        } catch (error) {
          toast(error instanceof BackupError ? error.message : t('settings.backupFailed'));
        }
      },
    }, t('settings.backup')));
}

export async function backupView(ctx) {
  const b = ctx.state.backup;
  let folderOk = false;
  let files = [];
  if (b.folder) {
    try {
      folderOk = (await Backup.folder()).ok;
      if (folderOk) files = newestBackups((await Backup.list()).files);
    } catch {
      folderOk = false;
    }
  }
  return h('div', { class: 'backup' },
    backLink('settings', t('nav.settings')),
    h('h1', {}, t('backup.title')),
    // A browser can not be given a folder to write to by itself.
    isWeb() ? null : b.folder ? statusCard(ctx, folderOk) : introCard(ctx),
    passphraseCard(ctx),
    restoreCard(ctx, files),
    copyCard(ctx),
    h('p', { class: 'muted small' }, t('backup.contents'),
      // A taught format keeps the notification it was made from, and takes it into the file.
      ctx.state.rules.some((r) => r.example) ? ` ${t('settings.backupExample')}` : ''));
}

// ---------- Slots on other screens ----------

/** Home shows this first when automatic backup keeps failing, or null. */
export function backupWarning(ctx) {
  if (!isOverdue(ctx.state)) return null;
  return h('a', { class: 'card notice warning backup-warning', href: '#settings/backup' },
    icon('alert'),
    h('div', {},
      h('h2', {}, t('backup.homeTitle')),
      h('p', {}, t('backup.homeText')),
      h('span', { class: 'action' }, t('backup.homeAction'))));
}

/** The first run offers this on its first step. */
export function restoreOffer(ctx) {
  return h('section', { class: 'card restore-offer' },
    h('h2', {}, t('backup.offerTitle')),
    h('p', { class: 'muted small' }, t('backup.offerText')),
    h('div', { class: 'stack' }, filePicker(ctx, t('backup.pick'))));
}

/** The manual export and import now live on the backup page. */
export function backupActions(ctx) {
  return null;
}
