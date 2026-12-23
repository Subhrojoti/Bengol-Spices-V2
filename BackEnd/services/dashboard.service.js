import Order from "../models/Order.js";
import Return from "../models/Return.js";
import AgentTargetProgress from "../models/AgentTargetProgress.js";
import Store from "../models/store.js";
import Agent from "../models/Agent.js";
import Employee from "../models/Employee.js";
import Product from "../models/Product.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import AgentIncentiveLedger from "../models/AgentIncentiveLedger.js";
import { dateKeyOf, monthRange } from "../utils/salesTarget.js";
import { orderValueSums } from "./dashboardActivity.service.js";
import { mainOrderLink, warehouseFilter } from "./warehouseAccess.service.js";
import { RETURNED_STATUSES } from "./sales.service.js";
import { assignmentFilter } from "./storeAccess.service.js";

export const getAgentDashboard = async ({ agentId, from, to, window }) => {
  const start = new Date(from);
  const end = new Date(to);
  if (!window) end.setHours(23, 59, 59, 999);

  const orderMatch = {
    agentId,
    createdAt: { $gte: start, $lte: end },
  };

  const returnMatch = {
    agentId,
    createdAt: { $gte: start, $lte: end },
  };

  const storeMatch = {
    registeredBy: agentId,
  };

  // =========================
  // Parallel order, return, target and store reads.
  // =========================
  const [orderData, returnData, progressData, storeCount] = await Promise.all([
    Order.aggregate([
      { $match: orderMatch },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalOrdersPlaced: { $sum: 1 },
                totalOrdersDelivered: {
                  $sum: {
                    $cond: [{ $eq: ["$status", "DELIVERED"] }, 1, 0],
                  },
                },
                totalCancelled: {
                  $sum: {
                    $cond: [{ $eq: ["$status", "CANCELLED"] }, 1, 0],
                  },
                },
                // Cancelled orders are counted above but are not sales, and
                // their due will never be collected
                totalSalesAmount: {
                  $sum: {
                    $cond: [{ $ne: ["$status", "CANCELLED"] }, "$totalAmount", 0],
                  },
                },
                totalCollected: {
                  $sum: {
                    $cond: [{ $ne: ["$status", "CANCELLED"] }, "$paidAmount", 0],
                  },
                },
                totalDue: {
                  $sum: {
                    $cond: [{ $ne: ["$status", "CANCELLED"] }, "$dueAmount", 0],
                  },
                },
              },
            },
          ],
          monthly: [
            {
              $group: {
                _id: {
                  ...(window
                    ? { bucket: { $dateTrunc: { date: "$createdAt", unit: window.unit, timezone: "Asia/Kolkata",
                      ...(window.unit === "week" && { startOfWeek: "monday" }) } } }
                    : { month: { $month: "$createdAt" }, year: { $year: "$createdAt" } }),
                },
                ordersPlaced: { $sum: 1 },
                ordersDelivered: {
                  $sum: {
                    $cond: [{ $eq: ["$status", "DELIVERED"] }, 1, 0],
                  },
                },
                cancelled: {
                  $sum: {
                    $cond: [{ $eq: ["$status", "CANCELLED"] }, 1, 0],
                  },
                },
                sales: {
                  $sum: {
                    $cond: [{ $ne: ["$status", "CANCELLED"] }, "$totalAmount", 0],
                  },
                },
                collected: {
                  $sum: {
                    $cond: [{ $ne: ["$status", "CANCELLED"] }, "$paidAmount", 0],
                  },
                },
                due: {
                  $sum: {
                    $cond: [{ $ne: ["$status", "CANCELLED"] }, "$dueAmount", 0],
                  },
                },
              },
            },
            { $sort: window ? { "_id.bucket": 1 } : { "_id.year": 1, "_id.month": 1 } },
          ],
        },
      },
    ]),

    Return.aggregate([
      { $match: returnMatch },
      {
        $group: {
          _id: null,
          totalReturns: { $sum: 1 },
        },
      },
    ]),

    AgentTargetProgress.aggregate([
      {
        $match: { agentId },
      },
      {
        $group: {
          _id: null,
          targetAchievedCount: {
            $sum: {
              $cond: [{ $eq: ["$isCompleted", true] }, 1, 0],
            },
          },
        },
      },
    ]),

    Store.countDocuments(storeMatch),
  ]);

  const incentiveSummary = await AgentIncentiveLedger.aggregate([
    {
      $match: { agentId },
    },
    {
      $group: {
        _id: "$agentId",
        totalEarned: {
          $sum: {
            $cond: [{ $eq: ["$type", "EARNING"] }, "$amount", 0],
          },
        },
        totalPaid: {
          $sum: {
            $cond: [{ $eq: ["$type", "PAYOUT"] }, "$amount", 0],
          },
        },
      },
    },
  ]);

  const earned = incentiveSummary[0]?.totalEarned || 0;
  const paid = incentiveSummary[0]?.totalPaid || 0;

  // =========================
  // 🧠 FORMAT
  // =========================
  const summary = orderData[0]?.summary[0] || {};
  const returns = returnData[0]?.totalReturns || 0;
  const progress = progressData[0] || {};

  const monthNames = [
    "",
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  const chartRows = orderData[0]?.monthly || [];
  const monthly = window ? [] : chartRows.map((m) => ({
    month: monthNames[m._id.month],
    year: m._id.year,
    ordersDelivered: m.ordersDelivered,
    cancelled: m.cancelled,
    sales: m.sales,
    collected: m.collected,
    due: m.due,
  }));

  const fillMissingMonths = (monthly, from, to) => {
    const result = [];
    const start = new Date(from);
    const end = new Date(to);

    const monthMap = {};
    monthly.forEach((m) => {
      monthMap[`${m.month}-${m.year}`] = m;
    });

    /* Stepped from the 1st of the month, in UTC like the $month/$year
       grouping above. Stepping from the start date's own day skipped months
       (31 Jan + 1 month is 3 Mar), and the server locale's month name did
       not always match the "Jan"…"Dec" keys. */
    const current = new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1),
    );

    while (current <= end) {
      const month = monthNames[current.getUTCMonth() + 1];
      const year = current.getUTCFullYear();

      const key = `${month}-${year}`;

      result.push(
        monthMap[key] || {
          month,
          year,
          ordersDelivered: 0,
          cancelled: 0,
          sales: 0,
          collected: 0,
          due: 0,
        },
      );

      current.setUTCMonth(current.getUTCMonth() + 1);
    }

    return result;
  };

  const finalMonthly = window ? [] : fillMissingMonths(monthly, from, to);
  const rows = new Map(window ? chartRows.map(row => [+row._id.bucket, row]) : []);
  const performance = window && {
    unit: window.unit, from: dateKeyOf(start), through: dateKeyOf(end),
    buckets: window.buckets.map(bucket => {
      const row = rows.get(+bucket.start);
      return {
        from: dateKeyOf(bucket.start), through: dateKeyOf(new Date(Math.min(+bucket.end - 1, +end))),
        partial: bucket.end > end,
        ordersPlaced: row?.ordersPlaced ?? 0, ordersDelivered: row?.ordersDelivered ?? 0,
        sales: row?.sales ?? 0, collected: row?.collected ?? 0, due: row?.due ?? 0,
      };
    }),
  };

  const calculateGrowth = (monthly) => {
    if (monthly.length < 2) return 0;

    const last = monthly[monthly.length - 1].sales;
    const prev = monthly[monthly.length - 2].sales;

    if (prev === 0) return 100;

    return (((last - prev) / prev) * 100).toFixed(2);
  };

  // console.log("DASHBOARD AGENT ID:", agentId);
  // const rawLedger = await AgentIncentiveLedger.find({ agentId });
  // console.log("RAW LEDGER DATA:", rawLedger);
  // console.log("INCENTIVE AGG:", incentiveSummary);

  // =========================
  // 🎯 FINAL
  // =========================
  return {
    summary: {
      ...(window && { totalOrdersPlaced: summary.totalOrdersPlaced || 0 }),
      totalOrdersDelivered: summary.totalOrdersDelivered || 0,
      totalCancelled: summary.totalCancelled || 0,
      totalReturns: returns,
      totalSalesAmount: summary.totalSalesAmount || 0,
      totalCollected: summary.totalCollected || 0,
      totalDue: summary.totalDue || 0,

      // ✅ FIXED (SHOW EARNED INSTEAD OF NET)
      totalIncentive: earned,

      totalEarned: earned,
      totalPaid: paid,

      targetAchievedCount: progress.targetAchievedCount || 0,
      totalStoresCreated: storeCount || 0,
    },

    monthly: finalMonthly,
    ...(performance && { performance }),
    growth: {
      salesGrowth: calculateGrowth(finalMonthly),
    },
  };
};
// Admin Dashboard Service
export const getAdminDashboard = async ({ year, now = new Date() }) => {
  const startOfYear = monthRange(`${year}-01`).start;
  const endOfYear = new Date(Math.min(+now, +monthRange(`${year}-12`).end - 1));
  const orderScope = warehouseFilter(null);
  const yearDates = { createdAt: { $gte: startOfYear, $lte: endOfYear } };
  const calendarMonth = { $month: { date: "$createdAt", timezone: "Asia/Kolkata" } };
  const mainReturns = mainOrderLink();
  // Teams can own stores even when named warehouse management is disabled.
  const storeCount = Agent.distinct("agentId", orderScope).then(ids =>
    Store.countDocuments(assignmentFilter({ $in: ids })));

  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  // =========================
  // 🚀 PARALLEL QUERIES (FIXED ORDER)
  // =========================
  const [
    totalOrders,
    totalAgents,
    totalEmployees,
    totalStores,
    totalProducts,
    totalDeliveryPartners,

    deliveredOrders,
    cancelledOrders,
    pendingPayments,
    totalReturns,

    revenueData,
    returnsData,
    monthlyOrders,

    topAgents,
    topProducts,
    stateSales,

    profitData,
    returnAmountData,
    inProgressOrders,
  ] = await Promise.all([
    // ================= COUNTS =================
    Order.countDocuments(orderScope),
    Agent.countDocuments(orderScope),
    Employee.countDocuments(),
    storeCount,
    Product.countDocuments(),
    DeliveryPartner.countDocuments(orderScope),

    // ================= ORDER STATS =================
    Order.countDocuments({ ...orderScope, status: "DELIVERED" }),
    Order.countDocuments({ ...orderScope, status: "CANCELLED" }),
    // A cancelled order keeps its due, but nobody will collect it
    Order.countDocuments({ ...orderScope, dueAmount: { $gt: 0 }, status: { $ne: "CANCELLED" } }),
    // One delivered order can have multiple item returns. Pending requests
    // and goods still in transit are not completed returns.
    Return.aggregate([
      { $match: { status: { $in: RETURNED_STATUSES } } },
      { $group: { _id: "$orderId" } },
      { $lookup: { from: Order.collection.name, localField: "_id", foreignField: "orderId",
        pipeline: [{ $match: { ...orderScope, status: "DELIVERED" } }, { $project: { _id: 1 } }], as: "delivered" } },
      { $match: { "delivered.0": { $exists: true } } },
      { $count: "total" },
    ]),

    // ================= REVENUE =================
    // Cancelled orders excluded here and below: their totals and dues were
    // being counted as sales, money collected and money still owed
    Order.aggregate([
      {
        $match: {
          ...orderScope, ...yearDates,
          status: { $ne: "CANCELLED" },
        },
      },
      {
        $group: {
          _id: calendarMonth,
          ...orderValueSums,
          due: { $sum: "$dueAmount" },
          profit: { $sum: "$paidAmount" }, // ✅ consistent logic
        },
      },
      { $sort: { _id: 1 } },
    ]),

    // ================= RETURNS =================
    Return.aggregate([
      { $match: { ...yearDates, status: { $ne: "CANCELLED" } } }, ...mainReturns,
      {
        $group: {
          _id: calendarMonth,
          returns: { $sum: 1 },
        },
      },
    ]),

    // ================= ORDERS =================
    Order.aggregate([
      {
        $match: {
          ...orderScope, ...yearDates,
        },
      },
      {
        $group: {
          _id: calendarMonth,
          delivered: {
            $sum: {
              $cond: [{ $eq: ["$status", "DELIVERED"] }, 1, 0],
            },
          },
          cancelled: {
            $sum: {
              $cond: [{ $eq: ["$status", "CANCELLED"] }, 1, 0],
            },
          },
        },
      },
    ]),

    // ================= TOP AGENTS =================
    Order.aggregate([
      {
        $match: {
          status: "DELIVERED",
          ...orderScope, ...yearDates,
        },
      },
      {
        $group: {
          _id: "$agentId",
          sales: { $sum: "$totalAmount" },
        },
      },
      { $sort: { sales: -1, _id: 1 } },
      { $limit: 5 },
    ]),

    // ================= TOP PRODUCTS =================
    Order.aggregate([
      {
        $match: {
          ...orderScope, ...yearDates,
          status: { $ne: "CANCELLED" },
        },
      },
      { $unwind: "$products" },
      {
        $group: {
          _id: "$products.name",
          revenue: { $sum: "$products.totalPrice" },
        },
      },
      { $sort: { revenue: -1, _id: 1 } },
      { $limit: 5 },
    ]),

    // ================= STATE SALES =================
    Order.aggregate([
      {
        $match: {
          ...orderScope, ...yearDates,
          status: { $ne: "CANCELLED" },
        },
      },
      {
        $group: {
          _id: "$deliveryAddress.state",
          sales: { $sum: "$totalAmount" },
        },
      },
      { $sort: { sales: -1, _id: 1 } },
    ]),

    // ================= PROFIT =================
    Order.aggregate([
      {
        $match: {
          status: "DELIVERED",
          ...orderScope, ...yearDates,
        },
      },
      {
        $group: {
          _id: null,
          totalSales: { $sum: "$totalAmount" },
          totalCollected: { $sum: "$paidAmount" },
        },
      },
    ]),

    // ================= REFUNDS =================
    Return.aggregate([
      { $match: { ...yearDates, status: { $in: RETURNED_STATUSES } } }, ...mainReturns,
      {
        $group: {
          _id: null,
          totalRefund: { $sum: "$refund.amount" },
        },
      },
    ]),

    /* Orders still on their way. With delivered and cancelled this
       accounts for every order, so the dashboard can show a breakdown that
       adds up to the total. */
    Order.countDocuments({
      ...orderScope,
      status: {
        $in: ["PLACED", "CONFIRMED", "ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY"],
      },
    }),
  ]);

  // =========================
  // 🧠 CLEAN FORMATTERS
  // =========================

  const mapByMonth = (data = []) => {
    const map = {};
    data.forEach((d) => {
      if (d && d._id) map[d._id] = d;
    });
    return map;
  };

  const revenueMap = mapByMonth(revenueData);
  const returnsMap = mapByMonth(returnsData);
  const ordersMap = mapByMonth(monthlyOrders);

  // ✅ Revenue
  const revenueMonthly = months.map((month, i) => {
    const val = revenueMap[i + 1] || {};
    return {
      month,
      sales: val.sales || 0,
      collected: val.collected || 0,
      due: val.due || 0,
      profit: val.profit || 0,
    };
  });

  // ✅ Returns
  const returnsMonthly = months.map((month, i) => {
    const val = returnsMap[i + 1] || {};
    return {
      month,
      returns: val.returns || 0,
    };
  });

  // ✅ Orders
  const ordersMonthly = months.map((month, i) => {
    const val = ordersMap[i + 1] || {};
    return {
      month,
      delivered: val.delivered || 0,
      cancelled: val.cancelled || 0,
    };
  });

  // =========================
  // 💰 FINAL FINANCIALS
  // =========================

  const totalSales = profitData?.[0]?.totalSales || 0;
  /* Everything still owed on this year's orders that were not cancelled.
     This counted delivered orders only, but agents collect dues before
     delivery too, so undelivered orders' dues were left out. */
  const totalDue =
    Math.round(revenueMonthly.reduce((sum, m) => sum + m.due, 0) * 100) / 100;
  const totalCollected = profitData?.[0]?.totalCollected || 0;
  const totalRefund = returnAmountData?.[0]?.totalRefund || 0;
  /* Share of delivered orders that came back. Only a delivered order can be
     returned, so orders still on their way or cancelled do not belong in
     the base; dividing by all orders understated the rate. */
  const returnCount = totalReturns[0]?.total || 0;
  const returnRate =
    deliveredOrders > 0
      ? Number(((returnCount / deliveredOrders) * 100).toFixed(2))
      : 0;

  const profit = totalCollected - totalRefund;

  return {
    counts: {
      orders: totalOrders,
      agents: totalAgents,
      employees: totalEmployees,
      stores: totalStores,
      products: totalProducts,
      deliveryPartners: totalDeliveryPartners,
    },

    orderStats: {
      inProgress: inProgressOrders,
      delivered: deliveredOrders,
      cancelled: cancelledOrders,
      pendingPayments,
      totalReturns: returnCount,
      returnRate,
    },

    charts: {
      revenue: revenueMonthly,
      returns: returnsMonthly,
      orders: ordersMonthly,
    },

    insights: {
      topAgents,
      topProducts,
      stateSales,
    },

    financials: {
      totalSales,
      totalRefund,
      totalDue,
      profit,
    },
  };
};
