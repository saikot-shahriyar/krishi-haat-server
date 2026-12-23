import mongoose from "mongoose";

const PAYMENT_RECORD_STATUSES = ["VALID", "FAILED", "CANCELLED"];

const paymentSchema = new mongoose.Schema(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    batchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Batch",
      required: true,
    },
    tranId: { type: String, required: true },
    valId: { type: String },
    amount: { type: Number, required: true },
    currency: { type: String, required: true, enum: ["BDT"] },
    status: {
      type: String,
      enum: PAYMENT_RECORD_STATUSES,
      required: true,
    },
    cardType: { type: String },
    buyerEmail: { type: String, required: true },
    operatorEmail: { type: String, required: true },
    cropName: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  {
    collection: "payments",
    versionKey: false,
  }
);

// DB-level duplicate protection for callback retries/races.
// Same tranId+status is treated as the same payment attempt outcome.
// Different statuses for the same tranId remain allowed (e.g. FAILED then VALID).
paymentSchema.index({ tranId: 1, status: 1 }, { unique: true });
paymentSchema.index({ orderId: 1 });
paymentSchema.index({ buyerEmail: 1, createdAt: -1 });
paymentSchema.index({ operatorEmail: 1, createdAt: -1 });

export const Payment =
  mongoose.models.Payment || mongoose.model("Payment", paymentSchema);

export default Payment;
