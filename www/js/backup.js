// Export and import of all data as one JSON file.

import { migrate, STATE_VERSION } from './store.js';
import { shareFile } from './export.js';
import { isoDate } from './dates.js';

export const buildBackup = (state) => ({ app: 'spendvice', v: state.v, exportedAt: new Date().toISOString(), state });

export const exportBackup = (state) =>
  shareFile(`spendvice-backup-${isoDate()}.json`, JSON.stringify(buildBackup(state)), 'application/json');

/** Validates a backup file. Throws an Error with a Danish message. */
export function readBackup(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('Filen er ikke en gyldig backup.');
  }
  if (file?.app !== 'spendvice' || !file.state || !Number.isInteger(file.v)) throw new Error('Filen er ikke en SpendVice-backup.');
  if (file.v > STATE_VERSION) throw new Error('Backuppen er lavet med en nyere version af SpendVice. Opdatér appen først.');
  return { state: migrate(file.state), exportedAt: file.exportedAt };
}
