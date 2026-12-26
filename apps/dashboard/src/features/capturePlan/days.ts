/** The days of a capture plan. Day 1 starts at the season's start, 02:00 UTC. */

export const PLAN_DAYS = 63;

const DAY_MS = 86_400_000;
const LAUNCH_HOUR_UTC = 14; // 12:00 server time
/** How long the launch stays open: 12:00 to 13:00 server time. */
export const LAUNCH_WINDOW_MS = 3_600_000;

/** When the launch of a day opens; null while the season has no start. */
export function launchAt(startsAt: string | null, day: number): Date | null {
  if (startsAt === null) return null;
  const start = new Date(startsAt);
  return new Date(
    Date.UTC(
      start.getUTCFullYear(),
      start.getUTCMonth(),
      start.getUTCDate() + day - 1,
      LAUNCH_HOUR_UTC,
    ),
  );
}

export function weekOf(day: number): number {
  return Math.ceil(day / 7);
}

/** 0 is Sunday. With no start, Day 1 is taken as a Monday. */
export function weekdayOf(startsAt: string | null, day: number): number {
  return launchAt(startsAt, day)?.getUTCDay() ?? day % 7;
}

/** The plan day `now` falls on, kept within the plan; 1 if the start is unknown. */
export function dayOn(startsAt: string | null, now: Date): number {
  if (startsAt === null) return 1;
  const day = Math.floor((now.getTime() - Date.parse(startsAt)) / DAY_MS) + 1;
  return Math.min(Math.max(day, 1), PLAN_DAYS);
}
