// Hit points. Pure ES module: no DOM; Node-testable (tools/test_engine.mjs). Shared by the sheet, the roster, the DM's
// party view and the printouts.
// Current hit points may go below 0 ("−7 / 30"): the maximum (the total) stays as it is, damage keeps counting past 0
// and healing adds to the negative number (−7 + 10 = 3). Everything at 0 or below is down (death saves); HP bars clamp
// their width at 0 %, never the number.
import { toNum } from './engine-util.js';

/** A doc's current hit points: null / '' = full (the maximum). */
export function hpCurrent(char, max) {
  const v = char?.hp?.current;
  return v == null || v === '' ? toNum(max) : toNum(v, toNum(max));
}

/** Down (death saves running): 0 hit points or fewer, when the sheet has a maximum at all. */
export const hpDown = (cur, max) => toNum(max) > 0 && toNum(cur) <= 0;

/** A hit point number with a real minus sign: "−7", "12". */
export const hpText = (n) => { const v = toNum(n); return v < 0 ? `−${-v}` : String(v); };

/** The big number: current + temporary; below 0 the current alone (temporary hit points don't cancel negative ones). */
export const hpShown = (cur, temp = 0) => { const c = toNum(cur); return c < 0 ? c : c + Math.max(0, toNum(temp)); };

/** Damage: temporary hit points go first, the rest comes off current hit points, which may go below 0. -> {current, temp} */
export function damageHp(hp, amount, max) {
  const n = Math.max(0, toNum(amount));
  const cur = hp?.current == null || hp.current === '' ? toNum(max) : toNum(hp.current, toNum(max));
  const temp = Math.max(0, toNum(hp?.temp));
  const fromTemp = Math.min(temp, n);
  return { current: cur - (n - fromTemp), temp: temp - fromTemp };
}

/** Healing: adds to current hit points (a negative number too), up to the maximum. -> {current, temp} */
export function healHp(hp, amount, max) {
  const n = Math.max(0, toNum(amount));
  const cur = hp?.current == null || hp.current === '' ? toNum(max) : toNum(hp.current, toNum(max));
  return { current: Math.min(toNum(max), cur + n), temp: Math.max(0, toNum(hp?.temp)) };
}
