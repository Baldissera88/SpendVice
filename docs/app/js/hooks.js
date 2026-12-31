// Where features plug into the app. A feature module pushes its functions when it is imported.
// Each function gets `ctx` and may be async. An error is logged and does not stop the others.

/** Once after start-up, when the state is loaded and the first screen is drawn. Not awaited by the app. */
export const onBoot = [];

/**
 * Inside every sync run, after the listener's inbox has been taken in. Return true when
 * ctx.state was changed: it is then saved and the screen redrawn.
 * Never call or await ctx.sync() or ctx.changed() here: the sync queue would wait for itself.
 */
export const onSync = [];

/**
 * At the end of every sync run: after start-up, every ctx.changed() and every return to the app.
 * Must be cheap when nothing changed. The same ban on ctx.sync() and ctx.changed() as in onSync.
 */
export const onChanged = [];

export async function runHooks(list, ctx) {
  let changed = false;
  for (const hook of list) {
    try {
      if (await hook(ctx) === true) changed = true;
    } catch (error) {
      console.error(error);
    }
  }
  return changed;
}
