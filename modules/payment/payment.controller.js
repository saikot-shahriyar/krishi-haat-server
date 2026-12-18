import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AppError } from "../../utils/AppError.js";
import {
  getMyPayments,
  handlePaymentCancel,
  handlePaymentFail,
  handlePaymentSuccess,
  initiatePaymentForExistingOrder,
} from "./payment.service.js";

export const initPaymentController = asyncHandler(async (req, res) => {
  const { orderId } = req.body || {};
  if (typeof orderId !== "string" || !orderId.trim()) {
    throw new AppError(400, "Validation failed.", { orderId: "orderId is required." });
  }

  const result = await initiatePaymentForExistingOrder(req.user, orderId.trim());
  return sendResponse(res, {
    statusCode: 200,
    message: "Payment initialized successfully.",
    data: {
      orderId: String(result.order._id),
      tranId: result.order.tranId,
      gatewayUrl: result.payment.gatewayUrl,
      sessionKey: result.payment.sessionKey,
    },
  });
});

function redirectOrJson(res, redirectUrl, payload) {
  if (redirectUrl) {
    return res.redirect(302, redirectUrl);
  }
  return res.status(200).json({ success: true, ...payload });
}

export const paymentSuccessController = asyncHandler(async (req, res) => {
  const result = await handlePaymentSuccess(req.body || {});
  return redirectOrJson(res, result.redirectUrl, {
    message: result.refundPending
      ? "Payment validated but stock was unavailable. Refund is pending."
      : "Payment validated successfully.",
    data: {
      tranId: result.order?.tranId,
      orderId: result.order?._id,
      status: result.order?.status,
      paymentStatus: result.order?.paymentStatus,
      refundPending: Boolean(result.refundPending),
      alreadyProcessed: Boolean(result.alreadyProcessed),
    },
  });
});

export const paymentFailController = asyncHandler(async (req, res) => {
  const result = await handlePaymentFail(req.body || {});
  return redirectOrJson(res, result.redirectUrl, {
    message: "Payment failed.",
    data: {
      tranId: result.order?.tranId,
      orderId: result.order?._id,
      status: result.order?.status,
      paymentStatus: result.order?.paymentStatus,
      alreadyProcessed: Boolean(result.alreadyProcessed),
    },
  });
});

export const paymentCancelController = asyncHandler(async (req, res) => {
  const result = await handlePaymentCancel(req.body || {});
  return redirectOrJson(res, result.redirectUrl, {
    message: "Payment cancelled.",
    data: {
      tranId: result.order?.tranId,
      orderId: result.order?._id,
      status: result.order?.status,
      paymentStatus: result.order?.paymentStatus,
      alreadyProcessed: Boolean(result.alreadyProcessed),
    },
  });
});

export const getMyPaymentsController = asyncHandler(async (req, res) => {
  const payments = await getMyPayments(req.user, req.query || {});
  return sendResponse(res, {
    statusCode: 200,
    message: "Payments fetched successfully.",
    data: { payments },
  });
});
