import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { createCrop, deleteCrop, getCropById, listCrops, updateCrop } from "./crop.service.js";

export const createCropController = asyncHandler(async (req, res) => {
  const crop = await createCrop(req.body);
  return sendResponse(res, { statusCode: 201, message: "Crop created successfully.", data: { crop } });
});

export const listCropsController = asyncHandler(async (req, res) => {
  const includeInactive = req.query?.all === "true" && req.user?.role === "admin";
  const crops = await listCrops({ all: includeInactive });
  return sendResponse(res, { statusCode: 200, message: "Crops fetched successfully.", data: { crops } });
});

export const getCropByIdController = asyncHandler(async (req, res) => {
  const crop = await getCropById(req.params.id);
  return sendResponse(res, { statusCode: 200, message: "Crop fetched successfully.", data: { crop } });
});

export const updateCropController = asyncHandler(async (req, res) => {
  const crop = await updateCrop(req.params.id, req.body);
  return sendResponse(res, { statusCode: 200, message: "Crop updated successfully.", data: { crop } });
});

export const deleteCropController = asyncHandler(async (req, res) => {
  const result = await deleteCrop(req.params.id);
  return sendResponse(res, { statusCode: 200, message: "Crop deleted successfully.", data: result });
});
