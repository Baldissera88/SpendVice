// Export and import of all data as one JSON file.

import { migrate, STATE_VERSION } from './store.js';
import { shareFile } from './export.js';
import { isoDate } from './dates.js';
import { t } from './i18n/index.js';

export const buildBackup = (state) => ({ app: 'spendvice', v: state.v, exportedAt: new Date().toISOString(), state });

export const exportBackup = (state) =>
  shareFile(`spendvice-backup-${isoDate()}.json`, JSON.stringify(buildBackup(state)), 'application/json');

/**
 * A backup carries data, not the right to use Pro, and not this phone's consent: those
 * stay as they are on the phone that imports it.
 */
export function keepPhoneSettings(state, current) {
  const { pro, proSource, consent = null } = current.settings;
  Object.assign(state.settings, { watchedSetupDone: true, pro, proSource, consent });
  return state;
}

/** Validates a backup file. Throws an Error with a message in the app's language. */
export function readBackup(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error(t('backup.invalid'));
  }
  if (file?.app !== 'spendvice' || !file.state || !Number.isInteger(file.v)) throw new Error(t('backup.foreign'));
  if (file.v > STATE_VERSION) throw new Error(t('backup.newer'));
  return { state: migrate(file.state), exportedAt: file.exportedAt };
}
