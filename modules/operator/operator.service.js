import { Batch } from "../batch/batch.model.js";
import { Payment } from "../payment/payment.model.js";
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
