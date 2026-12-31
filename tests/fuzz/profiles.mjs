// The kinds of random runs.

export function profile(name, seed) {
  const devices = 2 + (seed % 3);
  const base = { seed, devices, steps: 30 + (seed % 4) * 10, late: seed % 5 === 0 };
  switch (name) {
    // Purchases, edits, deletions and syncing; no faults.
    case 'calm':
      return { ...base, weights: { fault: 0, kill: 0, pause: 0, resume: base.late ? 2 : 0, duo: 0, months: 0 } };
    // Only what every day brings, with trouble on the way.
    case 'rough':
      return { ...base, weights: { months: 0, fault: 6, kill: 6, duo: 10 } };
    case 'all':
      return base;
    case 'cross':
      return { ...base, old: seed % 2 ? [0] : [1], weights: { months: 0 } };
    case 'crosslong':
      return { ...base, devices: 3, old: [seed % 3], weights: {} };
    // Restores, deleted copies, wrong clocks: only that all end alike and whole.
    case 'chaos':
      return { ...base, strict: false, weights: { backup: 3, restore: 4, wipeCopies: 1, wrongpass: 1, pause: 3, resume: 5 } };
    case 'skew':
      return { ...base, strict: false, weights: { skew: 5, months: 0 } };
    case 'chaoscross':
      return { ...base, devices: 3, old: [seed % 3], strict: false, weights: { backup: 3, restore: 4, wipeCopies: 1, pause: 3, resume: 5, skew: 2 } };
    default:
      throw new Error(name);
  }
}
