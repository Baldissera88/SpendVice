// On a computer two tabs could each save over what the other has saved, and a state that is behind
// would go out through sync as deletions. platform.js keeps one tab at work; this holds when the
// one set aside has not noticed yet (asleep, or brought back by the Back button): the newest tab's
// id is noted in localStorage, and every write asks for it first. In the app and in the tests
// nothing is claimed.

const KEY = 'spendvice-owner';

let id = null;
let lost = () => {};
let over = false;

/** This tab is the one at work from here on. `onLost` is called once a newer one has taken over. */
export function claimTab(onLost) {
  lost = onLost;
  over = false;
  id = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Without storage the tabs' lock is all there is.
    id = null;
  }
}

/** Whether this tab may still write. Asked right before a write, with nothing awaited between. */
export function mayWrite() {
  if (!id || (!over && localStorage.getItem(KEY) === id)) return true;
  if (!over) {
    over = true;
    lost();
  }
  return false;
}
