import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { getMyBatches, getOperatorStats } from "./operator.service.js";

export const getOperatorStatsController = asyncHandler(async (req, res) => {
  const stats = await getOperatorStats(req.user);
  return sendResponse(res, {
    statusCode: 200,
    message: "Operator statistics fetched successfully.",
    data: { stats },
  });
});

export const getMyBatchesController = asyncHandler(async (req, res) => {
  const result = await getMyBatches(req.user, req.query || {});
  return res.status(200).json({
    success: true,
    message: "Operator batches fetched successfully.",
    data: { batches: result.batches },
    total: result.total,
    page: result.page,
    totalPages: result.totalPages,
  });
});
