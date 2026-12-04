const DONE_DAY_KEY = 'duet-done-day';
const WIB_OFFSET_MS = 7 * 3600 * 1000;

/** Today's date in WIB (YYYY-MM-DD). */
export const wibToday = (now: number = Date.now()) => new Date(now + WIB_OFFSET_MS).toISOString().slice(0, 10);

/** Remembers that the developer pressed "Done for today": no heartbeat goes out for the rest of the WIB day. */
export function markDoneToday(storage: Pick<Storage, 'setItem'> = window.localStorage, now: number = Date.now()): void {
  try { storage.setItem(DONE_DAY_KEY, wibToday(now)); } catch { /* storage unavailable */ }
}

export function doneToday(storage: Pick<Storage, 'getItem'> = window.localStorage, now: number = Date.now()): boolean {
  try { return storage.getItem(DONE_DAY_KEY) === wibToday(now); } catch { return false; }
}
