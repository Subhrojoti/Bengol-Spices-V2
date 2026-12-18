import { dayRange, isDateKey } from "./salesTarget.js";

export const orderDateOf = (order, basis = "PLACED") => basis === "PLACED" ? order.createdAt
  : basis === "ASSIGNED" ? order.delivery?.assignedAt || null
  : basis === "DELIVERED" ? order.delivery?.deliveredAt || order.statusHistory?.find(step => step.status === "DELIVERED")?.changedAt || null
    : order.statusHistory?.find(step => step.status === "CONFIRMED")?.changedAt || null;

export const orderDateFilter = ({ dateBasis = "PLACED", from, to }) => {
  const fail = () => { throw Object.assign(new Error("Choose a valid date basis and date range"), { status: 400 }); };
  if (!["PLACED", "CONFIRMED", "DELIVERED"].includes(dateBasis)) fail();
  if ((from && !isDateKey(from)) || (to && !isDateKey(to)) || (from && to && from > to)) fail();
  if (!from && !to) return {};
  const range = { ...(from && { $gte: dayRange(from).start }), ...(to && { $lt: dayRange(to).end }) };
  if (dateBasis === "PLACED") return { createdAt: range };
  if (dateBasis === "CONFIRMED") {
    // Releasing an assignment returns the order to CONFIRMED. Match only
    // the first confirmation, just like orderDateOf, including older trails.
    return {
      statusHistory: { $elemMatch: { status: "CONFIRMED", changedAt: range } },
      $expr: { $let: {
        vars: { first: { $arrayElemAt: [{ $filter: {
          input: { $ifNull: ["$statusHistory", []] }, as: "step", cond: { $eq: ["$$step.status", "CONFIRMED"] },
        } }, 0] } },
        in: { $and: Object.entries(range).map(([operator, date]) => ({ [operator]: ["$$first.changedAt", date] })) },
      } },
    };
  }
  return { $or: [
    { "delivery.deliveredAt": range },
    { "delivery.deliveredAt": null, statusHistory: { $elemMatch: { status: "DELIVERED", changedAt: range } } },
  ] };
};
