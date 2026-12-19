import { User } from "../user/user.model.js";
import { Batch } from "../batch/batch.model.js";
import { Order } from "../order/order.model.js";
import { Payment } from "../payment/payment.model.js";
import { AppError } from "../../utils/AppError.js";
import { validateObjectId } from "../../utils/validation.js";

export async function getAdminStats() {
  const [userStats] = await User.aggregate([
    {
      $group: {
        _id: null,
        totalUsers: { $sum: 1 },
        totalOperators: {
          $sum: { $cond: [{ $eq: ["$role", "operator"] }, 1, 0] },
        },
        pendingOperators: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ["$role", "operator"] },
                  { $ne: ["$isVerified", true] },
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
  ]);

  const [batchStats] = await Batch.aggregate([
    {
      $group: {
        _id: null,
        totalBatches: { $sum: 1 },
      },
    },
  ]);

  const [revenueStats] = await Payment.aggregate([
    { $match: { status: "VALID" } },
    {
      $group: {
        _id: null,
        totalRevenue: { $sum: "$amount" },
      },
    },
  ]);

  return {
    totalUsers: userStats?.totalUsers || 0,
    totalOperators: userStats?.totalOperators || 0,
    pendingOperators: userStats?.pendingOperators || 0,
    totalBatches: batchStats?.totalBatches || 0,
    totalRevenue: revenueStats?.totalRevenue || 0,
  };
}

const BATCH_STATUSES = ["open", "dispatched", "delivered", "cancelled"];

function parsePagination(query, defaultLimit = 10) {
  const pageRaw = query.page === undefined ? 1 : Number.parseInt(String(query.page), 10);
  const limitRaw = query.limit === undefined ? defaultLimit : Number.parseInt(String(query.limit), 10);
  if (!Number.isInteger(pageRaw) || pageRaw < 1) {
    throw new AppError(400, "Validation failed.", { page: "page must be a positive integer." });
  }
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 50) {
    throw new AppError(400, "Validation failed.", { limit: "limit must be an integer between 1 and 50." });
  }
  return { page: pageRaw, limit: limitRaw };
}

export async function listAdminBatches(query = {}) {
  const { page, limit } = parsePagination(query, 10);
  const filter = {};

  if (query.status !== undefined && query.status !== "") {
    if (typeof query.status !== "string" || !BATCH_STATUSES.includes(query.status)) {
      throw new AppError(400, "Validation failed.", {
        status: `status must be one of: ${BATCH_STATUSES.join(", ")}.`,
      });
    }
    filter.status = query.status;
  }

  const skip = (page - 1) * limit;
  const [batches, total] = await Promise.all([
    Batch.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
    Batch.countDocuments(filter),
  ]);

  return {
    batches,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

const PAYMENT_STATUSES = ["VALID", "FAILED", "CANCELLED"];

export async function listAdminPayments(query = {}) {
  const { page, limit } = parsePagination(query, 10);
  const filter = {};

  if (query.status !== undefined && query.status !== "") {
    if (typeof query.status !== "string" || !PAYMENT_STATUSES.includes(query.status)) {
      throw new AppError(400, "Validation failed.", {
        status: `status must be one of: ${PAYMENT_STATUSES.join(", ")}.`,
      });
    }
    filter.status = query.status;
  }

  const skip = (page - 1) * limit;
  const [payments, total, revenueAgg] = await Promise.all([
    Payment.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
    Payment.countDocuments(filter),
    Payment.aggregate([
      { $match: { status: "VALID" } },
      { $group: { _id: null, totalValidRevenue: { $sum: "$amount" } } },
    ]),
  ]);

  return {
    payments,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    totalValidRevenue: revenueAgg?.[0]?.totalValidRevenue || 0,
  };
}

const USER_ROLES = ["user", "operator", "admin"];

export async function listAdminUsers(query = {}) {
  const { page, limit } = parsePagination(query, 10);
  const filter = {};

  if (query.role !== undefined && query.role !== "") {
    if (typeof query.role !== "string" || !USER_ROLES.includes(query.role)) {
      throw new AppError(400, "Validation failed.", { role: `role must be one of: ${USER_ROLES.join(", ")}.` });
    }
    filter.role = query.role;
  }

  if (query.isVerified !== undefined && query.isVerified !== "") {
    if (query.isVerified === "true" || query.isVerified === true) filter.isVerified = true;
    else if (query.isVerified === "false" || query.isVerified === false) filter.isVerified = false;
    else throw new AppError(400, "Validation failed.", { isVerified: "isVerified must be true or false." });
  }

  const skip = (page - 1) * limit;
  const [users, total] = await Promise.all([
    User.find(filter).select("name email image role phone district address farmName isVerified createdAt").sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter),
  ]);

  return { users, total, page, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

export async function setOperatorVerification(userId, isVerified) {
  validateObjectId(userId, "id");
  if (typeof isVerified !== "boolean") {
    throw new AppError(400, "Validation failed.", { isVerified: "isVerified must be a boolean." });
  }

  const user = await User.findById(userId).select("name email image role phone district address farmName isVerified createdAt");
  if (!user) throw new AppError(404, "User not found.");
  if (user.role !== "operator") {
    throw new AppError(400, "Validation failed.", { role: "Only operator accounts can be verified or unverified." });
  }

  user.isVerified = isVerified;
  await user.save();
  return user;
}

export async function getAdminAnalytics() {
  const [revenueByCategory, ordersPerMonth] = await Promise.all([
    Payment.aggregate([
      { $match: { status: "VALID" } },
      {
        $lookup: {
          from: "batches",
          localField: "batchId",
          foreignField: "_id",
          as: "batch",
        },
      },
      { $unwind: { path: "$batch", preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: { $ifNull: ["$batch.category", "$cropName"] },
          totalRevenue: { $sum: "$amount" },
          totalTransactions: { $sum: 1 },
        },
      },
      { $sort: { totalRevenue: -1, _id: 1 } },
      {
        $project: {
          _id: 0,
          category: "$_id",
          totalRevenue: 1,
          totalTransactions: 1,
        },
      },
    ]),
    Order.aggregate([
      {
        $group: {
          _id: {
            year: { $year: "$createdAt" },
            month: { $month: "$createdAt" },
          },
          totalOrders: { $sum: 1 },
          totalAmount: { $sum: "$totalAmount" },
        },
      },
      { $sort: { "_id.year": 1, "_id.month": 1 } },
      {
        $project: {
          _id: 0,
          year: "$_id.year",
          month: "$_id.month",
          totalOrders: 1,
          totalAmount: 1,
        },
      },
    ]),
  ]);

  return { revenueByCategory, ordersPerMonth };
}
