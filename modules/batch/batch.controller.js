import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { createBatch, deleteBatch, getBatchById, listBatches, updateBatch, updateBatchStatus } from "./batch.service.js";
import { getOrdersForBatch } from "../order/order.service.js";

export const createBatchController = asyncHandler(async (req, res) => {
  const batch = await createBatch(req.user, req.body);
  return sendResponse(res, { statusCode: 201, message: "Batch created successfully.", data: { batch } });
});

export const listBatchesController = asyncHandler(async (req, res) => {
  const query = req.validatedQuery || {};
  const result = await listBatches(query);
  return res.status(200).json({
    success: true,
    message: "Batches fetched successfully.",
    data: { batches: result.batches },
    total: Number(result.total),
    page: Number(result.page),
    totalPages: Number(result.totalPages),
    query: {
      search: query.search || "",
      category: query.category || "",
      district: query.district || "",
      sort: query.sort || "newest",
      page: Number(result.page),
      limit: Number(query.limit || 9),
    },
  });
});

export const getBatchByIdController = asyncHandler(async (req, res) => {
  const batch = await getBatchById(req.params.id);
  return sendResponse(res, { statusCode: 200, message: "Batch fetched successfully.", data: { batch } });
});

export const updateBatchController = asyncHandler(async (req, res) => {
  const batch = await updateBatch(req.params.id, req.user, req.body);
  return sendResponse(res, { statusCode: 200, message: "Batch updated successfully.", data: { batch } });
});

export const deleteBatchController = asyncHandler(async (req, res) => {
  const result = await deleteBatch(req.params.id, req.user);
  return sendResponse(res, { statusCode: 200, message: "Batch deleted successfully.", data: result });
});

export const getBatchOrdersController = asyncHandler(async (req, res) => {
  const result = await getOrdersForBatch(req.params.id, req.user, req.query || {});
  return sendResponse(res, {
    statusCode: 200,
    message: "Batch orders fetched successfully.",
    data: { orders: result.orders, summary: result.summary },
  });
});

export const updateBatchStatusController = asyncHandler(async (req, res) => {
  const batch = await updateBatchStatus(req.params.id, req.user, req.body.status);
  return sendResponse(res, { statusCode: 200, message: "Batch status updated successfully.", data: { batch } });
});
