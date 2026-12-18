import mongoose from "mongoose";

const CROP_CATEGORIES = [
  "Fruit",
  "Vegetable",
  "Rice & Grain",
  "Fish",
  "Honey & Dairy",
  "Spice",
];

const cropSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    category: {
      type: String,
      enum: CROP_CATEGORIES,
      required: true,
    },
    image: { type: String, required: true },
    season: { type: String, required: true },
    description: { type: String, required: true },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  {
    collection: "crops",
    versionKey: false,
  }
);

export const Crop = mongoose.models.Crop || mongoose.model("Crop", cropSchema);

export default Crop;
