import { User } from "./user.model.js";
import { Order } from "../order/order.model.js";
import { Payment } from "../payment/payment.model.js";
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

  const $set = {};
  const $unset = {};
  for (const [key, value] of Object.entries(updates || {})) {
    if (value === null) $unset[key] = "";
    else $set[key] = value;
  }

  const updateDoc = {};
  if (Object.keys($set).length > 0) updateDoc.$set = $set;
  if (Object.keys($unset).length > 0) updateDoc.$unset = $unset;

  const user = await User.findByIdAndUpdate(userId, updateDoc, {
    new: true,
    runValidators: true,
    context: "query",
    projection: SAFE_USER_FIELDS,
  });

  if (!user) {
    throw new AppError(404, "User not found.");
  }

  return toProfile(user);
}

export async function getMyDashboardOverview(authUser) {
  const email = authUser?.email;
  if (!email) {
    throw new AppError(401, "Unauthorized: invalid or missing token.");
  }

  const [orderStats] = await Order.aggregate([
    { $match: { buyerEmail: email } },
    {
      $group: {
        _id: null,
        totalOrders: { $sum: 1 },
        activeOrders: {
          $sum: {
            $cond: [{ $in: ["$status", ["confirmed", "dispatched"]] }, 1, 0],
          },
        },
        totalKgPurchased: {
          $sum: {
            $cond: [
              { $in: ["$status", ["confirmed", "dispatched", "delivered"]] },
              "$quantityKg",
              0,
            ],
          },
        },
      },
    },
  ]);

  const [paymentStats] = await Payment.aggregate([
    { $match: { buyerEmail: email, status: "VALID" } },
    { $group: { _id: null, totalSpent: { $sum: "$amount" } } },
  ]);

  return {
    totalOrders: orderStats?.totalOrders || 0,
    activeOrders: orderStats?.activeOrders || 0,
    totalKgPurchased: orderStats?.totalKgPurchased || 0,
    totalSpent: paymentStats?.totalSpent || 0,
  };
}
