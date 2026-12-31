// Putting a whole new state in the place of the app's, for a restore and for sync.

import { holdBackups } from './backup-auto.js';
import { saveState } from './store.js';

/**
 * `build(current)` returns the new state, or null to leave things as they are; it is called when
 * no sync run is under way and must not wait for anything. Notifications stay in the phone's inbox
 * until the new state is stored (app.js). No automatic backup of the state that is going away is
 * started meanwhile. When the new state cannot be saved the old one stays, and the error is thrown.
 */
export async function replaceState(ctx, build, save = saveState) {
  const release = holdBackups();
  const was = ctx.replacing;
  ctx.replacing = true;
  try {
    // A sync that is under way works on the old state and saves it: it has to finish first. Nothing
    // may be awaited between this and the line that puts the new state in ctx.
    await ctx.sync();
    const before = ctx.state;
    const state = build(before);
    if (!state) return null;
    // In ctx before the write is waited for: whatever is saved from here on is the new state.
    ctx.state = state;
    release();
    try {
      await save(state);
    } catch (error) {
      ctx.state = before;
      // Written again, as a sync may have stored the new one meanwhile.
      ctx.save();
      throw error;
    }
    return state;
  } finally {
    release();
    ctx.replacing = was;
  }
}
