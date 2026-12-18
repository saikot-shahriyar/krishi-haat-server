import { User } from "./user.model.js";
import { AppError } from "../../utils/AppError.js";

const SAFE_USER_FIELDS = [
  "_id",
  "name",
  "email",
  "image",
  "role",
  "phone",
  "district",
  "address",
  "farmName",
  "isVerified",
  "createdAt",
].join(" ");

function toProfile(userDoc) {
  if (!userDoc) return null;
  const user = typeof userDoc.toObject === "function" ? userDoc.toObject() : userDoc;
  return {
    _id: user._id,
    name: user.name ?? null,
    email: user.email ?? null,
    image: user.image ?? null,
    role: user.role ?? "user",
    phone: user.phone ?? null,
    district: user.district ?? null,
    address: user.address ?? null,
    farmName: user.farmName ?? null,
    isVerified: user.isVerified === true,
    createdAt: user.createdAt ?? null,
  };
}

export async function getMyProfile(authUser) {
  const userId = authUser?._id || authUser?.id;
  if (!userId) {
    throw new AppError(401, "Unauthorized: invalid or missing token.");
  }

  const user = await User.findById(userId).select(SAFE_USER_FIELDS);
  if (!user) {
    throw new AppError(404, "User not found.");
  }

  return toProfile(user);
}

export async function updateMyProfile(authUser, updates) {
  const userId = authUser?._id || authUser?.id;
  if (!userId) {
    throw new AppError(401, "Unauthorized: invalid or missing token.");
  }

  const user = await User.findByIdAndUpdate(
    userId,
    { $set: updates },
    {
      new: true,
      runValidators: true,
      context: "query",
      projection: SAFE_USER_FIELDS,
    }
  );

  if (!user) {
    throw new AppError(404, "User not found.");
  }

  return toProfile(user);
}
