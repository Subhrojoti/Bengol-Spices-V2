import Order from "../models/Order.js";
import { addMonths, dateKeyOf, dayRange, isDateKey, monthKeyOf, monthRange } from "../utils/salesTarget.js";
import { warehouseError, warehouseFilter } from "./warehouseAccess.service.js";

const DAY = 86_400_000;
export const defaultChartRange = "last-30-days";

export const orderValueSums = {
  sales: { $sum: "$totalAmount" },
  collected: { $sum: "$paidAmount" },
};

export function dashboardActivityRange({ chartRange = defaultChartRange, from, to } = {}, now = new Date()) {
  const today = dateKeyOf(now);
  const todayStart = dayRange(today).start;
  const month = monthKeyOf(now);
  const inclusiveEnd = new Date(+now + 1);
  let start;
  let end = inclusiveEnd;
  let unit = "day";

  switch (chartRange) {
    case "last-7-days":
    case "last-30-days":
      start = new Date(+todayStart - (chartRange === "last-7-days" ? 6 : 29) * DAY);
      break;
    case "this-month":
      start = monthRange(month).start;
      break;
    case "last-3-months":
    case "last-6-months":
    case "this-year":
      start = monthRange(chartRange === "this-year" ? `${month.slice(0, 4)}-01`
        : addMonths(month, chartRange === "last-3-months" ? -2 : -5)).start;
      unit = "month";
      break;
    case "custom": {
      if (!isDateKey(from) || !isDateKey(to) || from > to || to > today) {
        throw warehouseError(400, "Enter a valid date range ending today or earlier (India time).");
      }
      start = dayRange(from).start;
      const lastDay = dayRange(to);
      const days = (+lastDay.end - +start) / DAY;
      if (days > 366) throw warehouseError(400, "Choose a date range of 366 days or less.");
      end = new Date(Math.min(+lastDay.end, +inclusiveEnd));
      unit = days <= 31 ? "day" : days <= 92 ? "week" : "month";
      break;
    }
    default:
      throw warehouseError(400, "Choose a supported dashboard date range.");
  }

  if (chartRange !== "custom" && (from !== undefined || to !== undefined)) {
    throw warehouseError(400, "Select Custom date range to use specific dates.");
  }
  return { chartRange, start, end, unit, today };
}

export async function getDashboardActivity({ chartRange = defaultChartRange, from, to } = {}, warehouseId = null, now = new Date(), agentId = null) {
  const range = dashboardActivityRange({ chartRange, from, to }, now);
  const { start, end, unit, today } = range;
  const records = await Order.aggregate([
    { $match: { ...warehouseFilter(warehouseId), ...(agentId && { agentId }), status: { $ne: "CANCELLED" }, createdAt: { $gte: start, $lt: end } } },
    { $group: { _id: { $dateTrunc: { date: "$createdAt", unit, timezone: "Asia/Kolkata",
      ...(unit === "week" && { startOfWeek: "monday" }) } }, ...orderValueSums, orders: { $sum: 1 } } },
  ]);
  const grouped = new Map(records.map(row => [+row._id, row]));
  const buckets = [];
  const weekday = new Date(`${dateKeyOf(start)}T00:00:00Z`).getUTCDay();
  let cursor = unit === "month" ? monthRange(monthKeyOf(start)).start
    : unit === "week" ? new Date(+start - ((weekday + 6) % 7) * DAY) : start;

  while (cursor < end) {
    const next = unit === "month" ? monthRange(monthKeyOf(cursor)).end
      : new Date(+cursor + (unit === "week" ? 7 : 1) * DAY);
    const through = dateKeyOf(new Date(Math.min(+next, +end) - 1));
    const row = grouped.get(+cursor);
    buckets.push({
      from: dateKeyOf(new Date(Math.max(+cursor, +start))),
      through,
      partial: cursor < start || next > end,
      current: through === today,
      orderValue: row?.sales ?? 0,
      recordedPayments: row?.collected ?? 0,
      orders: row?.orders ?? 0,
    });
    cursor = next;
  }

  return { range: chartRange, unit, from: dateKeyOf(start), through: dateKeyOf(new Date(+end - 1)), today, buckets };
}
