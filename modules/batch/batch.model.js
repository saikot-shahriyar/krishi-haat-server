import mongoose from "mongoose";

const CROP_CATEGORIES = [
  "Fruit",
  "Vegetable",
  "Rice & Grain",
  "Fish",
  "Honey & Dairy",
  "Spice",
];

const BATCH_STATUSES = ["open", "dispatched", "delivered", "cancelled"];

const batchSchema = new mongoose.Schema(
  {
    cropId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Crop",
      required: true,
    },
    cropName: { type: String, required: true },
    category: {
      type: String,
      enum: CROP_CATEGORIES,
      required: true,
    },
    title: { type: String, required: true },
    description: { type: String, required: true },
    image: { type: String, required: true },
    district: { type: String, required: true },
    harvestDate: { type: Date, required: true },
    totalKg: { type: Number, required: true },
    availableKg: { type: Number, required: true },
    pricePerKg: { type: Number, required: true },
    minOrderKg: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: "minOrderKg must be a whole number.",
      },
    },
    deliveryCharge: { type: Number, required: true },
    status: {
      type: String,
      enum: BATCH_STATUSES,
      default: "open",
    },
    operatorName: { type: String, required: true },
    operatorEmail: { type: String, required: true },
    farmName: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  {
    collection: "batches",
    versionKey: false,
  }
);

batchSchema.index({ cropId: 1 });
batchSchema.index({ operatorEmail: 1, createdAt: -1 });
batchSchema.index({ status: 1, harvestDate: 1 });
batchSchema.index({ category: 1, district: 1, pricePerKg: 1 });

export const Batch = mongoose.models.Batch || mongoose.model("Batch", batchSchema);

export default Batch;
