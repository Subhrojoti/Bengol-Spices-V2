import Order from "../models/Order.js";
import Store from "../models/store.js";
import Product from "../models/Product.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import crypto from "crypto";
import mongoose from "mongoose";
import Agent from "../models/Agent.js";
import {
  sendAgentApprovalMail,
  sendAgentRejectionMail,
  sendDeliveryPartnerApprovalMail,
  sendDeliveryPartnerRejectionMail,
} from "../utils/email.js";
import { getAdminDashboard } from "../services/dashboard.service.js";
import { getAttention } from "../services/attention.service.js";
import { actorOf } from "../services/adminManagement.service.js";
import { getSalesOverview } from "../services/dashboardSales.service.js";
import { getDashboardActivity } from "../services/dashboardActivity.service.js";
import { dateKeyOf } from "../utils/salesTarget.js";

/* The status change is saved before the email goes out. When the email
   failed, the admin used to get an error for a change that had already
   happened, and retrying only said "already approved". The change now
   stands, and the answer says whether the email was sent. */
const trySendEmail = async (label, send) => {
  try {
    await send();
    return true;
  } catch (error) {
    console.error(`${label} EMAIL FAILED:`, error);
    return false;
  }
};

export const approveAgent = async (req, res) => {
  try {
    const { agentId } = req.params;

    const agent = await Agent.findOne({ agentId });

    if (!agent) {
      return res.status(404).json({
        success: false,
        message: "Agent not found",
      });
    }

    /* Approved but no password set yet (the email failed, or its link ran
       out): approving again sends a fresh set-password link. */
    const resending = agent.status === "APPROVED";
    if ((!resending && agent.status !== "PENDING") || (agent.accessStatus || "ACTIVE") !== "ACTIVE") {
      return res.status(409).json({ success: false, message: "Only a pending application can be approved. Disabled accounts use Reactivate; rejected applicants must reapply." });
    }

    if (resending && agent.password) {
      return res.status(400).json({
        success: false,
        message: "Agent already approved",
      });
    }

    const token = crypto.randomBytes(32).toString("hex");

    agent.status = "APPROVED";
    // Only a hash is stored, as the forgot-password flow already does, so a
    // leaked database copy cannot be used to set this agent's password.
    // The plain token goes out in the email.
    agent.passwordResetToken = crypto
      .createHash("sha256")
      .update(token)
      .digest("hex");
    agent.passwordResetExpires = Date.now() + 15 * 60 * 1000;

    const approved = await Agent.findOneAndUpdate(
      { _id: agent._id, status: resending ? "APPROVED" : "PENDING", $or: [{ applicationVersion: agent.applicationVersion || 1 }, { applicationVersion: { $exists: false } }], accessStatus: { $in: [null, "ACTIVE"] }, ...(resending && { password: { $in: [null, ""] } }) },
      { $set: { status: "APPROVED", passwordResetToken: agent.passwordResetToken, passwordResetExpires: agent.passwordResetExpires, applicationDecidedAt: new Date(), applicationDecidedBy: actorOf(req.user) } },
      { new: true },
    );
    if (!approved) return res.status(409).json({ success: false, message: "The application changed. Refresh and review it again." });

    const emailSent = await trySendEmail("AGENT APPROVAL", () =>
      sendAgentApprovalMail({
        email: agent.email,
        agentId: agent.agentId,
        token,
      }),
    );

    res.json({
      success: true,
      emailSent,
      message: emailSent
        ? resending
          ? "A new password setup link has been emailed"
          : "Agent approved & email sent"
        : "Agent approved, but the password setup email could not be sent. Use Resend link to try again.",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Failed to approve agent" });
  }
};

// GET ALL AGENTS (ADMIN)
export const getAllAgents = async (req, res) => {
  try {
    const management = req.user.role === "ADMIN" || req.user.permissions?.canManageAgents === true;
    const agents = await Agent.find()
      .select(management ? "-passwordResetToken -passwordResetExpires" : "agentId name status")
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      success: true,
      count: agents.length,
      // Whether a password was ever set, so the panel can offer to resend
      // the setup link to an approved agent who never received or used it.
      // The hash itself is never sent.
      agents: agents.map(({ password, ...agent }) => ({
        ...agent,
        ...(management && { passwordSet: Boolean(password) }),
      })),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to fetch agents",
    });
  }
};

// REJECT AGENT (ADMIN)
export const rejectAgent = async (req, res) => {
  try {
    const { agentId } = req.params;

    const agent = await Agent.findOne({ agentId });

    if (!agent) {
      return res.status(404).json({
        success: false,
        message: "Agent not found",
      });
    }

    if (agent.status !== "PENDING") {
      return res.status(400).json({
        success: false,
        message: "Only pending applications can be rejected. Use account access actions for existing agents.",
      });
    }

    agent.status = "REJECTED";
    agent.passwordResetToken = undefined;
    agent.passwordResetExpires = undefined;

    const rejected = await Agent.findOneAndUpdate(
      { _id: agent._id, status: "PENDING", $or: [{ applicationVersion: agent.applicationVersion || 1 }, { applicationVersion: { $exists: false } }] },
      { $set: { status: "REJECTED", rejectionReason: (typeof req.body.reason === "string" && req.body.reason.trim().slice(0, 500)) || "Application rejected by the office", applicationDecidedAt: new Date(), applicationDecidedBy: actorOf(req.user) }, $unset: { passwordResetToken: "", passwordResetExpires: "" } },
      { new: true },
    );
    if (!rejected) return res.status(409).json({ success: false, message: "The application changed. Refresh and review it again." });

    // 📧 SEND REJECTION EMAIL
    const emailSent = await trySendEmail("AGENT REJECTION", () =>
      sendAgentRejectionMail({
        email: agent.email,
        agentId: agent.agentId,
      }),
    );

    return res.json({
      success: true,
      emailSent,
      message: emailSent
        ? "Agent rejected and email sent"
        : "Agent rejected, but the notification email could not be sent",
    });
  } catch (error) {
    console.error("REJECT AGENT ERROR:", error);

    res.status(500).json({
      success: false,
      message: "Failed to reject agent",
    });
  }
};

// GET DASHBOARD SUMMARY (ADMIN / EMPLOYEE with permission)
export const getDashboardSummary = async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const now = new Date();
    if (req.query.chartRange !== undefined) {
      const activity = await getDashboardActivity(req.query, null, now);
      return res.json({ success: true, activity });
    }
    const year = req?.query?.year
      ? parseInt(req.query.year)
      : Number(dateKeyOf(now).slice(0, 4));

    // 🔥 FIX: an invalid year query param (e.g. "abc") silently became
    // NaN here, which turns into an Invalid Date downstream in
    // getAdminDashboard's date-range queries instead of a clean error.
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({
        success: false,
        message: "Invalid year parameter",
      });
    }

    const [data, salesOverview, activity] = await Promise.all([
      getAdminDashboard({ year, now }), getSalesOverview(now), getDashboardActivity(undefined, null, now),
    ]);
    data.salesOverview = salesOverview;
    data.charts.activity = activity;

    res.json({
      success: true,
      data,
      meta: {
        year,
        generatedAt: now,
      },
    });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
    console.error("ADMIN DASHBOARD ERROR:", error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch admin dashboard",
    });
  }
};

// WHAT IS WAITING ON THE OFFICE (ADMIN / EMPLOYEE with dashboard access)
export const getAttentionSummary = async (req, res) => {
  try {
    const data = await getAttention(req.user);

    res.setHeader("Cache-Control", "no-store");
    res.json({
      success: true,
      data,
      meta: { generatedAt: new Date() },
    });
  } catch (error) {
    console.error("ATTENTION SUMMARY ERROR:", error);

    res.status(500).json({
      success: false,
      message: "Failed to load what needs attention",
    });
  }
};

// APPROVE DELIVERY PARTNER APPLICATION
export const approveDeliveryPartner = async (req, res) => {
  try {
    const { partnerId } = req.params; // ✅ FIXED

    // A malformed ID used to throw a cast error and answer 500
    const partner = mongoose.isValidObjectId(partnerId)
      ? await DeliveryPartner.findById(partnerId)
      : null;

    if (!partner) {
      return res.status(404).json({
        success: false,
        message: "Partner not found",
      });
    }

    if (partner.status === "ACTIVE") {
      return res.status(400).json({
        success: false,
        message: "Already approved",
      });
    }

    if (partner.status === "INACTIVE") {
      return res.status(409).json({ success: false, message: "Use Manage access to reactivate this delivery partner." });
    }
    const approved = await DeliveryPartner.updateOne({ _id: partner._id, status: partner.status }, { $set: { status: "ACTIVE" } });
    if (!approved.matchedCount) return res.status(409).json({ success: false, message: "This account's status changed. Refresh and try again." });

    // No email on file is not a failure: they sign in with their phone
    const emailSent = partner.email
      ? await trySendEmail("DELIVERY PARTNER APPROVAL", () =>
          sendDeliveryPartnerApprovalMail({
            name: partner.name,
            email: partner.email,
          }),
        )
      : null;

    return res.json({
      success: true,
      emailSent,
      message:
        emailSent === false
          ? "Delivery partner approved, but the notification email could not be sent"
          : "Delivery partner approved successfully",
    });
  } catch (error) {
    console.error("APPROVE DELIVERY PARTNER ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to approve delivery partner",
    });
  }
};

// REJECT DELIVERY PARTNER APPLICATION
export const rejectDeliveryPartner = async (req, res) => {
  try {
    const { partnerId } = req.params;

    const partner = mongoose.isValidObjectId(partnerId)
      ? await DeliveryPartner.findById(partnerId)
      : null;

    if (!partner) {
      return res.status(404).json({
        success: false,
        message: "Partner not found",
      });
    }

    if (partner.status === "REJECTED") {
      return res.status(400).json({
        success: false,
        message: "Already rejected",
      });
    }

    if (["ACTIVE", "INACTIVE"].includes(partner.status)) {
      return res.status(409).json({ success: false, message: "Use Manage access for existing delivery partner accounts." });
    }
    const rejected = await DeliveryPartner.updateOne({ _id: partner._id, status: partner.status }, { $set: { status: "REJECTED" } });
    if (!rejected.matchedCount) return res.status(409).json({ success: false, message: "This account's status changed. Refresh and try again." });

    // 📧 Send rejection mail
    const emailSent = partner.email
      ? await trySendEmail("DELIVERY PARTNER REJECTION", () =>
          sendDeliveryPartnerRejectionMail({
            name: partner.name,
            email: partner.email,
          }),
        )
      : null;

    return res.json({
      success: true,
      emailSent,
      message:
        emailSent === false
          ? "Partner rejected, but the notification email could not be sent"
          : "Partner rejected successfully",
    });
  } catch (error) {
    console.error("REJECT ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to reject",
    });
  }
};
