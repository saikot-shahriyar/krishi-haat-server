import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AppError } from "../../utils/AppError.js";
import { askHarvestAssistant } from "./ai.service.js";

export const harvestAssistantController = asyncHandler(async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError(400, "Validation failed.", { body: "Request body must be a JSON object." });
  }

  const result = await askHarvestAssistant(req.user, body);
  return sendResponse(res, {
    statusCode: 200,
    message: "Harvest assistant response generated successfully.",
    data: result,
  });
});
