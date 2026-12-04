import mongoose from "mongoose";

const orderSchema = new mongoose.Schema(
  {
    /* =============================
       BASIC IDENTIFIERS
       ============================= */

    orderId: {
      type: String, // e.g. ORD2026-0001
      required: true,
      unique: true,
      index: true,
    },

    consumerId: {
      type: String, // e.g. CS2026-0001 (Store)
      required: true,
      index: true,
    },

    store: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Store",
    },

    agentId: {
      type: String, // e.g. BS2026-001
      required: true,
      index: true,
    },

    /* The agent app's own reference for one press of "Place Order". When
       the reply to that press is lost on the way back (a weak signal, this
       server restarting) the app asks again with the same reference and is
       answered with the order it has already placed, not a second one.
       Absent on orders placed from anywhere that sends none. */
    clientRequestId: {
      type: String,
    },
    clientRequestHash: { type: String, select: false },
    // Explicit opt-in for new drafts; legacy issued invoices are never edited.
    invoicePolicy: { type: String, enum: ["ON_CONFIRMATION"] },
    warehouseId: { type: String, immutable: true },
    pricingStoreType: String,
    pricingStoreTypeVersion: Number,
    revision: { type: Number, default: 0 },

    /* =============================
       PRODUCTS ORDERED
       ============================= */

    products: [
      {
        productId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Product",
        },
        sku: String,
        packetsPerChain: Number,
        name: {
          type: String,
          required: true,
        },

        quantity: {
          type: Number,
          required: true,
          min: 1,
        },

        unitPrice: {
          type: Number,
          required: true,
          min: 0,
        },

        uom: {
          type: String,
          required: true,
        },

        totalPrice: {
          type: Number,
          required: true,
          min: 0,
        },

        gstPercentage: {
          type: Number,
          default: 0,
        },

        image: {
          type: String,
        },
      },
    ],

    /* =============================
       PAYMENT DETAILS
       ============================= */

    totalAmount: {
      type: Number,
      required: true,
      min: 1,
    },

    paidAmount: {
      type: Number,
      required: true,
      min: 0,
    },

    dueAmount: {
      type: Number,
      required: true,
      min: 0,
    },

    paymentMode: {
      type: String,
      enum: ["CASH", "ONLINE", "MIXED", "QR"],
      required: true,
    },

    dueDate: {
      type: Date,
      required: function () { return this.creditPolicy?.basis !== "DELIVERY"; },
    },
    creditPolicy: {
      version: Number,
      basis: { type: String, enum: ["DELIVERY"] },
      days: Number,
      startedAt: Date,
    },
    dueDateExtensions: [{ previousDueDate: Date, dueDate: Date, reason: String, at: Date, by: { id: String, role: String, name: String } }],
    assignmentHistory: [{ partnerId: { type: mongoose.Schema.Types.ObjectId, ref: "DeliveryPartner" }, previousPartnerId: { type: mongoose.Schema.Types.ObjectId, ref: "DeliveryPartner" }, partnerName: String, at: Date, mode: { type: String, enum: ["AUTO", "MANUAL"] }, by: { id: String, role: String, name: String } }],

    /* =============================
       ORDER STATUS
       ============================= */

    status: {
      type: String,
      enum: [
        "PLACED",
        "CONFIRMED",
        "ASSIGNED",
        "SHIPPED",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
        "CANCELLED",
      ],
      default: "PLACED",
    },

    /* =============================
       Order History 
       =========================== */

    statusHistory: [
      {
        status: {
          type: String,
          enum: [
            "PLACED",
            "CONFIRMED",
            "ASSIGNED",
            "SHIPPED",
            "OUT_FOR_DELIVERY",
            "DELIVERED",
            "CANCELLED",
          ],
        },
        changedAt: {
          type: Date,
          default: Date.now,
        },
        changedBy: {
          id: {
            type: String,
            //future-proofing for multiple user types (agentId, employeeId, deliveryPartnerId)
            // role: String,
            // name: String,
          },
          role: {
            type: String,
            enum: ["AGENT", "ADMIN", "EMPLOYEE", "DELIVERY_PARTNER"],
          },
        },
      },
    ],

    cancellation: {
      reason: {
        type: String,
      },
      cancelledAt: {
        type: Date,
      },
      cancelledBy: {
        id: String,
        name: String, // ✅ NEW FIELD
        role: {
          type: String,
          enum: ["ADMIN", "EMPLOYEE"],
        },
      },
    },
    paymentStatus: {
      type: String,
      enum: ["PENDING", "COMPLETED"],
      default: "PENDING",
    },

    /* =============================
       LOCATION (COORDINATES)
       ============================= */

    orderLocation: {
      latitude: {
        type: Number,
        required: true,
      },
      longitude: {
        type: Number,
        required: true,
      },
    },

    /* =============================
       DELIVERY ADDRESS SNAPSHOT
       (NEW — SAFE ADDITION)
       ============================= */

    deliveryAddress: {
      gstNumber: String,
      storeName: {
        type: String,
        required: true,
        trim: true,
      },
      ownerName: {
        type: String,
        required: true,
        trim: true,
      },
      phone: {
        type: String,
        required: true,
        trim: true,
      },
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

    /* =============================
       SHIPMENT DETAILS
       ============================= */

    shipment: {
      provider: {
        type: String,
      },

      awb: {
        type: String,
      },

      trackingUrl: {
        type: String,
      },

      status: {
        type: String,
      },

      createdAt: {
        type: Date,
      },
    },

    /* =============================
       DELIVERY PARTNER DETAILS
       ============================= */

    delivery: {
      partnerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "DeliveryPartner",
      },

      assignedBy: {
        type: String, // employeeId
      },

      assignedAt: {
        type: Date,
      },

      // When the partner confirmed the handover with the store's code
      deliveredAt: {
        type: Date,
      },

      // Wrong delivery codes in a row; five locks confirmation for a while,
      // so the 6-digit code cannot simply be guessed
      codeAttempts: {
        type: Number,
        default: 0,
      },

      codeLockedUntil: {
        type: Date,
      },

      /* The partner's open report that this delivery could not be made.
         The order stays where it was (the partner still has the goods);
         this is what tells the office to decide: ask them to try again,
         give it to someone else, or cancel. Removed when that is decided,
         or when the order is delivered after all. Every report is also
         kept in the delivery trail (models/DeliveryEvent). */
      couldNotDeliver: {
        reason: { type: String }, // a key of COULD_NOT_DELIVER_REASONS
        note: { type: String },
        at: { type: Date },
      },

      /* The office's permission to mark this one order delivered without
         the location check. A new partner starts without it. */
      locationWaiver: {
        at: { type: Date },
        by: {
          id: String,
          role: String,
          name: String,
        },
      },
    },

    deliveryOtp: {
      code: String,
      expiresAt: Date,
      verified: {
        type: Boolean,
        default: false,
      },
    },
  },
  {
    timestamps: true,
  },
);

/* =============================
   INDEXES (SAFE ADDITION)
   ============================= */

orderSchema.index({ "deliveryAddress.state": 1 });
orderSchema.index({ "deliveryAddress.pincode": 1 });
orderSchema.index({
  "orderLocation.latitude": 1,
  "orderLocation.longitude": 1,
});

/* The lists every panel opens all day. Without these each one reads the
   whole orders collection and sorts it in memory; that is unnoticeable with
   a few hundred orders and slow with tens of thousands.

     newest first                      admin order list, dashboards by year
     by status, newest first           active orders, "awaiting" counts
     one agent's, newest first         the agent app's order list
     one delivery partner's by status  the delivery app's job list
     unpaid, by due date               dues and overdue reports */
orderSchema.index({ createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ agentId: 1, createdAt: -1 });
orderSchema.index({ warehouseId: 1, createdAt: -1, _id: -1 });
orderSchema.index({ warehouseId: 1, status: 1, createdAt: -1 });
orderSchema.index({ "delivery.partnerId": 1, status: 1 });
orderSchema.index({ paymentStatus: 1, dueDate: 1 });

/* One order per reference, per agent. This is what turns away the second of
   two copies of the same request arriving at the same moment; only orders
   that carry a reference are in the index at all. */
orderSchema.index(
  { agentId: 1, clientRequestId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientRequestId: { $type: "string" } },
  },
);

export default mongoose.model("Order", orderSchema);
