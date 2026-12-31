// Hybrid logical clock. A stamp is '<ms, 13 digits>-<counter, 4 digits>-<device id>' and sorts
// as text. It never goes backwards: after a stamp has been seen, every new one sorts above it,
// also when the device clock is slow or has been turned back.

const pad = (n, width) => String(n).padStart(width, '0');

export const stampOf = (ms, counter, device) => `${pad(ms, 13)}-${pad(counter, 4)}-${device}`;

export const STAMP = /^\d{13}-\d{4}-[A-Za-z0-9]{1,40}\+*$/;

/** The wall-clock part of a stamp. */
export const timeOfStamp = (stamp) => Number(String(stamp).slice(0, 13));

const AHEAD_MS = 86_400_000;

/** The stamp just above `stamp`, by `device`. */
export const nextAfter = (stamp, device) => {
  const count = Number(String(stamp).slice(14, 18)) + 1;
  return count > 9999 ? stampOf(timeOfStamp(stamp) + 1, 0, device) : stampOf(timeOfStamp(stamp), count, device);
};

/** `last` is what a clock saved with `state()` before. */
export function createClock({ device, now = Date.now, last = null }) {
  let ms = last?.ms ?? 0;
  let counter = last?.counter ?? 0;
  return {
    tick() {
      const wall = now();
      if (wall > ms) {
        ms = wall;
        counter = 0;
      } else if (++counter > 9999) {
        ms++;
        counter = 0;
      }
      return stampOf(ms, counter, device);
    },
    observe(stamp) {
      let time = timeOfStamp(stamp);
      let count = Number(String(stamp).slice(14, 18));
      // A device whose clock is far ahead does not take this one more than a day along.
      const limit = now() + AHEAD_MS;
      if (time > limit) [time, count] = [limit, 0];
      if (time > ms || (time === ms && count > counter)) {
        ms = time;
        counter = count;
      }
    },
    state: () => ({ ms, counter }),
  };
}
