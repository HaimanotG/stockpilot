/** Calendar-day key in the business timezone, formatted YYYY-MM-DD. */
export function todayKey(): string {
  const timeZone = process.env.APP_TIMEZONE || 'Africa/Addis_Ababa';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function startOfDayUtc(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`);
}
