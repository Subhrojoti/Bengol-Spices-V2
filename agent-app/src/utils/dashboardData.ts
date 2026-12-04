import type { AgentDashboardData } from "@/types/api";

const dateFormatters = {
  day: new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short", day: "numeric" }),
  month: new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short", year: "numeric" }),
  full: new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }),
};

export const dashboardDate = (date: string, format: keyof typeof dateFormatters = "day") =>
  dateFormatters[format].format(new Date(`${date}T00:00:00Z`));

/** Reject incomplete summaries before they reach chart/native layout code.
 * Never turn an invalid financial response into a successful zero-sales view. */
export function dashboardData(value: unknown): AgentDashboardData {
  const data = value as AgentDashboardData | null;
  const fields = ["totalStoresCreated", "totalCollected", "totalIncentive", "targetAchievedCount",
    "totalSalesAmount", "totalDue", "totalOrdersDelivered", "totalCancelled", "totalReturns"] as const;
  if (!data?.summary || !fields.every(key => Number.isFinite(data.summary[key])) ||
      !Array.isArray(data.monthly) || !data.monthly.every(row => row && typeof row.month === "string" && Number.isFinite(row.sales))) {
    throw new Error("The overview response is incomplete. Please refresh or try again shortly.");
  }
  if (data.performance) {
    const { unit, from, through, buckets } = data.performance;
    const dateKey = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
    const metrics = ["sales", "collected", "due", "ordersPlaced", "ordersDelivered"] as const;
    if (!["day", "week", "month"].includes(unit) || !dateKey(from) || !dateKey(through) || from > through
        || !Number.isFinite(data.summary.totalOrdersPlaced) || !Array.isArray(buckets) || !buckets.length
        || !buckets.every(bucket => bucket && dateKey(bucket.from) && dateKey(bucket.through)
          && bucket.from <= bucket.through && typeof bucket.partial === "boolean"
          && metrics.every(metric => Number.isFinite(bucket[metric])))) {
      throw new Error("The dashboard period is incomplete. Please refresh or try again shortly.");
    }
  }
  return data;
}
