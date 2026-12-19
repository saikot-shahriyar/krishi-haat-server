import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { getAdminAnalytics, getAdminStats, listAdminBatches, listAdminPayments, listAdminUsers, setOperatorVerification } from "./admin.service.js";

export const getAdminStatsController = asyncHandler(async (req, res) => {
  const stats = await getAdminStats();
  return sendResponse(res, {
    statusCode: 200,
    message: "Admin statistics fetched successfully.",
    data: { stats },
  });
});

export const getAdminAnalyticsController = asyncHandler(async (req, res) => {
  const analytics = await getAdminAnalytics();
  return sendResponse(res, {
    statusCode: 200,
    message: "Admin analytics fetched successfully.",
    data: { analytics },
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

export const listAdminUsersController = asyncHandler(async (req, res) => {
  const result = await listAdminUsers(req.query || {});
  return res.status(200).json({
    success: true,
    message: "Admin users fetched successfully.",
    data: { users: result.users },
    total: result.total,
    page: result.page,
    totalPages: result.totalPages,
  });
});

export const verifyOperatorController = asyncHandler(async (req, res) => {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const isVerified = Object.prototype.hasOwnProperty.call(body, "isVerified") ? body.isVerified : true;
  const user = await setOperatorVerification(req.params.id, isVerified);
  return sendResponse(res, {
    statusCode: 200,
    message: isVerified ? "Operator verified successfully." : "Operator unverified successfully.",
    data: { user },
  });
});
