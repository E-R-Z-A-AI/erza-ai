export const DAY_MS = 86_400_000;
export const MINUTE_MS = 60_000;

// The UTC calendar day, some days before `now`, as YYYY-MM-DD.
export const isoDay = (daysAgo = 0, now = new Date()): string => new Date(now.getTime() - daysAgo * DAY_MS).toISOString().slice(0, 10);
