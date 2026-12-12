import { notifyAgentRates } from "../services/rateNotification.service.js";
import { isTeam } from "../services/teamScope.service.js";
import Agent from "../models/Agent.js";
import { sendAdminNotification } from "../utils/email.js";
import cloudinary from "../config/cloudinary.js";
import AgentSalesLocation from "../models/AgentSalesLocation.js";
import { getAgentDashboard } from "../services/dashboard.service.js";
import { agentDashboardPeriods, agentDashboardWindow } from "../utils/agentDashboardPeriods.js";
import { getLeaderboard, leaderboardRange, rankLeaderboard, LEADERBOARD_METRICS } from "../services/leaderboard.service.js";
import Counter from "../models/Counter.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import Product from "../models/Product.js";
import mongoose from "mongoose";
import { TIER_FIELDS } from "../utils/pricing.js";
import { PERSON_FIELD_LIMITS, checkTextFields } from "../utils/formFields.js";
import { publicMessage } from "../utils/publicError.js";
import { reapplyRejectedAgent } from "../services/agentApplication.service.js";
import { normalizePincode, normalizeSalesState } from "../utils/salesLocation.js";

/* Checks the location prices sent with a territory. A blank or zero tier
   means "use the default"; a product with every tier blank is dropped.
   Returns { entries } or { error }. */
const parsePriceOverrides = (raw) => {
  if (raw === null) return { entries: [] };
  if (!Array.isArray(raw)) {
    return { error: "priceOverrides must be a list" };
  }

  const entries = [];
  const seen = new Set();

  for (const row of raw) {
    const productId = String(row?.productId || "");

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return { error: "A priced product has an invalid id" };
    }
    if (seen.has(productId)) {
      return { error: "A product is priced twice" };
    }
    seen.add(productId);

    const entry = { productId };
    let anySet = false;

    for (const field of Object.values(TIER_FIELDS)) {
      const value = row[field];
      if (value === undefined || value === null || value === "") continue;

      const number = Number(value);
      if (!Number.isFinite(number) || number < 0) {
        return { error: "Location prices must be positive numbers" };
      }
      if (number === 0) continue; // "not set", not "free"

      entry[field] = Math.round(number * 100) / 100;
      anySet = true;
    }

    if (anySet) entries.push(entry);
  }

  return { entries };
};

// Same day one month earlier, clamped to that month's last day
const oneMonthBefore = (date) => {
  const result = new Date(date);
  const day = result.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() - 1);
  const lastDay = new Date(
    result.getFullYear(),
    result.getMonth() + 1,
    0,
  ).getDate();
  result.setDate(Math.min(day, lastDay));
  return result;
};

const cleanupCloudinaryFiles = async (files) => {
  if (!files) return;

  const allFiles = [];

  Object.values(files).forEach((fileArr) => {
    fileArr.forEach((file) => {
      if (file.filename) {
        allFiles.push(file.filename);
      }
    });
  });

  for (const publicId of allFiles) {
    try {
      await cloudinary.uploader.destroy(publicId);
    } catch (err) {
      console.error("Failed to delete file:", publicId);
    }
  }
};

// AGENT - APPLY
export const applyAgent = async (req, res) => {
  let uploadedFiles = req.files;

  try {
    /* =============================
       FILE HANDLING
    ============================= */
    const files = uploadedFiles || [];

    const getFilePath = (fieldName) => {
      if (Array.isArray(files)) {
        return files.find((f) => f.fieldname === fieldName)?.path;
      }
      return files[fieldName]?.[0]?.path;
    };

    const aadhaarPath = getFilePath("aadhaar");
    const panPath = getFilePath("pan");
    const photoPath = getFilePath("photo");

    if (!aadhaarPath || !panPath || !photoPath) {
      // Whichever of the three did arrive would otherwise stay on Cloudinary
      await cleanupCloudinaryFiles(uploadedFiles);

      return res.status(400).json({
        success: false,
        message: "All documents are required",
      });
    }

    /* =============================
       BODY DATA
    ============================= */
    const {
      name,
      email,
      phone,
      address,
      state,
      city,
      street,
      pincode,
      accountHolderName,
      accountNumber,
      ifscCode,
      bankName,
    } = req.body;

    // Text, and not absurdly long (utils/formFields.js)
    const badField = checkTextFields(req.body, PERSON_FIELD_LIMITS);

    if (badField) {
      await cleanupCloudinaryFiles(uploadedFiles);

      return res.status(400).json({ success: false, message: badField });
    }

    /* =============================
       BASIC VALIDATION
    ============================= */
    if (
      !name ||
      !email ||
      !phone ||
      !address ||
      !state ||
      !city ||
      !street ||
      !pincode
    ) {
      await cleanupCloudinaryFiles(uploadedFiles);

      return res.status(400).json({
        success: false,
        message: "All fields including full address are required",
      });
    }

    /* =============================
       BANK VALIDATION
    ============================= */
    const hasAnyBankField =
      accountHolderName || accountNumber || ifscCode || bankName;

    const hasAllBankFields =
      accountHolderName && accountNumber && ifscCode && bankName;

    if (hasAnyBankField && !hasAllBankFields) {
      await cleanupCloudinaryFiles(uploadedFiles);

      return res.status(400).json({
        success: false,
        message: "Please provide complete bank details",
      });
    }

    /* =============================
       CHECK EXISTING EMAIL & PHONE
       ============================= */
    // 🔥 FIX: trim before checking. findOne() doesn't apply the schema's
    // trim to the query, so " test@x.com" wouldn't match a stored
    // "test@x.com" and a duplicate could slip past this check.
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedPhone = phone.trim();

    // 🔥 FIX: this used to only check email. Agent.phone had no
    // uniqueness check at all (now fixed at the schema level too), so the
    // same real phone number could be used across multiple agent
    // applications with nothing to stop it.
    const identityMatches = await Agent.find({
      $or: [{ email: trimmedEmail }, { phone: trimmedPhone }],
    }).collation({ locale: "en", strength: 2 }).limit(2).lean();
    const existingAgent = identityMatches[0];
    const canReapply = identityMatches.length === 1 && existingAgent.status === "REJECTED" &&
      (existingAgent.accessStatus || "ACTIVE") === "ACTIVE" &&
      existingAgent.email.trim().toLowerCase() === trimmedEmail && existingAgent.phone === trimmedPhone;

    if (existingAgent && !canReapply) {
      await cleanupCloudinaryFiles(uploadedFiles);

      const conflictField =
        existingAgent.email === trimmedEmail ? "email" : "phone";

      return res.status(409).json({
        success: false,
        message:
          conflictField === "email"
            ? "Email already registered"
            : "Phone number already registered",
      });
    }

    // 🔥 FIX: cross-role check. Nothing previously stopped the same phone
    // number from registering as BOTH an agent and a delivery partner —
    // a real risk in this business, since an agent could otherwise also
    // register as the delivery partner assigned to their own orders and
    // mark deliveries "complete" without ever actually delivering them.
    // (MongoDB can't enforce this across two different collections with a
    // single index, so this is a best-effort check — there's a small race
    // window if both registrations happen at the exact same instant.)
    const existingDeliveryPartner = await DeliveryPartner.findOne({
      phone: trimmedPhone,
    }).lean();

    if (existingDeliveryPartner) {
      await cleanupCloudinaryFiles(uploadedFiles);

      return res.status(409).json({
        success: false,
        message:
          "This phone number is already registered as a delivery partner.",
      });
    }

    /* =============================
       BASE AGENT DATA
    ============================= */
    const agentData = {
      name: name.trim(),
      email: trimmedEmail,
      phone: trimmedPhone,

      address: address.trim(),

      addressDetails: {
        state: state.trim().toUpperCase(),
        city: city.trim(),
        street: street.trim(),
        pincode: pincode.trim(),
      },

      documents: {
        aadhaar: aadhaarPath,
        pan: panPath,
        photo: photoPath,
      },

      status: "PENDING",
      role: "AGENT",
    };

    if (hasAllBankFields) {
      agentData.bankDetails = {
        accountHolderName: accountHolderName.trim(),
        accountNumber: accountNumber.trim(),
        ifscCode: ifscCode.trim().toUpperCase(),
        bankName: bankName.trim(),
      };
    }

    /* =============================
       SAFE AGENT ID GENERATION
    ============================= */
    const currentYear = new Date().getFullYear();

    let agent;
    if (canReapply) {
      agent = await reapplyRejectedAgent(existingAgent, agentData);
      if (!agent) {
        await cleanupCloudinaryFiles(uploadedFiles);
        return res.status(409).json({ success: false, message: "An application is already pending or the account has changed. Please contact the office." });
      }
    }
    let retries = 5;

    while (!agent && retries > 0) {
      try {
        const counter = await Counter.findByIdAndUpdate(
          `agent-${currentYear}`,
          { $inc: { seq: 1 } },
          { new: true, upsert: true },
        );

        const customAgentId = `BS${currentYear}-${String(counter.seq).padStart(3, "0")}`;

        agentData.agentId = customAgentId;

        agent = await Agent.create(agentData);

        // success → break loop
        break;
      } catch (error) {
        // 🔁 Retry only for agentId conflict
        if (error.code === 11000 && error.keyPattern?.agentId) {
          console.warn("Duplicate agentId, retrying...");
          retries--;
          continue;
        }

        throw error;
      }
    }

    if (!agent) {
      await cleanupCloudinaryFiles(uploadedFiles);

      return res.status(500).json({
        success: false,
        message: "Failed to generate unique agent ID",
      });
    }

    /* =============================
       NOTIFICATION
    ============================= */
    sendAdminNotification({
      customAgentId: agent.agentId,
      name,
      email,
      phone,
    }).catch((err) => {
      console.error("Email failed:", err);
    });

    /* =============================
       SUCCESS RESPONSE
    ============================= */
    return res.status(201).json({
      success: true,
      message: "Application submitted successfully",
      agentId: agent.agentId,
    });
  } catch (error) {
    console.error("APPLY AGENT ERROR:", error);

    await cleanupCloudinaryFiles(uploadedFiles);

    /* =============================
       DUPLICATE ERROR HANDLING
    ============================= */
    if (error.code === 11000) {
      const field = Object.keys(error.keyValue || {})[0];

      return res.status(409).json({
        success: false,
        message:
          field === "email"
            ? "Email already registered"
            : field === "phone"
              ? "Phone number already registered"
              : field === "agentId"
                ? "Agent ID conflict, auto-retrying failed"
                : `${field} already exists`,
      });
    }

    // A field the record's own rules refuse (a pincode, an IFSC code) is the applicant's to correct
    if (error?.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: publicMessage(error, "Some of the details are not valid. Please check them and try again."),
      });
    }

    /* =============================
       GENERIC ERROR
    ============================= */
    return res.status(500).json({
      success: false,
      message: publicMessage(error, "The application could not be submitted. Please try again."),
    });
  }
};

// GET LOGGED-IN AGENT PROFILE
export const getAgentProfile = async (req, res) => {
  try {
    const agentMongoId = req.user.id;

    res.setHeader("Cache-Control", "no-store");
    if (req.query.view === "mobile") {
      const agent = await Agent.findById(agentMongoId)
        .select("agentId name email phone address status role documents.photo")
        .lean();
      if (!agent) return res.status(404).json({ success: false, message: "Agent not found" });
      return res.json({ success: true, agent });
    }
    const agent = await Agent.findById(agentMongoId).select(
      "-password -passwordResetToken -passwordResetExpires",
    );

    if (!agent) {
      return res.status(404).json({
        success: false,
        message: "Agent not found",
      });
    }

    const data = agent.toObject();

    // ✅ Handle missing bank details
    if (!data.bankDetails || Object.keys(data.bankDetails).length === 0) {
      data.bankDetails = null;
    }

    // ✅ Add helper flag (very useful for frontend)
    data.hasBankDetails = !!data.bankDetails?.accountNumber;

    res.json({
      success: true,
      agent: data,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to fetch agent profile",
    });
  }
};

// ASSIGN SALES LOCATION
export const assignSalesLocation = async (req, res) => {
  try {
    const { agentId, pincodes, state } = req.body;

    // Optional, but text when it is there: anything else failed at the
    // database and answered 500
    if (req.body.city !== undefined && req.body.city !== null && typeof req.body.city !== "string") {
      return res.status(400).json({
        success: false,
        message: "City must be text",
      });
    }

    const city = typeof req.body.city === "string" ? req.body.city.trim().slice(0, 80) : undefined;

    // Checked by type as well: a pincode list sent as text, or a state that
    // is not text, used to throw further down and answer 500
    if (
      typeof agentId !== "string" ||
      !agentId.trim() ||
      !Array.isArray(pincodes) ||
      typeof state !== "string" ||
      !state.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "agentId, state and a list of pincodes are required",
      });
    }

    // ✅ Check Agent exists
    const cleanAgentId = agentId.trim();
    const cleanState = normalizeSalesState(state);
    const cleanPincodes = [...new Set(pincodes.map((pin) => typeof pin === "string" ? normalizePincode(pin) : pin))];
    const agent = await Agent.findOne({ agentId: cleanAgentId }).select("+warehouseId");
    if (!agent) {
      return res.status(404).json({
        success: false,
        message: "Agent not found",
      });
    }
    if (isTeam(agent.warehouseId) && req.user.role !== "ADMIN") {
      return res.status(403).json({ success: false, message: "Only Admin can assign locations to team agents." });
    }

    // ✅ Validate pincodes
    // Text of six digits each: a list inside the list also read as "six
    // digits" to the pattern, and then failed at the database with a 500
    const invalidPins = cleanPincodes.filter(
      (pin) => typeof pin !== "string" || !/^[0-9]{6}$/.test(pin),
    );

    if (invalidPins.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Invalid pincodes: ${invalidPins.map((pin) => String(pin).slice(0, 12)).slice(0, 10).join(", ")}`,
      });
    }

    const update = {
      agentId: cleanAgentId,
      pincodes: cleanPincodes,
      state: cleanState,
      city,
      assignedBy: req.user._id,
      assignedByModel: req.user.role === "ADMIN" ? "Admin" : "Employee",
    };

    /* Location prices, per product and store type, for this territory.
       Only touched when the request carries the field, so a save from a
       screen that does not know about pricing keeps what was set before. */
    if (req.body.priceOverrides !== undefined) {
      const parsed = parsePriceOverrides(req.body.priceOverrides);

      if (parsed.error) {
        return res.status(400).json({ success: false, message: parsed.error });
      }

      update.priceOverrides = parsed.entries;
    }

    const filter = { agentId: cleanAgentId, state: cleanState };
    const persist = session => AgentSalesLocation.findOneAndUpdate(filter, update, { new: true, upsert: true, session });
    const location = update.priceOverrides === undefined ? await persist(null)
      : await mongoose.connection.transaction(async session => {
        const old = await AgentSalesLocation.findOne(filter).session(session).lean();
        const sent = new Map((req.body.priceOverrides || []).map(row => [String(row.productId), row]));
        const ids = update.priceOverrides.map(entry => entry.productId);
        const affected = [...new Set([...ids, ...(old?.priceOverrides || []).map(row => String(row.productId))])];
        const known = await Product.find({ _id: { $in: affected } }).select("uom packetsPerChain packetToChainConvertedAt").session(session).lean();
        const byId = new Map(known.map(product => [String(product._id), product]));
        const previousIds = new Set((old?.priceOverrides || []).map(row => String(row.productId)));
        if (ids.some(id => !byId.has(id) && !previousIds.has(id))) throw Object.assign(new Error("One of the priced products no longer exists"), { status: 400 });
        const stale = () => { throw Object.assign(new Error("A product unit or a territory price changed. Refresh location pricing before saving."), { status: 409 }); };
        update.priceOverrides = update.priceOverrides.filter(row => byId.has(row.productId));
        const incomingIds = new Set(ids);
        for (const product of known) {
          if (!product.packetToChainConvertedAt) continue;
          if (req.body.previousLocationUpdatedAt !== (old?.updatedAt?.toISOString() ?? null)) stale();
          const entry = sent.get(String(product._id));
          if (incomingIds.has(String(product._id)) && (entry?.uom !== product.uom || entry.packetsPerChain !== product.packetsPerChain)) stale();
        }
        // Serialize both insertion and removal of overrides with conversion.
        if (known.length) await Product.updateMany({ _id: { $in: known.map(product => product._id) } },
          { $inc: { catalogueWriteVersion: 1 } }, { session, timestamps: false });
        const saved = await persist(session);
        const signature = rows => JSON.stringify((rows || []).map(row => [
          String(row.productId), ...Object.values(TIER_FIELDS).map(field => row[field] ?? null),
        ]).sort((x, y) => x[0].localeCompare(y[0])));
        if (signature(old?.priceOverrides) !== signature(saved.priceOverrides)) {
          await notifyAgentRates("Your assigned rates for " + cleanState + " have changed. Open your catalogue to review them.", session, cleanAgentId);
        }
        return saved;
      });

    return res.status(200).json({
      success: true,
      message: "Sales location assigned successfully",
      data: location,
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error("ASSIGN LOCATION ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

// Agent Dashboard

export const agentDashboard = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const agentId = req.user.agentId; // ✅ FROM TOKEN
  try {
    const { period } = req.query;
    if (period !== undefined) {
      if (!agentDashboardPeriods.includes(period)) return res.status(400).json({ success: false, message: "Choose a daily, weekly or monthly dashboard." });
      const window = agentDashboardWindow(period);
      const data = await getAgentDashboard({ agentId, from: window.from, to: window.to, window });
      return res.json({ success: true, data });
    }
    const { from, to } = req.query;

    // ✅ DEFAULT (1 MONTH before the end date). This used today's date with
    // the end date's month, which was wrong whenever "to" was given, and on
    // the 29th–31st rolled forward (30 March − 1 month = 2 March).
    const endDate = to ? new Date(to) : new Date();
    const startDate = from ? new Date(from) : oneMonthBefore(endDate);

    if (Number.isNaN(endDate.getTime()) || Number.isNaN(startDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: "from and to must be valid dates",
      });
    }

    const months = (endDate.getUTCFullYear() - startDate.getUTCFullYear()) * 12
      + endDate.getUTCMonth() - startDate.getUTCMonth();
    if (startDate > endDate || months >= 120) {
      return res.status(400).json({ success: false, message: "Choose a dashboard date range shorter than 10 years." });
    }

    const data = await getAgentDashboard({
      agentId,
      from: startDate,
      to: endDate,
    });

    // console.log("FROM:", startDate);
    // console.log("TO:", endDate);
    // console.log("AGENT:", agentId);

    res.json({
      success: true,
      data,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      message: "Dashboard error",
    });
  }
};

// Cache the shared period snapshot, never a particular agent's personal rank.
const LEADERBOARD_TTL_MS = 30_000;
let mobileLeaderboard;
function getMobileLeaderboard(now) {
  if (mobileLeaderboard && now.getTime() < mobileLeaderboard.expiresAt) return mobileLeaderboard.result;
  const range = leaderboardRange(undefined, undefined, now);
  const entry = { expiresAt: Infinity, result: getLeaderboard({ from: range.start, to: range.end, limit: Infinity })
    .then(rows => ({ rows, from: range.start.toISOString(), to: range.end.toISOString() })) };
  mobileLeaderboard = entry;
  void entry.result.then(() => { entry.expiresAt = Date.now() + LEADERBOARD_TTL_MS; }, () => { if (mobileLeaderboard === entry) mobileLeaderboard = undefined; });
  return entry.result;
}

export const leaderboard = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const { from, to, limit, metric = "INCENTIVE" } = req.query;
    if (!LEADERBOARD_METRICS.includes(metric) || (limit !== undefined && (typeof limit !== "string" || !/^[1-9]\d*$/.test(limit) || !Number.isSafeInteger(Number(limit))))) {
      return res.status(400).json({ success: false, message: "Choose a valid ranking and positive whole-number limit" });
    }
    const safeLimit = Math.min(Number(limit) || 10, 100);
    const range = leaderboardRange(from, to);
    const snapshot = req.query.view === "mobile" && from === undefined && to === undefined
      ? await getMobileLeaderboard(range.end)
      : { rows: await getLeaderboard({ from: range.start, to: range.end, limit: Infinity }), from: range.start.toISOString(), to: range.end.toISOString() };
    const ranked = rankLeaderboard(snapshot.rows, metric, Infinity);
    const mine = ranked.findIndex(row => row.agentId === req.user?.agentId);
    const visible = ranked.filter(row => row.rank !== null);
    const me = mine >= 0 ? ranked[mine] : null;
    const nextAbove = metric === "INCENTIVE"
      ? (me ? visible.findLast(row => row.earnedAmount > me.earnedAmount) || null : null)
      : (mine > 0 ? ranked[mine - 1] : null);
    res.json({ success: true, data: visible.slice(0, safeLimit), metric, rankedAgents: visible.length,
      totalAgents: ranked.length, myStanding: mine >= 0 ? ranked[mine] : null,
      nextAbove,
      period: { from: snapshot.from, to: snapshot.to }, cacheSeconds: LEADERBOARD_TTL_MS / 1000 });
  } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ success: false, message: err.status ? err.message : "Leaderboard error" });
  }
};

/**
 * LIST ASSIGNED SALES LOCATIONS (Admin / Employee with canAssignLocations)
 *
 * Added because assignSalesLocation upserts on (agentId, state): saving
 * replaces that agent's whole pincode list for the state. Without a way to
 * read the current assignment first, the admin panel was overwriting
 * coverage blind.
 *
 * Optional ?agentId= narrows it to one agent.
 */
export const getSalesLocations = async (req, res) => {
  try {
    const { agentId } = req.query;

    const filter = agentId ? { agentId: String(agentId).trim() } : {};

    const locations = await AgentSalesLocation.find(filter).sort({
      agentId: 1,
      state: 1,
    });

    return res.json({
      success: true,
      count: locations.length,
      locations,
    });
  } catch (error) {
    console.error("GET SALES LOCATIONS ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch sales locations",
    });
  }
};
