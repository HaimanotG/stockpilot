/**
 * Date and arithmetic helpers shared by the engine modules.
 *
 * Everything is UTC and date-key based, so results never depend on the host
 * timezone or the current clock.
 */

export const DAY_MS = 86_400_000;

export function parseDateKey(key: string): Date {
  return new Date(`${key.slice(0, 10)}T00:00:00.000Z`);
}

export function toDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(key: string, days: number): string {
  const date = parseDateKey(key);
  date.setUTCDate(date.getUTCDate() + days);
  return toDateKey(date);
}

export function diffDays(from: string, to: string): number {
  return Math.round((parseDateKey(to).getTime() - parseDateKey(from).getTime()) / DAY_MS);
}

export function weekdayOf(key: string): number {
  return parseDateKey(key).getUTCDay();
}

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
export const mean = (values: number[]) =>
  values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
export const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** Population standard deviation. Returns 0 for fewer than two values. */
export function stddev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - m) ** 2)));
}

export function roundUpToPack(quantity: number, packSize: number): number {
  const pack = packSize > 0 ? packSize : 1;
  return Math.ceil(quantity / pack) * pack;
}
