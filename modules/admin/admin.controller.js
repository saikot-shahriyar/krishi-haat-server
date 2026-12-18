import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { getAdminStats, listAdminBatches, listAdminPayments } from "./admin.service.js";

export const getAdminStatsController = asyncHandler(async (req, res) => {
  const stats = await getAdminStats();
  return sendResponse(res, {
    statusCode: 200,
    message: "Admin statistics fetched successfully.",
    data: { stats },
  });
});

export const listAdminBatchesController = asyncHandler(async (req, res) => {
  const result = await listAdminBatches(req.query || {});
  return res.status(200).json({
    success: true,
    message: "Admin batches fetched successfully.",
    data: { batches: result.batches },
    total: result.total,
    page: result.page,
    totalPages: result.totalPages,
  });
});

export const listAdminPaymentsController = asyncHandler(async (req, res) => {
  const result = await listAdminPayments(req.query || {});
  return res.status(200).json({
    success: true,
    message: "Admin payments fetched successfully.",
    data: {
      payments: result.payments,
      totalValidRevenue: result.totalValidRevenue,
    },
    total: result.total,
    page: result.page,
    totalPages: result.totalPages,
  });
});
