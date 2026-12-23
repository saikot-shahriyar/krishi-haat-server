import mongoose from "mongoose";

const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "dispatched",
  "delivered",
  "failed",
  "cancelled",
];

const PAYMENT_STATUSES = ["unpaid", "paid", "refund_pending"];

const orderSchema = new mongoose.Schema(
  {
    batchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Batch",
      required: true,
    },
    batchTitle: { type: String, required: true },
    cropName: { type: String, required: true },
    image: { type: String, required: true },
    harvestDate: { type: Date, required: true },
    operatorEmail: { type: String, required: true },
    farmName: { type: String, required: true },
    buyerName: { type: String, required: true },
    buyerEmail: { type: String, required: true },
    buyerPhone: { type: String, required: true },
    deliveryAddress: { type: String, required: true },
    deliveryDistrict: { type: String, required: true },
    quantityKg: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: "quantityKg must be a whole number.",
      },
    },
    pricePerKg: { type: Number, required: true },
    deliveryCharge: { type: Number, required: true },
    totalAmount: { type: Number, required: true },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: "pending",
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "unpaid",
    },
    tranId: { type: String, required: true, unique: true },
    createdAt: { type: Date, default: Date.now },
  },
  {
    collection: "orders",
    versionKey: false,
  }
);

orderSchema.index({ batchId: 1, createdAt: -1 });
orderSchema.index({ buyerEmail: 1, createdAt: -1 });
orderSchema.index({ operatorEmail: 1, createdAt: -1 });
orderSchema.index({ status: 1, paymentStatus: 1 });

export const Order = mongoose.models.Order || mongoose.model("Order", orderSchema);

export default Order;
