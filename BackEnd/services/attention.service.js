/* =====================================================================
   WHAT IS WAITING ON THE OFFICE

   The dashboard reports how the business is doing. This answers the
   other question someone opening the panel has: "what do I need to deal
   with?" Each figure is something that stays stuck until a person acts:
   an order nobody has confirmed, a payment past its due date, an
   application nobody has looked at.

   Before this the only way to find them was to open every screen and
   read down every list.

   It only reads. Each section is worked out only for a caller allowed to
   open the screen where it is handled, so an employee is never shown a
   count (or an amount of money) from an area they have no access to.
   ===================================================================== */

import Order from "../models/Order.js";
import Return from "../models/Return.js";
import Agent from "../models/Agent.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import Product from "../models/Product.js";
import GatewayPayment from "../models/GatewayPayment.js";
import AgentIncentiveLedger from "../models/AgentIncentiveLedger.js";
import Payment from "../models/Payment.js";
import { paymentsNeedingAttention } from "./payment.service.js";
import { LATE_AFTER_DAYS } from "./cashVerification.service.js";
import { deliveryAlertCounts } from "./deliveryTrail.service.js";
import { mainOrderLink, warehouseFilter } from "./warehouseAccess.service.js";

// An order that has not moved for this long while out for delivery
const STALLED_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

// The same line the product list draws its "low stock" badge at
const LOW_STOCK = 10;

const roundRupees = (value) => Math.round(Number(value || 0) * 100) / 100;

const IN_TRANSIT = ["ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY"];
const main = warehouseFilter(null);

/* count + the oldest date, for records matching a filter */
const countAndOldest = async (Model, filter, linkedOrder = []) => {
  const [row] = await Model.aggregate([
    { $match: filter },
    ...linkedOrder,
    { $group: { _id: null, count: { $sum: 1 }, oldest: { $min: "$createdAt" } } },
  ]);

  return { count: row?.count || 0, oldest: row?.oldest || null };
};

const sections = {
  /* Placed by an agent, not yet confirmed by the office */
  ordersToConfirm: {
    permissions: ["canGetAllOrders", "canConfirmOrders"],
    load: () => countAndOldest(Order, { ...main, status: "PLACED" }),
  },

  /* Confirmed, with no delivery partner yet */
  ordersToAssign: {
    permissions: ["canGetAllOrders", "canAssignDelivery"],
    load: () => countAndOldest(Order, { ...main, status: "CONFIRMED" }),
  },

  /* With a delivery partner, and no movement for three days */
  ordersStalled: {
    permissions: ["canGetAllOrders", "canAssignDelivery"],
    load: async () => {
      const [row] = await Order.aggregate([
        { $match: { ...main, status: { $in: IN_TRANSIT } } },
        { $project: { lastMove: { $max: "$statusHistory.changedAt" } } },
        { $match: { lastMove: { $lt: new Date(Date.now() - STALLED_AFTER_MS) } } },
        { $group: { _id: null, count: { $sum: 1 }, oldest: { $min: "$lastMove" } } },
      ]);

      return { count: row?.count || 0, oldest: row?.oldest || null };
    },
  },

  /* A partner has reported that they could not deliver an order, and the
     office has not yet said what happens to it */
  deliveriesFailed: {
    permissions: ["canAssignDelivery"],
    load: deliveryAlertCounts.couldNotDeliver,
  },

  /* Deliveries confirmed away from the store (or with no position, or tried
     from far away), not yet looked at */
  deliveryLocationFlags: {
    permissions: ["canAssignDelivery"],
    load: deliveryAlertCounts.locationFlags,
  },

  /* Out for delivery for more than a day */
  outForDeliveryLong: {
    permissions: ["canAssignDelivery"],
    load: deliveryAlertCounts.outForDeliveryLong,
  },

  /* Money owed past its due date, on orders that were not cancelled */
  overdueDues: {
    permissions: ["canSeePaymentInfo"],
    load: async () => {
      const [row] = await Order.aggregate([
        {
          $match: {
            ...main,
            status: { $ne: "CANCELLED" },
            dueAmount: { $gt: 0 },
            dueDate: { $lt: new Date() },
          },
        },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            amount: { $sum: "$dueAmount" },
            oldest: { $min: "$dueDate" },
          },
        },
      ]);

      return {
        count: row?.count || 0,
        amount: roundRupees(row?.amount),
        oldest: row?.oldest || null,
      };
    },
  },

  /* Online payments taken from a customer but not recorded or refunded */
  paymentIssues: {
    permissions: ["canSeePaymentInfo"],
    load: async () => {
      const [row] = await GatewayPayment.aggregate([
        { $match: paymentsNeedingAttention() },
        ...mainOrderLink({ retainUnlinked: true }),
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            amount: { $sum: "$amount" },
            oldest: { $min: "$createdAt" },
          },
        },
      ]);

      return {
        count: row?.count || 0,
        amount: roundRupees(row?.amount),
        oldest: row?.oldest || null,
      };
    },
  },

  /* Cash agents have recorded that nobody has verified yet. Until it is,
     the agent gets no credit for it; `late` is how many have waited
     longer than they should. */
  cashToVerify: {
    permissions: ["canVerifyPayments"],
    load: async () => {
      const lateBefore = new Date(Date.now() - LATE_AFTER_DAYS * 24 * 60 * 60 * 1000);

      const [row] = await Payment.aggregate([
        { $match: { "verification.status": "PENDING" } },
        ...mainOrderLink(),
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            amount: { $sum: "$amount" },
            oldest: { $min: "$createdAt" },
            late: { $sum: { $cond: [{ $lt: ["$createdAt", lateBefore] }, 1, 0] } },
          },
        },
      ]);

      return {
        count: row?.count || 0,
        amount: roundRupees(row?.amount),
        oldest: row?.oldest || null,
        late: row?.late || 0,
        lateAfterDays: LATE_AFTER_DAYS,
      };
    },
  },

  /* A return an agent raised, with nobody sent to collect it */
  returnsToAssign: {
    permissions: ["canAssignReturn"],
    load: () => countAndOldest(Return, { status: "INITIATED" }, mainOrderLink()),
  },

  /* People who applied to be agents and have had no answer */
  agentApplications: {
    permissions: ["canManageAgents"],
    load: () => countAndOldest(Agent, { status: "PENDING" }),
  },

  /* Approved, but they never set a password, so they cannot sign in: the
     email with the link did not arrive, or the link ran out. "Resend link"
     on the agent's row sends a new one. */
  agentsWithoutPassword: {
    permissions: ["canManageAgents"],
    load: async () => ({
      count: await Agent.countDocuments({
        status: "APPROVED",
        $or: [{ password: { $exists: false } }, { password: null }, { password: "" }],
      }),
    }),
  },

  /* People who applied to be delivery partners and have had no answer */
  partnerApplications: {
    permissions: ["canManageDeliveryPartners"],
    load: () => countAndOldest(DeliveryPartner, { status: "PENDING" }),
  },

  /* Products on sale that are about to run out, or already have */
  lowStock: {
    permissions: ["canManageProducts"],
    load: async () => {
      const filter = { status: "ACTIVE", stock: { $lt: LOW_STOCK } };

      // Count the entire set. Only the preview is limited to five variants.
      const [{ totals, products }] = await Product.aggregate([
        { $match: filter },
        { $facet: {
          totals: [{ $group: { _id: null, count: { $sum: 1 },
            outOfStock: { $sum: { $cond: [{ $lte: ["$stock", 0] }, 1, 0] } } } }],
          products: [{ $sort: { stock: 1, _id: 1 } }, { $limit: 5 },
            { $project: { name: 1, packSize: 1, stock: 1, uom: 1 } }],
        } },
      ]);

      return {
        count: totals[0]?.count ?? 0,
        outOfStock: totals[0]?.outOfStock ?? 0,
        products,
      };
    },
  },

  /* Incentives agents have earned and not been paid */
  incentivesToPay: {
    permissions: ["canPayoutIncentives"],
    load: async () => {
      const [row] = await AgentIncentiveLedger.aggregate([
        {
          $group: {
            _id: "$agentId",
            earned: { $sum: { $cond: [{ $eq: ["$type", "EARNING"] }, "$amount", 0] } },
            paid: { $sum: { $cond: [{ $eq: ["$type", "PAYOUT"] }, "$amount", 0] } },
          },
        },
        { $project: { pending: { $subtract: ["$earned", "$paid"] } } },
        // Above a paisa: float arithmetic leaves dust on a balance paid in full
        { $match: { pending: { $gt: 0.005 } } },
        { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$pending" } } },
      ]);

      return { count: row?.count || 0, amount: roundRupees(row?.amount) };
    },
  },
};

/**
 * @param {{role: string, permissions?: object}} user  the signed-in caller
 * @returns {Promise<object>} one entry per section the caller may see
 */
export const getAttention = async (user) => {
  const allowed = (keys) =>
    user.role === "ADMIN" ||
    (user.role === "EMPLOYEE" && keys.some((key) => user.permissions?.[key] === true));

  const visible = Object.entries(sections).filter(([, section]) =>
    allowed(section.permissions),
  );

  // A failed check is different from a successful check with no pending work.
  const results = await Promise.all(
    visible.map(([key, section]) =>
      section.load().catch((error) => {
        console.error(`ATTENTION SECTION FAILED (${key}):`, error);
        return { unavailable: true };
      }),
    ),
  );

  const data = {};
  visible.forEach(([key], index) => {
    if (results[index]) data[key] = results[index];
  });

  return data;
};
