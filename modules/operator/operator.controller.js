import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { getOperatorStats } from "./operator.service.js";

export const getOperatorStatsController = asyncHandler(async (req, res) => {
  const stats = await getOperatorStats(req.user);
  return sendResponse(res, {
    statusCode: 200,
    message: "Operator statistics fetched successfully.",
    data: { stats },
  });
});
