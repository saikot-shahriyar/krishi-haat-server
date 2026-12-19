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
  } catch (error) {
    // Safe diagnostic only: no credentials, payload, or personal data.
    console.error("[sslcommerz:init] connection failed", {
      httpStatus: null,
      errorCategory: error?.name || "ConnectionError",
      message: typeof error?.message === "string" ? error.message : "Connection failed",
    });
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

  const responseValId = data?.val_id;
  if (typeof responseValId !== "string" || !responseValId.trim()) {
    return { valid: false, data, reason: "Validation ID missing from gateway response." };
  }
  if (responseValId.trim() !== String(valId)) {
    return { valid: false, data, reason: "Validation ID mismatch." };
  }

  const hasAmount = data?.amount !== undefined && data?.amount !== null && data?.amount !== "";
  const hasCurrencyAmount = data?.currency_amount !== undefined && data?.currency_amount !== null && data?.currency_amount !== "";
  if (!hasAmount && !hasCurrencyAmount) {
    return { valid: false, data, reason: "Payment amount missing from gateway response." };
  }
  const validatedAmount = hasAmount ? data.amount : data.currency_amount;
  const numericAmount = Number(validatedAmount);
  if (!Number.isFinite(numericAmount) || !amountsMatch(numericAmount, expectedAmount)) {
    return { valid: false, data, reason: "Payment amount mismatch." };
  }

  if (typeof data?.currency !== "string" || !data.currency.trim()) {
    return { valid: false, data, reason: "Payment currency missing from gateway response." };
  }
  const currency = data.currency.trim().toUpperCase();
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

function isTransactionUnsupportedError(err) {
  const msg = String(err?.message || "");
  return (
    err?.code === 20 ||
    /Transaction numbers are only allowed on a replica set member or mongos/i.test(msg) ||
    /Transaction support is not available/i.test(msg)
  );
}

function isDuplicateKeyError(err) {
  return err?.code === 11000;
}

async function ensurePaymentRecord({ order, tranId, valId, amount, currency, status, cardType, session = null }) {
  // Atomic upsert prevents duplicate payment rows during concurrent callbacks.
  // Unique DB index on { tranId, status } is the final guard.
  const filter = { tranId, status };
  const update = {
    $setOnInsert: {
      orderId: order._id,
      batchId: order.batchId,
      tranId,
      amount: toAmount(amount ?? order.totalAmount),
      currency: currency || "BDT",
      status,
      buyerEmail: order.buyerEmail,
      operatorEmail: order.operatorEmail,
      cropName: order.cropName,
      createdAt: new Date(),
    },
  };

  const set = {};
  if (valId) set.valId = valId;
  if (cardType) set.cardType = cardType;
  if (Object.keys(set).length > 0) update.$set = set;

  const options = {
    upsert: true,
    new: true,
    setDefaultsOnInsert: true,
  };
  if (session) options.session = session;

  try {
    const payment = await Payment.findOneAndUpdate(filter, update, options);
    return { payment, created: false };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const existing = await Payment.findOne(filter, null, session ? { session } : {});
      if (existing) {
        const patch = {};
        if (valId && !existing.valId) patch.valId = valId;
        if (cardType && !existing.cardType) patch.cardType = cardType;
        if (Object.keys(patch).length > 0) {
          await Payment.updateOne({ _id: existing._id }, { $set: patch }, session ? { session } : {});
          Object.assign(existing, patch);
        }
        return { payment: existing, created: false };
      }
    }
    throw error;
  }
}

async function runInTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (err) {
    // Do NOT fall back to unsafe sequential updates: partial stock/order/payment
    // writes could leave the system inconsistent.
    if (isTransactionUnsupportedError(err)) {
      throw new AppError(
        503,
        "Payment processing is temporarily unavailable because the database does not support transactions. No order was confirmed and no stock was deducted."
      );
    }
    throw err;
  } finally {
    await session.endSession();
  }
}

function isConfirmableOrder(order) {
  // pending/unpaid is the normal case.
  // failed/unpaid is also accepted so a prior fail/cancel callback cannot block
  // a later genuinely validated success callback (we never trust callback POST data alone).
  return (
    order &&
    ((order.status === "pending" && order.paymentStatus === "unpaid") ||
      (order.status === "failed" && order.paymentStatus === "unpaid"))
  );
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
    // Ambiguous state: no VALID record found. Continue to validation; do not trust callback data.
  }

  if (!isConfirmableOrder(order)) {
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

  // Never trust callback POST data alone: validate with SSLCommerz first.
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

    // Mark as failed only when still in a payable state (pending/failed + unpaid).
    await Order.updateOne(
      { _id: order._id, status: { $in: ["pending", "failed"] }, paymentStatus: "unpaid" },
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

  // Complete successful payment atomically: verify eligibility, deduct stock,
  // confirm order, and persist VALID payment record in one transaction.
  const outcome = await runInTransaction(async (session) => {
    const freshOrder = await Order.findOne({ _id: order._id }).session(session);
    if (!freshOrder) {
      throw new AppError(404, "Order not found for this transaction.");
    }

    if (freshOrder.status === "confirmed" && freshOrder.paymentStatus === "paid") {
      const existingValid = await Payment.findOne({ tranId: freshOrder.tranId, status: "VALID" }).session(session);
      return { type: "already_confirmed", order: freshOrder, payment: existingValid };
    }

    if (freshOrder.status === "cancelled" && freshOrder.paymentStatus === "refund_pending") {
      const { payment } = await ensurePaymentRecord({
        order: freshOrder,
        tranId: freshOrder.tranId,
        valId,
        amount,
        currency,
        status: "VALID",
        cardType,
        session,
      });
      return { type: "refund_pending", order: freshOrder, payment };
    }

    if (!isConfirmableOrder(freshOrder)) {
      return { type: "not_payable", order: freshOrder };
    }

    // Conditional atomic stock deduction (overselling protection).
    const updatedBatch = await Batch.findOneAndUpdate(
      {
        _id: freshOrder.batchId,
        status: "open",
        availableKg: { $gte: freshOrder.quantityKg },
      },
      { $inc: { availableKg: -freshOrder.quantityKg } },
      { session, new: true }
    );

    if (!updatedBatch) {
      // Validated payment cannot be fulfilled safely. Persist VALID record and
      // mark order for refund review atomically in the same transaction.
      const { payment } = await ensurePaymentRecord({
        order: freshOrder,
        tranId: freshOrder.tranId,
        valId,
        amount,
        currency,
        status: "VALID",
        cardType,
        session,
      });

      await Order.updateOne(
        {
          _id: freshOrder._id,
          $or: [
            { status: "pending", paymentStatus: "unpaid" },
            { status: "failed", paymentStatus: "unpaid" },
            { status: "cancelled", paymentStatus: "refund_pending" },
          ],
        },
        { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
        { session }
      );

      const updatedOrder = await Order.findById(freshOrder._id).session(session);
      return { type: "refund_pending", order: updatedOrder, payment };
    }

    const confirmResult = await Order.updateOne(
      {
        _id: freshOrder._id,
        tranId: freshOrder.tranId,
        $or: [
          { status: "pending", paymentStatus: "unpaid" },
          { status: "failed", paymentStatus: "unpaid" },
        ],
      },
      { $set: { status: "confirmed", paymentStatus: "paid" } },
      { session }
    );

    if (confirmResult.modifiedCount === 0) {
      // Another callback/request won the race. Restore stock and return idempotent result.
      await Batch.updateOne(
        { _id: freshOrder.batchId },
        { $inc: { availableKg: freshOrder.quantityKg } },
        { session }
      );
      const racedOrder = await Order.findById(freshOrder._id).session(session);
      const existingValid = await Payment.findOne({ tranId: freshOrder.tranId, status: "VALID" }).session(session);
      if (racedOrder?.status === "confirmed" && racedOrder?.paymentStatus === "paid") {
        return { type: "already_confirmed", order: racedOrder, payment: existingValid };
      }
      return { type: "not_payable", order: racedOrder, payment: existingValid };
    }

    const { payment } = await ensurePaymentRecord({
      order: freshOrder,
      tranId: freshOrder.tranId,
      valId,
      amount,
      currency,
      status: "VALID",
      cardType,
      session,
    });

    const confirmedOrder = await Order.findById(freshOrder._id).session(session);
    return { type: "confirmed", order: confirmedOrder, payment };
  });

  if (outcome.type === "already_confirmed") {
    return {
      alreadyProcessed: true,
      order: outcome.order,
      payment: outcome.payment,
      redirectUrl: getFrontendResultUrl("success", { tranId: order.tranId, orderId: String(order._id) }),
    };
  }

  if (outcome.type === "confirmed") {
    return {
      alreadyProcessed: false,
      order: outcome.order,
      payment: outcome.payment,
      paymentValid: true,
      stockDeducted: true,
      redirectUrl: getFrontendResultUrl("success", { tranId: order.tranId, orderId: String(order._id) }),
    };
  }

  if (outcome.type === "refund_pending") {
    return {
      alreadyProcessed: false,
      order: outcome.order,
      payment: outcome.payment,
      paymentValid: true,
      stockDeducted: false,
      refundPending: true,
      redirectUrl: getFrontendResultUrl("fail", {
        tranId: order.tranId,
        orderId: String(order._id),
        reason: "stock_unavailable_refund_pending",
      }),
    };
  }

  return {
    alreadyProcessed: true,
    order: outcome.order,
    redirectUrl: getFrontendResultUrl("fail", {
      tranId: order.tranId,
      orderId: String(order._id),
      reason: "order_not_payable",
    }),
  };
}

export async function handlePaymentFail(payloadBody) {
  const payload = extractCallbackPayload(payloadBody);
  const order = await findOrderByTranIdOrThrow(payload.tranId);

  // Never downgrade a confirmed/paid order.
  if (order.status === "confirmed" && order.paymentStatus === "paid") {
    return {
      alreadyProcessed: true,
      order,
      redirectUrl: getFrontendResultUrl("success", { tranId: order.tranId, orderId: String(order._id) }),
    };
  }

  // Preserve validated-payment refund-pending state.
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

  // Only mark as failed when the order is still awaiting payment.
  // This does NOT block a later genuinely validated success callback, because
  // success handling re-validates with SSLCommerz and accepts failed/unpaid.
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

  // Never downgrade a confirmed/paid order.
  if (order.status === "confirmed" && order.paymentStatus === "paid") {
    return {
      alreadyProcessed: true,
      order,
      redirectUrl: getFrontendResultUrl("success", { tranId: order.tranId, orderId: String(order._id) }),
    };
  }

  // Preserve validated-payment refund-pending state.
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

  // Only mark as failed when the order is still awaiting payment.
  // This does NOT block a later genuinely validated success callback.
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
