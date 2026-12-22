import { AgentDutyLogin, deliveryDutyId } from "../models/AgentDuty.js";
import { dateKeyOf as dutyDate } from "../utils/salesTarget.js";
import bcrypt from "bcryptjs";
import DeliveryPartner from "../models/DeliveryPartner.js";
import cloudinary from "../config/cloudinary.js";
import Order from "../models/Order.js";
import Return from "../models/Return.js";
import Agent from "../models/Agent.js";
import Product from "../models/Product.js";
import { remainingOrderItems } from "../services/returnItems.service.js";
import mongoose from "mongoose";
import { PERSON_FIELD_LIMITS, checkTextFields } from "../utils/formFields.js";
import { publicMessage } from "../utils/publicError.js";
import { signDeliverySession } from "../utils/deliverySession.js";
import { revokeSession } from "../utils/sessionRevocation.js";
import { populatePartnerStores, pickupStoreSnapshot } from "../services/partnerDeliveryRead.service.js";
import { mainOrderLink, scopedOrderLink, warehouseFilter } from "../services/warehouseAccess.service.js";
import { partnerWorkScope } from "../services/teamScope.service.js";
import {
  COULD_NOT_DELIVER_REASONS,
  getDeliverySettings,
} from "../services/deliveryTrail.service.js";
/* REGISTER */
export const registerDeliveryPartner = async (req, res) => {
  let uploadedPublicId = null;

  try {
    const {
      name,
      phone,
      email,
      password,
      idType,
      idNumber,
      state,
      city,
      street,
      pincode,
      accountHolderName,
      accountNumber,
      ifscCode,
      bankName,
    } = req.body;

    if (!req.file) throw new Error("Document is required");
    uploadedPublicId = req.file.filename;

    // Text, and not absurdly long (utils/formFields.js)
    const badField = checkTextFields(req.body, PERSON_FIELD_LIMITS);
    if (badField) throw new Error(badField);

    if (
      !name ||
      !phone ||
      !password ||
      !idType ||
      !idNumber ||
      !state ||
      !city ||
      !street ||
      !pincode
    ) {
      throw new Error("All fields are required");
    }

    // 🔥 FIX: trim before the uniqueness check. The schema trims phone on
    // save, but findOne() doesn't apply schema trimming to the query — so
    // " 9831431018" (with a stray space) would not match an existing
    // "9831431018", letting a duplicate slip past this check and fail
    // later with a raw MongoDB duplicate-key error instead (see the catch
    // block fix below).
    const trimmedPhone = phone.trim();

    const exists = await DeliveryPartner.findOne({ phone: trimmedPhone });
    if (exists) throw new Error("Already registered");

    // 🔥 FIX: cross-role check, mirroring the equivalent one added to
    // applyAgent. Nothing previously stopped the same phone number from
    // registering as BOTH an agent and a delivery partner — a real risk
    // here, since an agent could otherwise also register as the delivery
    // partner assigned to their own orders and mark deliveries "complete"
    // without ever actually delivering them.
    const existingAgent = await Agent.findOne({ phone: trimmedPhone });
    if (existingAgent) {
      throw new Error("This phone number is already registered as an agent.");
    }

    // 🔥 FIX: bank details must be all-or-nothing, matching applyAgent's
    // validation. Previously, submitting only SOME bank fields (e.g. just
    // accountNumber) silently dropped all of them with no error — the
    // registration would succeed as if bank details were never provided,
    // with no indication anything was wrong.
    const hasAnyBankField =
      accountHolderName || accountNumber || ifscCode || bankName;
    const hasAllBankFields =
      accountHolderName && accountNumber && ifscCode && bankName;

    if (hasAnyBankField && !hasAllBankFields) {
      throw new Error("Please provide complete bank details");
    }

    // Anything was accepted, even "1"; same rule as resetting a password
    if (
      typeof password !== "string" ||
      !/^(?=.*[A-Za-z])(?=.*\d).{6,}$/.test(password)
    ) {
      throw new Error(
        "Password must be at least 6 characters long and contain letters and numbers",
      );
    }

    if (bcrypt.truncates(password)) throw new Error("Password must be 72 bytes or fewer");
    const hashedPassword = await bcrypt.hash(password, 10);

    const partnerData = {
      name,
      phone: trimmedPhone,
      // Password reset emails go to this address; keep it in one form
      email: typeof email === "string" ? email.trim().toLowerCase() : email,
      password: hashedPassword,
      status: "PENDING", // 🔥 IMPORTANT
      address: { state, city, street, pincode },
      documents: {
        idType,
        idNumber,
        documentUrl: req.file.path,
      },
    };

    if (hasAllBankFields) {
      partnerData.bankDetails = {
        accountHolderName,
        accountNumber,
        ifscCode,
        bankName,
      };
    }

    await DeliveryPartner.create(partnerData);

    res.status(201).json({
      success: true,
      message: "Application submitted. Await admin approval.",
    });
  } catch (error) {
    if (uploadedPublicId) {
      // A failed clean-up must not replace the real reason with a 500
      await cloudinary.uploader
        .destroy(uploadedPublicId)
        .catch((cleanupError) =>
          console.error("DELIVERY DOCUMENT CLEANUP FAILED:", cleanupError),
        );
    }

    // 🔥 FIX: gracefully handle duplicate-key errors instead of leaking a
    // raw MongoDB error message (e.g. "E11000 duplicate key error
    // collection: ...") straight to the client.
    if (error.code === 11000) {
      const field = Object.keys(error.keyValue || {})[0];
      return res.status(409).json({
        success: false,
        message:
          field === "phone"
            ? "Phone number already registered"
            : `${field} already exists`,
      });
    }

    const fallback = "The application could not be submitted. Please check the details and try again.";
    const message = publicMessage(error, fallback);
    // Not one of this form's own refusals: worth a line in the log
    if (message === fallback) console.error("DELIVERY PARTNER REGISTER ERROR:", error);

    res.status(400).json({
      success: false,
      message,
    });
  }
};

// DELIVERY PARTNER LOGIN (STRICT STATUS VALIDATION)
export const loginDeliveryPartner = async (req, res) => {
  try {
    const { phone, password } = req.body;

    // 🔥 FIX: without this check, a request missing "phone" entirely would
    // query findOne({ phone: undefined }) — Mongoose drops undefined keys
    // from the query, so this can silently become findOne({}) and match
    // an arbitrary delivery partner document instead of correctly
    // rejecting the request. (Same issue agentLogin already guards
    // against — this endpoint was missing the equivalent check.)
    if (
      typeof phone !== "string" ||
      typeof password !== "string" ||
      !phone.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: "Phone number and password are required",
      });
    }

    const partner = await DeliveryPartner.findOne({ phone: phone.trim() })
      .select("password status name role sessionVersion +warehouseId").lean();
    // Keep approval status private until the submitted credentials are checked.
    const dummyHash = "$2b$10$T73UknC5svP/XseMHtJ6CO4OhRvgUy9IhDJevHMjH3giH1L2uTIWG";
    const isMatch = await bcrypt.compare(password, partner?.password || dummyHash);
    if (!partner?.password || !isMatch) {
      return res.status(401).json({
        success: false,
        message: "Phone No. or Password does not match",
      });
    }

    // 🔒 STRICT STATUS CHECK (MOST IMPORTANT FIX)
    if (partner.status !== "ACTIVE") {
      let message = "Your account is not active";

      if (partner.status === "PENDING") {
        message =
          "Your account is under review. Please wait for admin approval.";
      } else if (partner.status === "REJECTED") {
        message =
          "Your application has been rejected. Please contact support or reapply.";
      } else if (partner.status === "INACTIVE") {
        message = "Your account is inactive. Contact support.";
      } else {
        // ❗ Handles corrupted values like "SA"
        message = "Invalid account status. Please contact support.";
      }

      return res.status(403).json({
        success: false,
        message,
      });
    }

    // ✅ UPDATE ONLINE STATUS
    await DeliveryPartner.updateOne(
      { _id: partner._id },
      { $set: { isOnline: true } },
    );

    // 🔑 TOKEN
    const token = signDeliverySession(partner);
    if (req.body.client === "delivery-app") {
      const at = new Date();
      const day = { agentId: deliveryDutyId(partner._id), warehouseId: partner.warehouseId ?? null, date: dutyDate(at) };
      const update = { $min: { firstAt: at }, $max: { lastAt: at }, $setOnInsert: { expiresAt: new Date(+at + 365 * 86_400_000) } };
      void AgentDutyLogin.updateOne(day, update, { upsert: true })
        .catch(error => error.code === 11000 ? AgentDutyLogin.updateOne(day, update) : Promise.reject(error))
        .catch(() => console.warn("Delivery attendance login could not be recorded"));
    }

    return res.json({
      success: true,
      message: "Login successful",
      token,
    });
  } catch (error) {
    console.error("LOGIN DELIVERY PARTNER ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to login",
    });
  }
};
/* LOGOUT */
export const logoutDeliveryPartner = async (req, res) => {
  // 🔥 FIX: this had no try/catch at all — unlike every other handler in
  // this file, any DB error here would crash the request instead of
  // returning a clean JSON response. Also now returns 404 if the partner
  // record is somehow missing, matching employeeLogout's pattern.
  try {
    const result = await revokeSession(DeliveryPartner, req.user, req.authToken, { isOnline: false });

    if (!result.matchedCount) {
      return res.status(404).json({
        success: false,
        message: "Delivery partner not found",
      });
    }

    return res.json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error) {
    console.error("DELIVERY PARTNER LOGOUT ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Logout failed",
    });
  }
};

/* GET ALL ACTIVE DELIVERY PARTNERS (ADMIN) */
export const getAllDeliveryPartners = async (req, res) => {
  try {
    const canReview = req.user.role === "ADMIN" || req.user.permissions?.canManageDeliveryPartners === true;
    const summary = !canReview || req.query.view === "summary";
    const partners = await DeliveryPartner.find()
      .select(summary
        ? "name phone status isOnline address.city address.state createdAt"
        : "name phone email status isOnline address documents bankDetails rejectionReason createdAt updatedAt")
      .sort({ createdAt: -1, _id: -1 })
      .lean();

    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({
      success: true,
      count: partners.length,
      data: partners,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch delivery partners",
    });
  }
};

/* Get My assigned orders (DELIVERY PARTNER) */
/* What a delivery partner is sent about an order: where it goes, what is
   in it, and how far along it is. Nothing about money. The order's value,
   what has been paid, what is owed and each product's price were all sent
   before, and shown; a partner collects no money and needs none of it. */
const PARTNER_ORDER_FIELDS = [
  "orderId",
  "consumerId",
  "store",
  "status",
  "statusHistory",
  "orderLocation",
  "deliveryAddress",
  "products._id",
  "products.name",
  "products.quantity",
  "products.uom",
  "products.image",
  "delivery.assignedAt",
  "delivery.deliveredAt",
  "delivery.couldNotDeliver",
  "delivery.locationWaiver.at",
  "createdAt",
  "updatedAt",
].join(" ");

export const getMyAssignedOrders = async (req, res) => {
  try {
    const partnerId = req.user.id;

    const withPlanning = req.query.view === "mobile-planning";
    const orderId = withPlanning ? req.query.orderId : undefined;
    if (orderId !== undefined && (typeof orderId !== "string" || !orderId || orderId.length > 100)) {
      return res.status(400).json({ success: false, message: "Invalid order identifier" });
    }
    if (withPlanning) res.setHeader("Cache-Control", "no-store");
    const orders = await Order.find({
      "delivery.partnerId": partnerId,
      ...partnerWorkScope(req.user.warehouseId),
      ...(orderId && { orderId }),
      status: {
        $in: ["ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY"],
      },
    })
      .select(PARTNER_ORDER_FIELDS + " warehouseId" + (withPlanning ? " agentId products.productId products.sku products.packetsPerChain" : ""))
      // Without deliveryCode: the store owner reads it out at handover, and
      // showing it here let a partner confirm without visiting the store
      .sort({ createdAt: -1 })
      .lean();

    const [, settings] = await Promise.all([
      populatePartnerStores(orders, req.user.warehouseId ?? null, { activeAssignment: withPlanning }),
      getDeliverySettings(),
    ]);
    if (withPlanning && orders.length) {
      const orderIds = orders.map(order => order.orderId);
      const agentIds = [...new Set(orders.map(order => order.agentId).filter(Boolean))];
      const productsWithoutSku = [...new Set(orders.flatMap(order => (order.products || [])
        .filter(line => !line.sku && mongoose.isValidObjectId(line.productId)).map(line => String(line.productId))))];
      const [agents, returns, variants] = await Promise.all([
        Agent.find({ agentId: { $in: agentIds } }).select("agentId name").lean(),
        Return.find({ orderId: { $in: orderIds }, status: { $ne: "CANCELLED" } }).select("orderId items.lineIndex items.quantity").lean(),
        productsWithoutSku.length ? Product.find({ _id: { $in: productsWithoutSku } }).select("sku").lean() : [],
      ]);
      const names = new Map(agents.map(agent => [agent.agentId, agent.name]));
      const skus = new Map(variants.map(variant => [String(variant._id), variant.sku]));
      const returnsByOrder = new Map();
      for (const row of returns) {
        if (!returnsByOrder.has(row.orderId)) returnsByOrder.set(row.orderId, []);
        returnsByOrder.get(row.orderId).push(row);
      }
      for (const order of orders) {
        order.agentName = names.get(order.agentId);
        if (!order.products?.length) continue;
        const remaining = remainingOrderItems(order, returnsByOrder.get(order.orderId) || []);
        order.products.forEach((item, index) => {
          item.sku ||= skus.get(String(item.productId));
          item.remainingDeliveryQuantity = remaining[index].remainingQuantity;
        });
      }
    }

    return res.status(200).json({
      success: true,
      count: orders.length,
      data: orders,
      /* What the app needs to know before the partner presses Delivered:
         must they be at the store, and how close. The check itself is made
         here on the server, whatever the app does. */
      rules: {
        locationRequired: settings.blockFarDeliveries,
        radiusMetres: settings.radiusMetres,
        couldNotDeliverReasons: COULD_NOT_DELIVER_REASONS,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch assigned orders",
    });
  }
};

/* Get Delivery partner Dashboard Stats */
export const getDeliveryPartnerDashboard = async (req, res) => {
  try {
    const partnerId = req.user.id;
    const partnerObjectId = new mongoose.Types.ObjectId(partnerId);
    const currentYear = new Date().getFullYear();

    /* ============================
       SUMMARY COUNTS
    ============================ */

    const totalDelivered = await Order.countDocuments({
      "delivery.partnerId": partnerId,
      status: "DELIVERED",
    });

    // A completed return whose refund is then processed is still one this
    // partner handled; it used to drop out of the count at that point
    const totalReturnsHandled = await Return.countDocuments({
      "pickup.partnerId": partnerId,
      status: { $in: ["COMPLETED", "REFUND_PROCESSED"] },
    });

    const activeDeliveries = await Order.countDocuments({
      "delivery.partnerId": partnerId,
      ...partnerWorkScope(req.user.warehouseId),
      status: { $in: ["ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY"] },
    });

    const [pendingPickups] = await Return.aggregate([{ $match: {
      "pickup.partnerId": partnerObjectId,
      status: {
        $in: ["PICKUP_ASSIGNED", "PICKED_UP", "RECEIVED_AT_WAREHOUSE"],
      },
    } }, ...scopedOrderLink(partnerWorkScope(req.user.warehouseId).warehouseId), { $count: "total" }]);
    const totalPendingPickups = pendingPickups?.total || 0;

    /* ============================
       MONTHLY DELIVERY DISTRIBUTION
       (Current Year)
    ============================ */

    /* Dated by when the order was actually delivered (its DELIVERED status
       entry). updatedAt moves whenever the order is saved again, so a due
       payment collected weeks later shifted the delivery into that month. */
    const yearStart = new Date(`${currentYear}-01-01`);

    const monthlyDelivered = await Order.aggregate([
      {
        $match: {
          "delivery.partnerId": partnerObjectId,
          status: "DELIVERED",
        },
      },
      { $unwind: "$statusHistory" },
      {
        $match: {
          "statusHistory.status": "DELIVERED",
          "statusHistory.changedAt": { $gte: yearStart },
        },
      },
      {
        $group: {
          _id: { $month: "$statusHistory.changedAt" },
          delivered: { $sum: 1 },
        },
      },
    ]);

    const monthlyReturns = await Return.aggregate([
      {
        $match: {
          "pickup.partnerId": partnerObjectId,
          status: { $in: ["COMPLETED", "REFUND_PROCESSED"] },
        },
      },
      { $unwind: "$statusHistory" },
      {
        $match: {
          "statusHistory.status": "COMPLETED",
          "statusHistory.changedAt": { $gte: yearStart },
        },
      },
      {
        $group: {
          _id: { $month: "$statusHistory.changedAt" },
          returns: { $sum: 1 },
        },
      },
    ]);

    // Format months 1–12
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

    const monthlyDistribution = months.map((month, index) => {
      const deliveredData = monthlyDelivered.find((d) => d._id === index + 1);

      const returnData = monthlyReturns.find((r) => r._id === index + 1);

      return {
        month,
        delivered: deliveredData ? deliveredData.delivered : 0,
        returns: returnData ? returnData.returns : 0,
      };
    });

    /* ============================
       YEARLY COMPARISON (LAST 3 YEARS)
    ============================ */

    // Also by delivery date, for the same reason as the monthly figures
    const deliveredByYear = await Order.aggregate([
      {
        $match: {
          "delivery.partnerId": partnerObjectId,
          status: "DELIVERED",
        },
      },
      { $unwind: "$statusHistory" },
      { $match: { "statusHistory.status": "DELIVERED" } },
      {
        $group: {
          _id: { $year: "$statusHistory.changedAt" },
          delivered: { $sum: 1 },
        },
      },
    ]);

    const yearlyComparison = [0, 1, 2].map((i) => {
      const year = currentYear - i;
      return {
        year,
        delivered: deliveredByYear.find((y) => y._id === year)?.delivered || 0,
      };
    });

    return res.json({
      success: true,
      data: {
        summary: {
          totalDelivered,
          totalReturnsHandled,
          totalPendingPickups,
          activeDeliveries,
        },
        monthlyDeliveryDistribution: monthlyDistribution,
        yearlyComparison,
        meta: {
          generatedAt: new Date(),
        },
      },
    });
  } catch (error) {
    console.error("DELIVERY DASHBOARD ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load dashboard",
    });
  }
};

/* Get Partner Profile */
export const getProfile = async (req, res) => {
  try {
    const partnerId = req.user.id;

    const mobile = req.query.view === "mobile";
    res.setHeader("Cache-Control", "no-store");
    const partner = await DeliveryPartner.findById(partnerId).select(mobile
      ? "name phone email status address documents.idType documents.idNumber" :
      "-password -passwordResetToken -passwordResetExpires",
    ).lean();

    if (!partner) {
      return res.status(404).json({
        success: false,
        message: "Delivery partner not found",
      });
    }

    if (mobile) {
      partner.documents = partner.documents ? {
        idType: partner.documents.idType,
        idLast4: typeof partner.documents.idNumber === "string" ? partner.documents.idNumber.slice(-4) : "",
      } : null;
      return res.json({ success: true, data: partner });
    }

    const data = partner;

    // 👉 If bankDetails doesn't exist, remove it OR set null
    if (!data.bankDetails || Object.keys(data.bankDetails).length === 0) {
      data.bankDetails = null; // OR delete data.bankDetails;
    }

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("GET DELIVERY PARTNER PROFILE ERROR:", error);
    res.status(500).json({
      success: false,
      message: "Failed to load the profile",
    });
  }
};

/* Shared helper — delivered orders + completed returns for one partner.
   `forPartner` is the partner reading their own history: the same list
   without the money (order values, refunds). The office's view of a
   partner's history keeps everything. */
async function fetchPartnerHistory(partnerId, { forPartner = false, warehouseId = null, orderId, returnId } = {}) {
  const orders = Order.find({
    "delivery.partnerId": partnerId,
    status: "DELIVERED",
    ...(orderId && { orderId }),
  })
    .sort({ updatedAt: -1 });

  const returnMatch = {
    "pickup.partnerId": partnerId,
    status: { $in: ["COMPLETED", "REFUND_PROCESSED"] },
    ...(returnId && { returnId }),
  };
  const returns = forPartner ? Return.find(returnMatch).sort({ updatedAt: -1 })
    : Return.aggregate([{ $match: { ...returnMatch, "pickup.partnerId": new mongoose.Types.ObjectId(partnerId) } },
      ...mainOrderLink(), { $unset: "linkedOrder" }, { $sort: { updatedAt: -1 } }]);

  if (forPartner) {
    orders.select(PARTNER_ORDER_FIELDS + " warehouseId").lean();
    returns.select("-refund -items.unitPrice -items.totalPrice -items.productId").lean();
  } else {
    orders.where(warehouseFilter(null)).populate("store", "storeName ownerName phone address location image.url");
  }

  const [deliveredOrders, completedReturns] = await Promise.all([returnId ? [] : orders, orderId ? [] : returns]);

  if (forPartner) {
    // Only join order snapshots for pickups already authorized by partner ID.
    const [, pickupOrders] = await Promise.all([
      populatePartnerStores(deliveredOrders, warehouseId),
      completedReturns.length ? Order.find({ orderId: { $in: completedReturns.map(item => item.orderId) } })
        .select("orderId consumerId deliveryAddress").lean() : [],
    ]);
    const byId = new Map(pickupOrders.map(order => [order.orderId, order]));
    for (const item of completedReturns) {
      const order = byId.get(item.orderId);
      item.storeDetails = order?.consumerId === item.consumerId ? pickupStoreSnapshot(order) : null;
    }
  }

  return { deliveredOrders, completedReturns };
}

/* GET MY DELIVERY & RETURN HISTORY (DELIVERY PARTNER) */
export const getMyDeliveryHistory = async (req, res) => {
  try {
    const { orderId, returnId } = req.query;
    if ((orderId !== undefined && returnId !== undefined) || [orderId, returnId].some(id =>
      id !== undefined && (typeof id !== "string" || !id || id.length > 100))) {
      return res.status(400).json({ success: false, message: "Invalid history identifier" });
    }
    res.setHeader("Cache-Control", "no-store");
    const data = await fetchPartnerHistory(req.user.id, { forPartner: true, warehouseId: req.user.warehouseId, orderId, returnId });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("GET DELIVERY HISTORY ERROR:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to fetch delivery history" });
  }
};

/* GET A SPECIFIC DELIVERY PARTNER'S HISTORY (ADMIN / EMPLOYEE) */
export const getDeliveryPartnerHistory = async (req, res) => {
  try {
    const { partnerId } = req.params;

    // A malformed id used to reach the database and answer 500
    const partner = mongoose.isValidObjectId(partnerId)
      ? await DeliveryPartner.findOne({ _id: partnerId, ...warehouseFilter(null) }).select("name phone status")
      : null;
    if (!partner) {
      return res
        .status(404)
        .json({ success: false, message: "Delivery partner not found" });
    }

    const data = await fetchPartnerHistory(partnerId);
    return res.status(200).json({ success: true, partner, data });
  } catch (error) {
    console.error("GET DELIVERY PARTNER HISTORY ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch delivery partner history",
    });
  }
};

/* CHANGE PASSWORD (DELIVERY PARTNER)
   There was only the forgot-password email flow; a partner who knew their
   password had no way to change it. Other devices signed in with the old
   password are signed out, and this device gets a fresh login token. */
export const changeDeliveryPartnerPassword = async (req, res) => {
  try {
    const { oldPassword, newPassword, confirmPassword } = req.body;

    if (
      typeof oldPassword !== "string" ||
      typeof newPassword !== "string" ||
      !oldPassword ||
      !newPassword
    ) {
      return res.status(400).json({
        success: false,
        message: "Current and new password are required",
      });
    }

    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "New password and confirm password do not match",
      });
    }

    if (!/^(?=.*[A-Za-z])(?=.*\d).{6,}$/.test(newPassword)) {
      return res.status(400).json({
        success: false,
        message:
          "Password must be at least 6 characters long and contain letters and numbers",
      });
    }
    if (bcrypt.truncates(newPassword)) {
      return res.status(400).json({ success: false, message: "Password must be 72 bytes or fewer" });
    }

    const partner = await DeliveryPartner.findById(req.user.id);

    if (!partner) {
      return res.status(404).json({
        success: false,
        message: "Delivery partner not found",
      });
    }

    // 400, not 401: the panel signs the user out on any 401
    if (!(await bcrypt.compare(oldPassword, partner.password))) {
      return res.status(400).json({
        success: false,
        message: "Current password is incorrect",
      });
    }

    if (await bcrypt.compare(newPassword, partner.password)) {
      return res.status(400).json({
        success: false,
        message: "New password cannot be the same as the current one",
      });
    }

    // Compare credential fields atomically; revoke even sessions issued in
    // the same second and cancel outstanding reset links.
    const changed = await DeliveryPartner.findOneAndUpdate(
      { _id: partner._id, password: partner.password, ...((partner.sessionVersion || 0) === 0 ? { sessionVersion: { $in: [null, 0] } } : { sessionVersion: partner.sessionVersion }) },
      {
        $set: {
          password: await bcrypt.hash(newPassword, 10),
          passwordChangedAt: new Date(),
        },
        $unset: { passwordResetToken: "", passwordResetExpires: "" },
        $inc: { sessionVersion: 1 },
      },
      { new: true },
    );
    if (!changed) return res.status(409).json({ success: false, message: "Your account changed. Please sign in again before changing your password." });

    const token = signDeliverySession(changed);

    return res.json({
      success: true,
      message: "Password changed successfully",
      token,
    });
  } catch (error) {
    console.error("DELIVERY PARTNER CHANGE PASSWORD ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to change password",
    });
  }
};
