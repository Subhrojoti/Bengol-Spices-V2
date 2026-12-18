import mongoose from "mongoose";
import { revokedSessionField } from "../utils/sessionRevocation.js";

const deliveryPartnerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    phone: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
    },

    password: {
      type: String,
      required: true,
    },

    // Forgot-password flow (hashed token + expiry)
    passwordResetToken: String,
    passwordResetExpires: Date,
    // Logins issued before this moment are no longer accepted
    passwordChangedAt: Date,
    sessionVersion: { type: Number, default: 0 },
    revokedSessions: revokedSessionField,
    // Serializes new assignments against permanent test-account cleanup.
    activityVersion: { type: Number, default: 0, select: false },
    warehouseId: { type: String, index: true, select: false },
    warehouseRevision: { type: Number, default: 0, select: false },

    address: {
      state: {
        type: String,
        required: true,
        trim: true,
        uppercase: true,
      },
      city: {
        type: String,
        required: true,
        trim: true,
      },
      street: {
        type: String,
        required: true,
        trim: true,
      },
      pincode: {
        type: String,
        required: true,
        match: /^[0-9]{6}$/,
      },
    },

    documents: {
      idType: {
        type: String,
        enum: ["AADHAAR", "DRIVING_LICENSE"],
        required: true,
      },
      idNumber: {
        type: String,
        required: true,
      },
      documentUrl: {
        type: String,
        required: true,
      },
    },

    isOnline: {
      type: Boolean,
      default: false,
    },

    // 🔥 UPDATED STATUS FLOW
    status: {
      type: String,
      enum: ["PENDING", "ACTIVE", "REJECTED", "INACTIVE"],
      default: "PENDING",
    },

    role: {
      type: String,
      default: "DELIVERY_PARTNER",
    },

    bankDetails: {
      accountHolderName: String,
      accountNumber: String,
      ifscCode: {
        type: String,
        uppercase: true,
        match: /^[A-Z]{4}0[A-Z0-9]{6}$/,
      },
      bankName: String,
    },
  },
  { timestamps: true },
);

// Indexes
deliveryPartnerSchema.index({ "address.state": 1 });
deliveryPartnerSchema.index({ "address.pincode": 1 });
deliveryPartnerSchema.index({ isOnline: 1 });
deliveryPartnerSchema.index({ status: 1 });

export default mongoose.model("DeliveryPartner", deliveryPartnerSchema);
