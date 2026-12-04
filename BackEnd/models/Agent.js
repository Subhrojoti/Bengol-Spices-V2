import mongoose from "mongoose";
import { revokedSessionField } from "../utils/sessionRevocation.js";

const agentSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },

    email: {
      type: String,
      required: true,
      unique: true,
    },

    phone: {
      type: String,
      required: true,
      // 🔥 FIX: this had no uniqueness constraint at all, unlike
      // DeliveryPartner.phone. Two different agent applications could
      // share the exact same phone number with nothing to stop it.
      unique: true,
      trim: true,
    },

    documents: {
      aadhaar: {
        type: String,
        required: true,
      },
      pan: {
        type: String,
        required: true,
      },
      photo: {
        type: String,
        required: true,
      },
    },

    // ✅ OLD FIELD (KEEP - DO NOT REMOVE)
    address: {
      type: String,
    },

    // ✅ NEW STRUCTURED ADDRESS
    addressDetails: {
      state: {
        type: String,
        uppercase: true,
        trim: true,
      },
      city: {
        type: String,
        trim: true,
      },
      street: {
        type: String,
        trim: true,
      },
      pincode: {
        type: String,
        match: /^[0-9]{6}$/,
      },
    },

    agentId: {
      type: String,
      unique: true,
      sparse: true,
    },

    password: {
      type: String,
    },

    passwordResetToken: String,
    passwordResetExpires: Date,
    // Logins issued before this moment are no longer accepted
    passwordChangedAt: Date,
    accessStatus: {
      type: String,
      enum: ["ACTIVE", "BLOCKED", "DEACTIVATED", "DELETED"],
      default: "ACTIVE",
    },
    sessionVersion: { type: Number, default: 0 },
    revokedSessions: revokedSessionField,
    managementVersion: { type: Number, default: 0 },
    warehouseId: { type: String, index: true, select: false },
    warehouseRevision: { type: Number, default: 0, select: false },
    accessChangedAt: Date,
    accessReason: String,
    rejectionReason: String,
    applicationVersion: { type: Number, default: 1 },
    applicationHistory: [{
      _id: false,
      version: Number,
      submittedAt: Date,
      decidedAt: Date,
      status: String,
      reason: String,
      name: String,
      email: String,
      phone: String,
      address: String,
      addressDetails: mongoose.Schema.Types.Mixed,
      documents: mongoose.Schema.Types.Mixed,
      bankDetails: mongoose.Schema.Types.Mixed,
      decidedBy: { id: String, role: String, name: String },
    }],
    applicationDecidedAt: Date,
    applicationSubmittedAt: Date,
    applicationDecidedBy: { id: String, role: String, name: String },

    status: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED"],
      default: "PENDING",
    },

    role: {
      type: String,
      default: "AGENT",
    },

    bankDetails: {
      accountHolderName: {
        type: String,
        trim: true,
      },
      accountNumber: {
        type: String,
        trim: true,
      },
      ifscCode: {
        type: String,
        uppercase: true,
        match: /^[A-Z]{4}0[A-Z0-9]{6}$/,
      },
      bankName: {
        type: String,
      },
    },
  },
  { timestamps: true },
);

export default mongoose.model("Agent", agentSchema);
