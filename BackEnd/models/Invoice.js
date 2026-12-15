import mongoose from "mongoose";

const invoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: { type: String, unique: true },

    orderId: { type: String, index: true, unique: true },

    seller: {
      name: String,
      address: String,
      gstin: String,
    },

    buyer: {
      gstin: String,
      name: String,
      phone: String,
      address: String,
    },
    // Only invoices issued with the phone row should render it on download.
    showStorePhone: { type: Boolean, immutable: true },
    // Invoices issued before the inclusive-rate layout have no flag.
    showInclusiveRates: { type: Boolean, immutable: true },

    items: [
      {
        name: String,
        quantity: Number,
        unitPrice: Number,
        inclusiveUnitPrice: Number,
        uom: String,
        packetsPerChain: Number,
        hsn: String,
        gstRate: Number,
        gstAmount: Number,
        totalAmount: Number,
      },
    ],

    totalAmount: Number,
    totalGST: Number,
    paidAmount: Number,
    dueAmount: Number,

    status: {
      type: String,
      enum: ["PENDING", "PARTIAL", "PAID"],
      default: "PENDING",
    },

    payments: [
      {
        amount: Number,
        paymentRecordId: { type: mongoose.Schema.Types.ObjectId, ref: "Payment" },
        paymentId: String,
        method: String,
        date: { type: Date, default: Date.now },
      },
    ],

    pdfUrl: String, // 🔥 Cloudinary URL

    invoiceDate: { type: Date, default: Date.now },
    dueDate: Date,
  },
  { timestamps: true },
);

export default mongoose.model("Invoice", invoiceSchema);
