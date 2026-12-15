import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import Agent from "../models/Agent.js";
import Employee from "../models/Employee.js";
import Warehouse from "../models/Warehouse.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import { sendPasswordResetMail } from "../utils/email.js";
import { frontendBaseUrl } from "../utils/frontendUrl.js";
import { agentMaySignIn } from "../utils/agentAccess.js";
import { revokeSession } from "../utils/sessionRevocation.js";
import { AgentDutyLogin } from "../models/AgentDuty.js";
import { dateKeyOf } from "../utils/salesTarget.js";

const signAgentSession = (agent) => jwt.sign({
  id: agent._id, agentId: agent.agentId, role: agent.role, sessionVersion: agent.sessionVersion || 0,
}, process.env.JWT_SECRET, { expiresIn: "30d", jwtid: crypto.randomUUID() });

// Generate link for the Password

export const setPassword = async (req, res) => {
  try {
    const { token, password } = req.body;

    /* 🔥 FIX: token went into the query exactly as sent. Sending an object
       such as {"$ne": null} instead of a string matched ANY agent holding a
       live link — including one generated moments earlier by requesting
       "forgot password" for someone else's agent ID — and set that agent's
       password. Only a plain string is accepted now. */
    if (typeof token !== "string" || !token || typeof password !== "string") {
      return res.status(400).json({
        success: false,
        message: "Invalid or expired token",
      });
    }

    if (!STRONG_PASSWORD_REGEX.test(password)) {
      return res.status(400).json({
        success: false,
        message:
          "Password must be at least 6 characters long and contain letters and numbers",
      });
    }
    if (bcrypt.truncates(password)) {
      return res.status(400).json({ success: false, message: "Password must be at most 72 bytes." });
    }

    /* Only the hash of the token is stored. Matching the raw token as well
       used to be here so that links mailed out before hashing was
       introduced kept working; every link lives fifteen minutes, so none of
       those can still be valid. Leaving it in undid the hashing: the value
       sitting in the database would itself be accepted as a token, which is
       precisely what storing a hash is meant to prevent. */
    const agent = await Agent.findOne({
      passwordResetToken: hashResetToken(token),
      passwordResetExpires: { $gt: Date.now() },
    });

    if (!agent) {
      return res.status(400).json({
        success: false,
        message: "Invalid or expired token",
      });
    }

    const changed = await Agent.findOneAndUpdate(
      { _id: agent._id, passwordResetToken: hashResetToken(token), passwordResetExpires: { $gt: Date.now() } },
      { $set: { password: await bcrypt.hash(password, 10), passwordChangedAt: new Date() },
        $unset: { passwordResetToken: "", passwordResetExpires: "" }, $inc: { sessionVersion: 1 } },
      { new: true },
    );
    if (!changed) return res.status(400).json({ success: false, message: "Invalid or expired token" });
    res.json({
      success: true,
      message: "Password set successfully",
    });
  } catch (error) {
    res.status(500).json({ success: false });
  }
};

// Agent Login JWT Authorization

export const agentLogin = async (req, res) => {
  try {
    const { agentId, password } = req.body;

    // Strings only: an object here would be read as a query operator
    if (
      typeof agentId !== "string" ||
      typeof password !== "string" ||
      !agentId.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: "Agent ID and password are required",
      });
    }

    // Agent IDs are issued in capitals (BS2026-001); forgive the case typed
    const agent = await Agent.findOne({
      agentId: agentId.trim().toUpperCase(),
    }).select("password agentId role sessionVersion accessStatus status +warehouseId").lean();

    const dummyHash = "$2b$10$T73UknC5svP/XseMHtJ6CO4OhRvgUy9IhDJevHMjH3giH1L2uTIWG";
    const isMatch = await bcrypt.compare(password, agent?.password || dummyHash);
    if (!agent?.password || !isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials. If you haven't set a password, use your approval email or Forgot password.",
      });
    }

    if (!agentMaySignIn(agent)) {
      return res.status(403).json({
        success: false,
        message: "Agent access is not active. Please contact the office.",
      });
    }

    const token = signAgentSession(agent);
    if (req.body.client === "agent-app") {
      const at = new Date();
      const day = { agentId: agent.agentId, warehouseId: agent.warehouseId ?? null, date: dateKeyOf(at) };
      const update = { $min: { firstAt: at }, $max: { lastAt: at }, $setOnInsert: { expiresAt: new Date(+at + 365 * 86_400_000) } };
      void AgentDutyLogin.updateOne(day, update, { upsert: true })
        .catch(error => error.code === 11000 ? AgentDutyLogin.updateOne(day, update) : Promise.reject(error))
        .catch(() => console.warn("Agent attendance login could not be recorded"));
    }

    res.json({
      success: true,
      token,
    });
  } catch (error) {
    res.status(500).json({ success: false });
  }
};

/* CHANGE PASSWORD (AGENT)
   Other devices signed in with the old password are signed out, and this
   one gets a fresh login token to carry on with. Before, a changed password
   left every existing session working for up to 30 days, so changing it
   after a phone was lost protected nothing. */
export const changePassword = async (req, res) => {
  try {
    const { oldPassword, newPassword, confirmPassword } = req.body || {};

    // 1️⃣ Required fields check (text only: anything else used to reach
    // bcrypt, throw, and answer 500)
    if (
      typeof oldPassword !== "string" ||
      typeof newPassword !== "string" ||
      typeof confirmPassword !== "string" ||
      !oldPassword ||
      !newPassword ||
      !confirmPassword
    ) {
      return res.status(400).json({
        success: false,
        message: "Old password, new password and confirm password are required",
      });
    }

    // 2️⃣ Confirm password match
    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "New password and confirm password do not match",
      });
    }

    // 3️⃣ Strong password validation
    // Minimum 6 characters, at least 1 letter and 1 number
    const strongPasswordRegex = /^(?=.*[A-Za-z])(?=.*\d).{6,}$/;

    if (!strongPasswordRegex.test(newPassword)) {
      return res.status(400).json({
        success: false,
        message:
          "Password must be at least 6 characters long and contain letters and numbers",
      });
    }
    if (bcrypt.truncates(newPassword)) {
      return res.status(400).json({ success: false, message: "Password must be at most 72 bytes." });
    }

    // req.user.id comes from JWT (protect middleware)
    const agent = await Agent.findById(req.user.id);

    if (!agent) {
      return res.status(404).json({
        success: false,
        message: "Agent not found",
      });
    }

    // Approved but the set-password link was never used: nothing to compare
    if (!agent.password) {
      return res.status(400).json({
        success: false,
        message:
          "No password has been set on this account yet. Use Forgot password to choose one.",
      });
    }

    // 4️⃣ Old password check
    const isMatch = await bcrypt.compare(oldPassword, agent.password);

    /* 400, not 401. The agent app and the web panel both treat any 401 as
       "your session has ended" and sign the user out, so a mistyped current
       password used to throw the agent out of the app. */
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: "Old password is incorrect",
      });
    }

    // 5️⃣ Prevent using same password again
    const isSamePassword = await bcrypt.compare(newPassword, agent.password);

    if (isSamePassword) {
      return res.status(400).json({
        success: false,
        message: "New password cannot be the same as old password",
      });
    }

    // Compare credential fields atomically; revoke even sessions issued in
    // the same second and cancel outstanding reset links.
    const changed = await Agent.findOneAndUpdate(
      { _id: agent._id, password: agent.password, ...((agent.sessionVersion || 0) === 0 ? { sessionVersion: { $in: [null, 0] } } : { sessionVersion: agent.sessionVersion }) },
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

    const token = signAgentSession(changed);

    return res.json({
      success: true,
      message: "Password changed successfully",
      token,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Failed to change password",
    });
  }
};

// LOGOUT (Agent / Admin)
export const logout = async (req, res) => {
  try {
    if (req.user.role === "AGENT") await revokeSession(Agent, req.user, req.authToken);
    return res.json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Logout failed",
    });
  }
};

// EMPLOYEE LOGIN
export const employeeLogin = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const { employeeId, password } = req.body;

    if (
      typeof employeeId !== "string" ||
      typeof password !== "string" ||
      !employeeId.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: "Employee ID and password are required",
      });
    }

    const employee = await Employee.findOne({
      employeeId: employeeId.trim().toUpperCase(),
    }).select("+sessionVersion");

    const dummyHash = "$2b$10$T73UknC5svP/XseMHtJ6CO4OhRvgUy9IhDJevHMjH3giH1L2uTIWG";
    const isMatch = await bcrypt.compare(password, employee?.password || dummyHash);
    if (!employee || !isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    if (employee.status === "INACTIVE") {
      return res.status(403).json({
        success: false,
        message: "Your account has been deactivated",
      });
    }

    if (employee.status !== "ACTIVE") {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    const sessionVersion = employee.sessionVersion || 0;
    const updated = await Employee.updateOne({ _id: employee._id, status: "ACTIVE", password: employee.password,
      sessionVersion: sessionVersion || { $in: [null, 0] } }, { $set: { isOnline: true } });
    if (!updated.matchedCount) return res.status(401).json({ success: false, message: "Account access changed. Please sign in again." });

    const team = await Warehouse.findOne({ teamLeader: employee._id, status: "ACTIVE" }).select("warehouseId -_id").lean();
    const token = jwt.sign(
      {
        id: employee._id,
        role: employee.role,
        employeeId: employee.employeeId,
        name: employee.name,
        sessionVersion,
        permissions: employee.permissions, // 🔥 important
      },
      process.env.JWT_SECRET,
      { expiresIn: "30d", jwtid: crypto.randomUUID() },
    );

    return res.json({
      success: true,
      message: "Login successful",
      token,
      teamWorkspaceId: team?.warehouseId ?? null,
    });
  } catch (error) {
    console.error("EMPLOYEE LOGIN ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Login failed",
    });
  }
};

// EMPLOYEE LOGOUT
export const employeeLogout = async (req, res) => {
  try {
    const result = await revokeSession(Employee, req.user, req.authToken, { isOnline: false });
    if (!result.matchedCount) {
      return res.status(404).json({
        success: false,
        message: "Employee not found",
      });
    }

    return res.json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error) {
    console.error("EMPLOYEE LOGOUT ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Logout failed",
    });
  }
};

/* =====================================================================
   FORGOT / RESET PASSWORD (AGENT + DELIVERY PARTNER)
   Flow:
     1. POST forgot-password  -> email a one-time reset link (15 min)
     2. POST reset-password   -> verify token, set new password
   The raw token goes in the email; only its SHA-256 hash is stored.
   ===================================================================== */

const RESET_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes
const RESET_RESEND_COOLDOWN_MS = 60 * 1000; // 1 minute between emails
const STRONG_PASSWORD_REGEX = /^(?=.*[A-Za-z])(?=.*\d).{6,}$/;

const hashResetToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

// Generic response so callers cannot enumerate accounts
const GENERIC_FORGOT_MESSAGE =
  "If an account matching those details exists, a password reset link has been sent to the registered email.";

/**
 * Shared implementation for both roles.
 * @param {object} opts
 * @param {import("mongoose").Document|null} opts.user  matched account (or null)
 * @param {string} opts.roleLabel  "Agent" | "Delivery Partner"
 * @param {string} opts.resetPath  frontend path that hosts the reset form
 */
const issuePasswordReset = async ({ user, roleLabel, resetPath }, res) => {
  // Unknown account -> still respond 200 (no enumeration)
  if (!user) {
    return res.json({ success: true, message: GENERIC_FORGOT_MESSAGE });
  }

  // Account exists but has no email we can send to
  if (!user.email) {
    return res.status(400).json({
      success: false,
      message:
        "No email address is registered with this account. Please contact support to reset your password.",
    });
  }

  // Cooldown: a link was issued less than a minute ago, do not resend
  if (
    user.passwordResetExpires &&
    user.passwordResetExpires.getTime() - Date.now() >
      RESET_TOKEN_TTL_MS - RESET_RESEND_COOLDOWN_MS
  ) {
    return res.json({ success: true, message: GENERIC_FORGOT_MESSAGE });
  }

  const rawToken = crypto.randomBytes(32).toString("hex");

  user.passwordResetToken = hashResetToken(rawToken);
  user.passwordResetExpires = new Date(Date.now() + RESET_TOKEN_TTL_MS);
  await user.save();

  const link = `${frontendBaseUrl()}${resetPath}?token=${rawToken}`;

  try {
    await sendPasswordResetMail({
      name: user.name,
      email: user.email,
      link,
      roleLabel,
    });
  } catch (mailError) {
    // Roll back so the user can retry immediately
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    await user.save();
    console.error("PASSWORD RESET MAIL ERROR:", mailError);
    return res.status(500).json({
      success: false,
      message: "Failed to send reset email. Please try again.",
    });
  }

  return res.json({ success: true, message: GENERIC_FORGOT_MESSAGE });
};

/**
 * Shared reset implementation for both roles.
 * @param {import("mongoose").Model} Model
 */
const applyPasswordReset = async (Model, req, res) => {
  const { token, password, confirmPassword } = req.body;

  if (typeof token !== "string" || !token || typeof password !== "string" || !password) {
    return res.status(400).json({
      success: false,
      message: "Token and new password are required",
    });
  }

  if (confirmPassword !== undefined && password !== confirmPassword) {
    return res.status(400).json({
      success: false,
      message: "New password and confirm password do not match",
    });
  }

  if (!STRONG_PASSWORD_REGEX.test(password)) {
    return res.status(400).json({
      success: false,
      message:
        "Password must be at least 6 characters long and contain letters and numbers",
    });
  }
  if (bcrypt.truncates(password)) {
    return res.status(400).json({ success: false, message: "Password must be at most 72 bytes." });
  }

  const user = await Model.findOne({
    passwordResetToken: hashResetToken(String(token)),
    passwordResetExpires: { $gt: Date.now() },
  });

  if (!user) {
    return res.status(400).json({
      success: false,
      message: "Invalid or expired reset link. Please request a new one.",
    });
  }

  if (user.password && (await bcrypt.compare(password, user.password))) {
    return res.status(400).json({
      success: false,
      message: "New password cannot be the same as your old password",
    });
  }

  // Consume the token and change credentials in one conditional write.
  const changed = await Model.findOneAndUpdate(
    { _id: user._id, passwordResetToken: hashResetToken(token), passwordResetExpires: { $gt: Date.now() } },
    { $set: { password: await bcrypt.hash(password, 10), passwordChangedAt: new Date() },
      $unset: { passwordResetToken: "", passwordResetExpires: "" }, $inc: { sessionVersion: 1 } },
    { new: true },
  );
  if (!changed) return res.status(400).json({ success: false, message: "Invalid or expired reset link. Please request a new one." });

  return res.json({
    success: true,
    message: "Password reset successfully. You can now log in.",
  });
};

// POST /auth/agent/forgot-password   body: { agentId } or { email }
export const agentForgotPassword = async (req, res) => {
  try {
    const { agentId, email } = req.body;

    if (!agentId && !email) {
      return res.status(400).json({
        success: false,
        message: "Agent ID or registered email is required",
      });
    }

    const query = agentId
      ? { agentId: String(agentId).trim().toUpperCase() }
      : { email: String(email).trim().toLowerCase() };

    /* Agent emails were saved exactly as typed, so "Ravi@Gmail.com" never
       matched the lower-cased lookup and that agent could not reset by
       email. The collation compares without regard to case. */
    const agent = await Agent.findOne(query).collation({
      locale: "en",
      strength: 2,
    });

    // Only approved agents have a password to reset
    if (agent && agent.status !== "APPROVED") {
      return res.status(403).json({
        success: false,
        message:
          "Your account is not approved yet. Password reset is available only after approval.",
      });
    }

    return await issuePasswordReset(
      { user: agent, roleLabel: "Agent", resetPath: "/agent-reset-password" },
      res,
    );
  } catch (error) {
    console.error("AGENT FORGOT PASSWORD ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to process password reset request",
    });
  }
};

// POST /auth/agent/reset-password   body: { token, password, confirmPassword }
export const agentResetPassword = async (req, res) => {
  try {
    return await applyPasswordReset(Agent, req, res);
  } catch (error) {
    console.error("AGENT RESET PASSWORD ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to reset password",
    });
  }
};

// POST /auth/delivery-partner/forgot-password   body: { phone }
export const deliveryPartnerForgotPassword = async (req, res) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({
        success: false,
        message: "Registered phone number is required",
      });
    }

    const partner = await DeliveryPartner.findOne({
      phone: String(phone).trim(),
    });

    if (partner && partner.status !== "ACTIVE") {
      return res.status(403).json({
        success: false,
        message:
          "Your account is not active. Password reset is available only for approved accounts.",
      });
    }

    return await issuePasswordReset(
      {
        user: partner,
        roleLabel: "Delivery Partner",
        resetPath: "/delivery-reset-password",
      },
      res,
    );
  } catch (error) {
    console.error("DELIVERY PARTNER FORGOT PASSWORD ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to process password reset request",
    });
  }
};

// POST /auth/delivery-partner/reset-password   body: { token, password, confirmPassword }
export const deliveryPartnerResetPassword = async (req, res) => {
  try {
    return await applyPasswordReset(DeliveryPartner, req, res);
  } catch (error) {
    console.error("DELIVERY PARTNER RESET PASSWORD ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to reset password",
    });
  }
};
