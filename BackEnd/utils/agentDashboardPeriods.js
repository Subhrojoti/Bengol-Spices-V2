import { addMonths, dateKeyOf, dayRange, monthKeyOf, monthRange } from "./salesTarget.js";

const DAY = 86_400_000;
export const agentDashboardPeriods = ["day", "week", "month"];

export function agentDashboardWindow(unit, now = new Date()) {
  const today = dateKeyOf(now);
  const { start: todayStart } = dayRange(today);
  let buckets;
  if (unit === "month") {
    const month = monthKeyOf(now);
    buckets = Array.from({ length: 6 }, (_, index) => monthRange(addMonths(month, index - 5)));
  } else {
    const weekStartsOn = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
    const days = unit === "week" ? 7 : 1;
    const count = unit === "week" ? 8 : 7;
    const latest = +todayStart - (unit === "week" ? weekStartsOn * DAY : 0);
    buckets = Array.from({ length: count }, (_, index) => {
      const start = latest - (count - index - 1) * days * DAY;
      return { start: new Date(start), end: new Date(start + days * DAY) };
    });
  }
  return { unit, buckets, from: buckets[0].start, to: now };
}
