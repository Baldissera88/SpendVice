// Values worked out from the whole history, remembered until the data changes.
//
// The app counts a data version up before it reads anything it has just changed, and every time the
// state is written (store.js). A remembered value holds for one state object, one version and one
// length of the purchase list. Remembering is off until the app switches it on: elsewhere (tests)
// every value is worked out again, so that nothing has to know about versions to be right.

let version = 0;
let on = false;
let kept = new WeakMap();

/** The data has changed: nothing remembered so far holds any longer. */
export const bump = () => ++version;

export const dataVersion = () => version;

export function remember(value = true) {
  on = value;
  kept = new WeakMap();
}

function held(owner, list, key, work) {
  let entry = kept.get(owner);
  if (!entry || entry.version !== version || entry.list !== list || entry.length !== list.length) {
    entry = { version, list, length: list.length, values: new Map() };
    kept.set(owner, entry);
  }
  if (!entry.values.has(key)) entry.values.set(key, work());
  return entry.values.get(key);
}

/** `work()`, or what it gave the last time for `key` with the same data. */
export const memo = (state, key, work) => (on ? held(state, state.purchases, key, work) : work());

/** The same for something worked out from a list alone. */
export const memoList = (list, key, work) => (on ? held(list, list, key, work) : work());
