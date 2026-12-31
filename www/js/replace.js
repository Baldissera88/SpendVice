// Putting a whole new state in the place of the app's, for a restore and for sync.

import { holdBackups } from './backup-auto.js';
import { saveState } from './store.js';
import { mayWrite } from './tab.js';

/**
 * `build(current)` returns the new state, or null to leave things as they are; it is called when
 * no sync run is under way and must not wait for anything. Notifications stay in the phone's inbox
 * until the new state is stored (app.js). No automatic backup of the state that is going away is
 * started meanwhile. When the new state cannot be saved the old one stays, and the error is thrown.
 *
 * `prepare` is sync's own, run before the state is written. A replacement without it is somebody
 * else's (a restore), and sync is told first (ctx.beforeReplace), so that it does not take the
 * difference for changes before the person has said what it is.
 */
export async function replaceState(ctx, build, save = saveState, prepare = null) {
  const undo = prepare ? null : await ctx.beforeReplace?.();
  const release = holdBackups();
  const was = ctx.replacing;
  ctx.replacing = true;
  let done = false;
  try {
    // A sync that is under way works on the old state and saves it: it has to finish first. Nothing
    // may be awaited between this and the line that puts the new state in ctx.
    await ctx.sync();
    const before = ctx.state;
    const state = build(before);
    if (!state) return null;
    // In ctx before the write is waited for: whatever is saved from here on is the new state.
    ctx.state = state;
    undo?.restored?.(state);
    release();
    try {
      await prepare?.();
      // A tab that was taken over from writes nothing: it must not count as written (tab.js).
      if (!mayWrite()) throw new Error('this tab may not write');
      await save(state);
      if (!mayWrite()) throw new Error('this tab may not write');
    } catch (error) {
      ctx.state = before;
      // Written again, as a sync may have stored the new one meanwhile.
      ctx.save();
      throw error;
    }
    done = true;
    await undo?.stored?.();
    return state;
  } finally {
    release();
    ctx.replacing = was;
    if (!done) await undo?.();
  }
}
