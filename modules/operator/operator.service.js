import { Batch } from "../batch/batch.model.js";
import { Payment } from "../payment/payment.model.js";
import { Order } from "../order/order.model.js";
import { AppError } from "../../utils/AppError.js";

export async function getOperatorStats(authUser) {
  const email = authUser?.email;
  if (!email) throw new AppError(401, "Unauthorized: invalid or missing token.");

  const [batchStats] = await Batch.aggregate([
    { $match: { operatorEmail: email } },
    {
      $group: {
        _id: null,
        totalBatches: { $sum: 1 },
        openBatches: {
          $sum: { $cond: [{ $eq: ["$status", "open"] }, 1, 0] },
        },
        totalKgSold: {
          $sum: {
            $max: [
              0,
              { $subtract: ["$totalKg", "$availableKg"] },
            ],
          },
        },
      },
    },
  ]);

  const [revenueStats] = await Payment.aggregate([
    { $match: { operatorEmail: email, status: "VALID" } },
    {
      $group: {
        _id: null,
        totalRevenue: { $sum: "$amount" },
      },
    },
  ]);

  return {
    totalBatches: batchStats?.totalBatches || 0,
    openBatches: batchStats?.openBatches || 0,
    totalKgSold: batchStats?.totalKgSold || 0,
    totalRevenue: revenueStats?.totalRevenue || 0,
  };
}

const BATCH_STATUSES = ["open", "dispatched", "delivered", "cancelled"];

export async function getMyBatches(authUser, query = {}) {
  const email = authUser?.email;
  if (!email) throw new AppError(401, "Unauthorized: invalid or missing token.");

  const filter = { operatorEmail: email };
  if (query.status !== undefined && query.status !== "") {
    if (typeof query.status !== "string" || !BATCH_STATUSES.includes(query.status)) {
      throw new AppError(400, "Validation failed.", {
        status: `status must be one of: ${BATCH_STATUSES.join(", ")}.`,
      });
    }
    filter.status = query.status;
  }

  const pageRaw = query.page === undefined ? 1 : Number.parseInt(String(query.page), 10);
  const limitRaw = query.limit === undefined ? 9 : Number.parseInt(String(query.limit), 10);
  if (!Number.isInteger(pageRaw) || pageRaw < 1) {
    throw new AppError(400, "Validation failed.", { page: "page must be a positive integer." });
  }
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100) {
    throw new AppError(400, "Validation failed.", { limit: "limit must be an integer between 1 and 100." });
  }

  const skip = (pageRaw - 1) * limitRaw;
  const [batches, total] = await Promise.all([
    Batch.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limitRaw).lean(),
    Batch.countDocuments(filter),
  ]);

  const batchIds = batches.map((b) => b._id);
  const confirmedCounts = batchIds.length
    ? await Order.aggregate([
        { $match: { batchId: { $in: batchIds }, status: "confirmed" } },
        { $group: { _id: "$batchId", count: { $sum: 1 } } },
      ])
    : [];
  const confirmedByBatchId = new Map(confirmedCounts.map((x) => [String(x._id), Number(x.count || 0)]));

  const batchesWithMeta = batches.map((b) => ({
    ...b,
    confirmedOrdersCount: confirmedByBatchId.get(String(b._id)) || 0,
  }));

  return {
    batches: batchesWithMeta,
    total,
    page: pageRaw,
    totalPages: Math.max(1, Math.ceil(total / limitRaw)),
  };
}
