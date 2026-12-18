import mongoose from "mongoose";
import { Batch } from "../batch/batch.model.js";
import { Order } from "../order/order.model.js";
import { Payment } from "./payment.model.js";
import { AppError } from "../../utils/AppError.js";
import { validateObjectId } from "../../utils/validation.js";

const SSLCOMMERZ_INIT_URL = "https://sandbox.sslcommerz.com/gwprocess/v4/api.php";
const SSLCOMMERZ_VALIDATION_URL = "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php";

function getSslCredentials() {
  const storeId = process.env.SSLCOMMERZ_STORE_ID;
  const storePasswd = process.env.SSLCOMMERZ_STORE_PASSWORD;
  if (!storeId || !storePasswd) {
    throw new AppError(500, "Payment configuration is missing.");
  }
  return { storeId, storePasswd };
}

function getServerBaseUrl() {
  const base = process.env.BETTER_AUTH_URL || process.env.SERVER_URL;
  if (!base) throw new AppError(500, "Server base URL configuration is missing.");
  return base.replace(/\/+$/, "");
}

function getClientBaseUrl() {
  const base = process.env.CLIENT_URL;
  if (!base) throw new AppError(500, "Client URL configuration is missing.");
  return base.replace(/\/+$/, "");
}

function getCallbackUrls() {
  const serverBase = getServerBaseUrl();
  return {
    success: process.env.SSLCOMMERZ_SUCCESS_URL || `${serverBase}/api/payment/success`,
    fail: process.env.SSLCOMMERZ_FAIL_URL || `${serverBase}/api/payment/fail`,
    cancel: process.env.SSLCOMMERZ_CANCEL_URL || `${serverBase}/api/payment/cancel`,
  };
}

function getFrontendResultUrl(type, params = {}) {
  const clientBase = getClientBaseUrl();
  const defaults = {
    success: `${clientBase}/payment/success`,
    fail: `${clientBase}/payment/fail`,
    cancel: `${clientBase}/payment/cancel`,
  };
  const envMap = {
    success: process.env.CLIENT_PAYMENT_SUCCESS_URL,
    fail: process.env.CLIENT_PAYMENT_FAIL_URL,
    cancel: process.env.CLIENT_PAYMENT_CANCEL_URL,
  };
  const base = envMap[type] || defaults[type];
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

function toAmount(value) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : NaN;
}

function amountsMatch(a, b) {
  return Math.abs(toAmount(a) - toAmount(b)) < 0.01;
}

async function parseSslResponse(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(502, "Payment gateway returned an invalid response.");
  }
}

export async function initiateSslPaymentForOrder(order, buyer) {
  const { storeId, storePasswd } = getSslCredentials();
  const callbacks = getCallbackUrls();

  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    throw new AppError(409, "Only pending unpaid orders can be paid.");
  }

  const batch = await Batch.findById(order.batchId).select("status harvestDate availableKg");
  if (!batch) throw new AppError(404, "Batch not found for this order.");
  if (batch.status !== "open") {
    throw new AppError(409, "This batch is no longer open for payment.");
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const harvest = new Date(batch.harvestDate);
  harvest.setHours(0, 0, 0, 0);
  if (harvest < today) {
    throw new AppError(409, "This batch harvest date has passed.");
  }

  if (batch.availableKg < order.quantityKg) {
    throw new AppError(409, "Insufficient stock available for this order.");
  }

  const payload = new URLSearchParams({
    store_id: storeId,
    store_passwd: storePasswd,
    total_amount: String(toAmount(order.totalAmount)),
    currency: "BDT",
    tran_id: order.tranId,
    success_url: callbacks.success,
    fail_url: callbacks.fail,
    cancel_url: callbacks.cancel,
    product_name: order.cropName || "Harvest Batch",
    product_category: "Agriculture",
    product_profile: "general",
    cus_name: buyer?.name || order.buyerName || "Buyer",
    cus_email: buyer?.email || order.buyerEmail,
    cus_add1: order.deliveryAddress || "N/A",
    cus_city: order.deliveryDistrict || "N/A",
    cus_state: order.deliveryDistrict || "N/A",
    cus_postcode: "0000",
    cus_country: "Bangladesh",
    cus_phone: order.buyerPhone || "0000000000",
    shipping_method: "NO",
    num_of_item: "1",
    value_a: String(order._id),
    value_b: String(order.batchId),
  });

  let response;
  try {
    response = await fetch(SSLCOMMERZ_INIT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: payload.toString(),
    });
  } catch {
    throw new AppError(502, "Failed to connect to payment gateway.");
  }

  const data = await parseSslResponse(response);
  const gatewayUrl = data?.GatewayPageURL || data?.redirectGatewayURL;
  if (!response.ok || !gatewayUrl) {
    const reason = typeof data?.failedreason === "string" && data.failedreason
      ? data.failedreason
      : "Payment gateway could not initialize the transaction.";
    throw new AppError(502, reason);
  }

  return {
    gatewayUrl,
    sessionKey: data?.sessionkey,
    tranId: order.tranId,
  };
}

async function validateWithSslCommerz(valId, tranId, expectedAmount) {
  const { storeId, storePasswd } = getSslCredentials();
  const url = new URL(SSLCOMMERZ_VALIDATION_URL);
  url.searchParams.set("val_id", valId);
  url.searchParams.set("store_id", storeId);
  url.searchParams.set("store_passwd", storePasswd);
  url.searchParams.set("format", "json");

  let response;
  try {
    response = await fetch(url.toString(), { method: "GET" });
  } catch {
    throw new AppError(502, "Failed to connect to payment validation service.");
  }

  const data = await parseSslResponse(response);
  if (!response.ok) {
    throw new AppError(502, "Payment validation request failed.");
  }

  const status = String(data?.status || "").toUpperCase();
  const validStatuses = new Set(["VALID", "VALIDATED"]);
  if (!validStatuses.has(status)) {
    return { valid: false, data, reason: `Payment is not valid (status: ${data?.status || "unknown"}).` };
  }

  if (String(data?.tran_id || "") !== String(tranId)) {
    return { valid: false, data, reason: "Transaction ID mismatch." };
  }

  const validatedAmount = data?.amount ?? data?.currency_amount;
  if (validatedAmount !== undefined && !amountsMatch(validatedAmount, expectedAmount)) {
    return { valid: false, data, reason: "Payment amount mismatch." };
  }

  const currency = String(data?.currency || "BDT").toUpperCase();
  if (currency !== "BDT") {
    return { valid: false, data, reason: "Payment currency mismatch." };
  }

  return { valid: true, data };
}

function extractCallbackPayload(body) {
  const src = body && typeof body === "object" ? body : {};
  return {
    tranId: typeof src.tran_id === "string" ? src.tran_id.trim() : "",
    valId: typeof src.val_id === "string" ? src.val_id.trim() : "",
    amount: src.amount,
    cardType: typeof src.card_type === "string" ? src.card_type : undefined,
    status: typeof src.status === "string" ? src.status : "",
    currency: typeof src.currency === "string" ? src.currency : undefined,
  };
}

async function findOrderByTranIdOrThrow(tranId) {
  if (!tranId) throw new AppError(400, "Missing transaction ID.");
  const order = await Order.findOne({ tranId });
  if (!order) throw new AppError(404, "Order not found for this transaction.");
  return order;
}

async function ensurePaymentRecord({ order, tranId, valId, amount, currency, status, cardType }) {
  const existing = await Payment.findOne({ tranId, status });
  if (existing) {
    if (valId && !existing.valId) {
      existing.valId = valId;
      if (cardType && !existing.cardType) existing.cardType = cardType;
      await existing.save();
    }
    return { payment: existing, created: false };
  }

  try {
    const payment = await Payment.create({
      orderId: order._id,
      batchId: order.batchId,
      tranId,
      valId: valId || undefined,
      amount: toAmount(amount ?? order.totalAmount),
      currency: currency || "BDT",
      status,
      cardType: cardType || undefined,
      buyerEmail: order.buyerEmail,
      operatorEmail: order.operatorEmail,
      cropName: order.cropName,
    });
    return { payment, created: true };
  } catch (error) {
    if (error?.code === 11000) {
      const payment = await Payment.findOne({ tranId, status });
      if (payment) return { payment, created: false };
    }
    throw error;
  }
}

export async function handlePaymentSuccess(payloadBody) {
  const payload = extractCallbackPayload(payloadBody);
  if (!payload.tranId) throw new AppError(400, "Missing transaction ID.");
  if (!payload.valId) throw new AppError(400, "Missing validation ID.");

  const order = await findOrderByTranIdOrThrow(payload.tranId);

  if (order.status === "confirmed" && order.paymentStatus === "paid") {
    const existingValid = await Payment.findOne({ tranId: order.tranId, status: "VALID" });
    return {
      alreadyProcessed: true,
      order,
      payment: existingValid,
      redirectUrl: getFrontendResultUrl("success", { tranId: order.tranId, orderId: String(order._id) }),
    };
  }

  if (order.status === "cancelled" && order.paymentStatus === "refund_pending") {
    const existingValid = await Payment.findOne({ tranId: order.tranId, status: "VALID" });
    if (existingValid) {
      return {
        alreadyProcessed: true,
        order,
        payment: existingValid,
        refundPending: true,
        redirectUrl: getFrontendResultUrl("fail", {
          tranId: order.tranId,
          orderId: String(order._id),
          reason: "stock_unavailable_refund_pending",
        }),
      };
    }
  }

  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    return {
      alreadyProcessed: true,
      order,
      redirectUrl: getFrontendResultUrl("fail", {
        tranId: order.tranId,
        orderId: String(order._id),
        reason: "order_not_payable",
      }),
    };
  }

  const validation = await validateWithSslCommerz(payload.valId, order.tranId, order.totalAmount);
  if (!validation.valid) {
    await ensurePaymentRecord({
      order,
      tranId: order.tranId,
      valId: payload.valId,
      amount: payload.amount ?? order.totalAmount,
      currency: payload.currency || "BDT",
      status: "FAILED",
      cardType: payload.cardType || validation.data?.card_type,
    });
    await Order.updateOne(
      { _id: order._id, status: "pending", paymentStatus: "unpaid" },
      { $set: { status: "failed", paymentStatus: "unpaid" } }
    );
    const failedOrder = await Order.findById(order._id);
    return {
      alreadyProcessed: false,
      order: failedOrder,
      paymentValid: false,
      reason: validation.reason,
      redirectUrl: getFrontendResultUrl("fail", {
        tranId: order.tranId,
        orderId: String(order._id),
        reason: "validation_failed",
      }),
    };
  }

  const validated = validation.data || {};
  const valId = String(validated.val_id || payload.valId);
  const cardType = validated.card_type || payload.cardType;
  const currency = validated.currency || "BDT";
  const amount = validated.amount ?? order.totalAmount;

  // Persist VALID payment record before confirmation. Keep it even if stock deduction fails.
  const { payment } = await ensurePaymentRecord({
    order,
    tranId: order.tranId,
    valId,
    amount,
    currency,
    status: "VALID",
    cardType,
  });

  // Atomic stock deduction + order confirmation. Use a transaction when supported.
  const deductAndConfirm = async (session = null) => {
    const opts = session ? { session, new: true } : { new: true };
    const updatedBatch = await Batch.findOneAndUpdate(
      { _id: order.batchId, status: "open", availableKg: { $gte: order.quantityKg } },
      { $inc: { availableKg: -order.quantityKg } },
      opts
    );

    if (!updatedBatch) {
      await Order.updateOne(
        { _id: order._id, status: { $in: ["pending", "confirmed"] }, paymentStatus: { $in: ["unpaid", "paid"] } },
        { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
        session ? { session } : {}
      );
      return { stockDeducted: false };
    }

    const confirmResult = await Order.updateOne(
      { _id: order._id, status: "pending", paymentStatus: "unpaid", tranId: order.tranId },
      { $set: { status: "confirmed", paymentStatus: "paid" } },
      session ? { session } : {}
    );

    if (confirmResult.modifiedCount === 0) {
      const fresh = await Order.findById(order._id).session(session || null);
      if (fresh?.status === "confirmed" && fresh?.paymentStatus === "paid") {
        return { stockDeducted: true, alreadyConfirmed: true };
      }
      // Unexpected state: restore stock.
      await Batch.updateOne({ _id: order.batchId }, { $inc: { availableKg: order.quantityKg } }, session ? { session } : {});
      return { stockDeducted: false, conflict: true };
    }

    return { stockDeducted: true };
  };

  let outcome;
  try {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        outcome = await deductAndConfirm(session);
      });
    } finally {
      await session.endSession();
    }
  } catch (err) {
    // Fallback when transactions are not supported (e.g. standalone MongoDB).
    const msg = String(err?.message || "");
    const unsupported = err?.code === 20 || /Transaction numbers|replica set|mongos/i.test(msg);
    if (!unsupported) throw err;
    outcome = await deductAndConfirm(null);
  }

  const freshOrder = await Order.findById(order._id);
  if (outcome?.stockDeducted) {
    return {
      alreadyProcessed: Boolean(outcome.alreadyConfirmed),
      order: freshOrder,
      payment,
      paymentValid: true,
      stockDeducted: true,
      redirectUrl: getFrontendResultUrl("success", { tranId: order.tranId, orderId: String(order._id) }),
    };
  }

  return {
    alreadyProcessed: false,
    order: freshOrder,
    payment,
    paymentValid: true,
    stockDeducted: false,
    refundPending: !outcome?.conflict,
    redirectUrl: getFrontendResultUrl("fail", {
      tranId: order.tranId,
      orderId: String(order._id),
      reason: outcome?.conflict ? "order_state_conflict" : "stock_unavailable_refund_pending",
    }),
  };
}

export async function handlePaymentFail(payloadBody) {
  const payload = extractCallbackPayload(payloadBody);
  const order = await findOrderByTranIdOrThrow(payload.tranId);

  // Do not override a confirmed/paid or refund-pending valid payment.
  if (order.status === "confirmed" && order.paymentStatus === "paid") {
    return {
      alreadyProcessed: true,
      order,
      redirectUrl: getFrontendResultUrl("success", { tranId: order.tranId, orderId: String(order._id) }),
    };
  }
  if (order.paymentStatus === "refund_pending") {
    return {
      alreadyProcessed: true,
      order,
      redirectUrl: getFrontendResultUrl("fail", { tranId: order.tranId, orderId: String(order._id), reason: "refund_pending" }),
    };
  }

  await ensurePaymentRecord({
    order,
    tranId: order.tranId,
    valId: payload.valId || undefined,
    amount: payload.amount ?? order.totalAmount,
    currency: payload.currency || "BDT",
    status: "FAILED",
    cardType: payload.cardType,
  });

  if (order.status === "pending" && order.paymentStatus === "unpaid") {
    await Order.updateOne(
      { _id: order._id, status: "pending", paymentStatus: "unpaid" },
      { $set: { status: "failed", paymentStatus: "unpaid" } }
    );
  }

  const failedOrder = await Order.findById(order._id);
  return {
    alreadyProcessed: false,
    order: failedOrder,
    redirectUrl: getFrontendResultUrl("fail", { tranId: order.tranId, orderId: String(order._id), reason: "payment_failed" }),
  };
}

export async function handlePaymentCancel(payloadBody) {
  const payload = extractCallbackPayload(payloadBody);
  const order = await findOrderByTranIdOrThrow(payload.tranId);

  if (order.status === "confirmed" && order.paymentStatus === "paid") {
    return {
      alreadyProcessed: true,
      order,
      redirectUrl: getFrontendResultUrl("success", { tranId: order.tranId, orderId: String(order._id) }),
    };
  }
  if (order.paymentStatus === "refund_pending") {
    return {
      alreadyProcessed: true,
      order,
      redirectUrl: getFrontendResultUrl("fail", { tranId: order.tranId, orderId: String(order._id), reason: "refund_pending" }),
    };
  }

  await ensurePaymentRecord({
    order,
    tranId: order.tranId,
    valId: payload.valId || undefined,
    amount: payload.amount ?? order.totalAmount,
    currency: payload.currency || "BDT",
    status: "CANCELLED",
    cardType: payload.cardType,
  });

  if (order.status === "pending" && order.paymentStatus === "unpaid") {
    await Order.updateOne(
      { _id: order._id, status: "pending", paymentStatus: "unpaid" },
      { $set: { status: "failed", paymentStatus: "unpaid" } }
    );
  }

  const cancelledOrder = await Order.findById(order._id);
  return {
    alreadyProcessed: false,
    order: cancelledOrder,
    redirectUrl: getFrontendResultUrl("cancel", { tranId: order.tranId, orderId: String(order._id), reason: "payment_cancelled" }),
  };
}

export async function getMyPayments(authUser, query = {}) {
  const email = authUser?.email;
  if (!email) throw new AppError(401, "Unauthorized: invalid or missing token.");

  const filter = { buyerEmail: email };
  if (query.status !== undefined && query.status !== "") {
    const allowed = ["VALID", "FAILED", "CANCELLED"];
    if (typeof query.status !== "string" || !allowed.includes(query.status)) {
      throw new AppError(400, "Validation failed.", { status: `status must be one of: ${allowed.join(", ")}.` });
    }
    filter.status = query.status;
  }

  return Payment.find(filter).sort({ createdAt: -1, _id: -1 });
}

export async function initiatePaymentForExistingOrder(authUser, orderId) {
  validateObjectId(orderId, "orderId");
  const order = await Order.findById(orderId);
  if (!order) throw new AppError(404, "Order not found.");
  if (!authUser?.email || order.buyerEmail !== authUser.email) {
    throw new AppError(403, "Forbidden: you do not own this order.");
  }
  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    throw new AppError(409, "Only pending unpaid orders can be paid.");
  }

  const payment = await initiateSslPaymentForOrder(order, authUser);
  return { order, payment };
}
