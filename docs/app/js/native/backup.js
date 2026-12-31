// The SpendBackup plugin on the phone (automatic backup), and its stand-in in a plain browser.
//
// folder()                      → { name, ok }   name is null when no folder is chosen
// chooseFolder()                → { name } or { cancelled: true }
// forget()                      releases the folder
// list()                        → { files: [{ id, name, size, modified }] }
// write({ name, data, replace }) → { id, name }  replace: id of a file the new one takes over
// read({ id })                  → { data }
// remove({ id })                deletes one of the app's backup files
// pickFile()                    → { name, data } or { cancelled: true }   (phone only)
// Errors carry code NO_FOLDER, NO_ACCESS, TOO_LARGE or FAILED.

import { isNative, isTest, fakeStore, expose } from './fake.js';

// Outside the app's own storage, like a real folder: "delete all data" leaves the files.
const FILES = 'spendvice-folder';

function fakePlugin() {
  const store = fakeStore('backup', { folder: null, broken: null, cancel: false });
  const files = () => JSON.parse(localStorage.getItem(FILES) || '[]');
  const keep = (all) => localStorage.setItem(FILES, JSON.stringify(all));
  const fail = (code) => { throw Object.assign(new Error(code), { code }); };
  const open = () => {
    const { folder, broken } = store.load();
    if (!folder) fail('NO_FOLDER');
    if (broken) fail(broken);
  };
  const info = ({ id, name, data, modified }) => ({ id, name, modified, size: new Blob([data]).size });

  expose('backup', {
    data: store.load,
    files,
    /** Puts a file in the folder, as another phone or a sync app would. */
    addFile(name, data, modified = Date.now()) { keep([...files(), { id: name, name, data, modified }]); },
    /** Every call fails with this code until it is cleared with null. */
    fail(code) { store.change((d) => { d.broken = code; }); },
    /** The next folder picker is closed without a choice. */
    cancel() { store.change((d) => { d.cancel = true; }); },
  });

  return {
    folder: async () => {
      const { folder, broken } = store.load();
      return { name: folder, ok: !!folder && !broken };
    },
    chooseFolder: async () => {
      if (store.load().cancel) {
        store.change((d) => { d.cancel = false; });
        return { cancelled: true };
      }
      store.change((d) => { d.folder = 'SpendVice'; d.broken = null; });
      return { name: 'SpendVice' };
    },
    forget: async () => { store.change((d) => { d.folder = null; }); },
    list: async () => { open(); return { files: files().map(info) }; },
    write: async ({ name, data, replace }) => {
      open();
      const all = files().filter((f) => f.id !== replace);
      let free = name;
      for (let n = 1; all.some((f) => f.name === free); n++) free = name.replace(/\.json$/, ` (${n}).json`);
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      keep([...all, { id, name: free, data, modified: Date.now() }]);
      return { id, name: free };
    },
    read: async ({ id }) => {
      open();
      const file = files().find((f) => f.id === id) ?? fail('FAILED');
      return { data: file.data };
    },
    remove: async ({ id }) => { open(); keep(files().filter((f) => f.id !== id)); },
    pickFile: async () => ({ cancelled: true }),
  };
}

// A computer: no folder to write to by itself. Files are downloaded and picked by the page.
const absent = () => ({
  folder: async () => ({ name: null, ok: false }),
  chooseFolder: async () => ({ cancelled: true }),
  forget: async () => {},
  list: async () => ({ files: [] }),
  write: async () => { throw Object.assign(new Error('NO_FOLDER'), { code: 'NO_FOLDER' }); },
  read: async () => { throw Object.assign(new Error('FAILED'), { code: 'FAILED' }); },
  remove: async () => {},
  pickFile: async () => ({ cancelled: true }),
});

export const Backup = isNative ? window.Capacitor.Plugins.SpendBackup : isTest ? fakePlugin() : absent();
