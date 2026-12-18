import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: { type: String },
    email: { type: String },
    image: { type: String },
    role: {
      type: String,
      enum: ["user", "operator", "admin"],
      default: "user",
    },
    phone: { type: String },
    district: { type: String },
    address: { type: String },
    farmName: { type: String },
    isVerified: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
  },
  {
    // Critical: BetterAuth uses the existing "users" collection via the MongoDB adapter.
    // Keep this model mapped to the same collection and non-strict so BetterAuth-managed
    // fields (e.g. emailVerified, updatedAt) do not interfere with authentication.
    collection: "users",
    strict: false,
    versionKey: false,
  }
);

export const User = mongoose.models.User || mongoose.model("User", userSchema);

export default User;
