import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { createOrder, getMyOrders, getOperatorOrders, getOrdersForBatch } from "./order.service.js";

export const createOrderController = asyncHandler(async (req, res) => {
  const result = await createOrder(req.user, req.body);
  return sendResponse(res, {
    statusCode: 201,
    message: "Order created and payment initialized successfully.",
    data: {
      order: result.order,
      tranId: result.order?.tranId,
      gatewayUrl: result.payment?.gatewayUrl,
      GatewayPageURL: result.payment?.gatewayUrl,
      sessionKey: result.payment?.sessionKey,
    },
  });
});

export const getMyOrdersController = asyncHandler(async (req, res) => {
  const orders = await getMyOrders(req.user, req.query || {});
  return sendResponse(res, { statusCode: 200, message: "Orders fetched successfully.", data: { orders } });
});

export const getOperatorOrdersController = asyncHandler(async (req, res) => {
  const orders = await getOperatorOrders(req.user, req.query || {});
  return sendResponse(res, { statusCode: 200, message: "Operator orders fetched successfully.", data: { orders } });
});

export const getBatchOrdersController = asyncHandler(async (req, res) => {
  const result = await getOrdersForBatch(req.params.id, req.user, req.query || {});
  return sendResponse(res, {
    statusCode: 200,
    message: "Batch orders fetched successfully.",
    data: { orders: result.orders, summary: result.summary },
  });
});
