import mongoose from "mongoose";
import crypto from "node:crypto";
import { Batch } from "../batch/batch.model.js";
import { Order } from "../order/order.model.js";
import { Payment } from "./payment.model.js";
import { AppError } from "../../utils/AppError.js";
import { validateObjectId } from "../../utils/validation.js";
import { isHarvestDateTodayOrPast } from "../../utils/harvestDate.js";

const SSLCOMMERZ_INIT_URL = "https://sandbox.sslcommerz.com/gwprocess/v4/api.php";
const SSLCOMMERZ_VALIDATION_URL = "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php";
// Official server-side transaction query API (Transaction Query by tran_id).
// Used to verify fail/cancel callbacks because redirect/IPN callbacks themselves
// are not cryptographically signed by SSLCommerz in the documented v4 flow.
const SSLCOMMERZ_TRANS_QUERY_URL = "https://sandbox.sslcommerz.com/validator/api/merchantTransIDvalidationAPI.php";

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

  // Use the same Asia/Dhaka calendar-date rule as batch validation (today or past is not allowed).
  if (isHarvestDateTodayOrPast(batch.harvestDate)) {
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
    const err = new AppError(502, "Failed to connect to payment gateway.");
    err.gatewaySessionMayExist = true; // no response received; ambiguous
    throw err;
  }

  let data;
  try {
    data = await parseSslResponse(response);
  } catch (parseErr) {
    // Got a response but could not parse it; ambiguous.
    if (parseErr instanceof AppError) parseErr.gatewaySessionMayExist = true;
    throw parseErr;
  }
  const gatewayUrl = data?.GatewayPageURL || data?.redirectGatewayURL;
  if (!response.ok || !gatewayUrl) {
    // Gateway responded but rejected initialization; no session URL was issued.
    const reason = typeof data?.failedreason === "string" && data.failedreason
      ? data.failedreason
      : "Payment gateway could not initialize the transaction.";
    const err = new AppError(502, reason);
    err.gatewaySessionMayExist = false;
    throw err;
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

  const status = String(data?.status || "").trim().toUpperCase();

  // Never trust callback data for state mutation. Only treat the gateway
  // validation as authoritative for this order when the response matches the
  // requested val_id + tran_id and the server-side order amount/currency (BDT).
  if (String(data?.tran_id || "") !== String(tranId)) {
    return { valid: false, trustedMatch: false, data, reason: "Transaction ID mismatch." };
  }

  const responseValId = data?.val_id;
  if (typeof responseValId !== "string" || !responseValId.trim()) {
    return { valid: false, trustedMatch: false, data, reason: "Validation ID missing from gateway response." };
  }
  if (responseValId.trim() !== String(valId)) {
    return { valid: false, trustedMatch: false, data, reason: "Validation ID mismatch." };
  }

  const hasAmount = data?.amount !== undefined && data?.amount !== null && data?.amount !== "";
  const hasCurrencyAmount = data?.currency_amount !== undefined && data?.currency_amount !== null && data?.currency_amount !== "";
  if (!hasAmount && !hasCurrencyAmount) {
    return { valid: false, trustedMatch: false, data, reason: "Payment amount missing from gateway response." };
  }
  const validatedAmount = hasAmount ? data.amount : data.currency_amount;
  const numericAmount = Number(validatedAmount);
  if (!Number.isFinite(numericAmount) || !amountsMatch(numericAmount, expectedAmount)) {
    return { valid: false, trustedMatch: false, data, reason: "Payment amount mismatch." };
  }

  if (typeof data?.currency !== "string" || !data.currency.trim()) {
    return { valid: false, trustedMatch: false, data, reason: "Payment currency missing from gateway response." };
  }
  const currency = data.currency.trim().toUpperCase();
  if (currency !== "BDT") {
    return { valid: false, trustedMatch: false, data, reason: "Payment currency mismatch." };
  }

  const validStatuses = new Set(["VALID", "VALIDATED"]);
  if (validStatuses.has(status)) {
    return { valid: true, trustedMatch: true, data };
  }

  // Only a verified, matching, terminal non-success status may be recorded as
  // a failed/cancelled attempt. Unknown/ambiguous statuses are not trusted.
  const terminalFailureStatuses = new Set(["FAILED", "CANCELLED", "EXPIRED", "UNATTEMPTED"]);
  if (terminalFailureStatuses.has(status)) {
    return {
      valid: false,
      trustedMatch: true,
      trustedTerminalFailure: true,
      data,
      reason: `Payment is not valid (status: ${data?.status || "unknown"}).`,
    };
  }

  return {
    valid: false,
    trustedMatch: true,
    trustedTerminalFailure: false,
    data,
    reason: `Payment is not valid (status: ${data?.status || "unknown"}).`,
  };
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
    // Untrusted/mismatched/ambiguous validation result: do NOT mutate the order
    // and do NOT create a payment record. This prevents forged or mismatched
    // success callbacks from interfering with a genuine payment attempt.
    if (!validation.trustedTerminalFailure) {
      const safeOrder = await Order.findById(order._id);
      return {
        alreadyProcessed: Boolean(
          safeOrder &&
          ((safeOrder.status === "confirmed" && safeOrder.paymentStatus === "paid") ||
            (safeOrder.status === "cancelled" && safeOrder.paymentStatus === "refund_pending") ||
            (safeOrder.status === "failed" && safeOrder.paymentStatus === "unpaid"))
        ),
        ignored: true,
        verified: false,
        paymentValid: false,
        reason: validation.reason,
        order: safeOrder || order,
        redirectUrl: getFrontendResultUrl("fail", {
          tranId: order.tranId,
          orderId: String(order._id),
          reason: "unverified_callback",
        }),
      };
    }

    // Authoritative SSLCommerz validation confirms this val_id/tran_id matches
    // the server-side order amount+BDT and is genuinely terminal non-success.
    // Record the terminal outcome atomically and only when the order is still
    // payable; never overwrite confirmed/paid or refund_pending states.
    const gatewayValId = typeof validation.data?.val_id === "string" && validation.data.val_id.trim()
      ? validation.data.val_id.trim()
      : undefined;
    const gatewayCardType = typeof validation.data?.card_type === "string" && validation.data.card_type.trim()
      ? validation.data.card_type
      : undefined;
    const terminalStatus = String(validation.data?.status || "").trim().toUpperCase();
    const recordStatus = gatewayStatusToPaymentRecordStatus(terminalStatus);
    if (recordStatus !== "FAILED" && recordStatus !== "CANCELLED") {
      const safeOrder = await Order.findById(order._id);
      return {
        alreadyProcessed: false,
        ignored: true,
        verified: false,
        paymentValid: false,
        reason: validation.reason,
        order: safeOrder || order,
        redirectUrl: getFrontendResultUrl("fail", {
          tranId: order.tranId,
          orderId: String(order._id),
          reason: "unverified_callback",
        }),
      };
    }

    const outcome = await runInTransaction(async (session) => {
      const freshOrder = await Order.findOne({ _id: order._id }).session(session);
      if (!freshOrder) {
        throw new AppError(404, "Order not found for this transaction.");
      }

      if (freshOrder.status === "confirmed" && freshOrder.paymentStatus === "paid") {
        return { type: "already_confirmed", order: freshOrder };
      }

      if (freshOrder.paymentStatus === "refund_pending") {
        return { type: "refund_pending", order: freshOrder };
      }

      if (freshOrder.status === "pending" && freshOrder.paymentStatus === "unpaid") {
        const updateResult = await Order.updateOne(
          { _id: freshOrder._id, status: "pending", paymentStatus: "unpaid", tranId: freshOrder.tranId },
          { $set: { status: "failed", paymentStatus: "unpaid" } },
          { session }
        );

        if (updateResult.modifiedCount === 1) {
          const { payment } = await ensurePaymentRecord({
            order: freshOrder,
            tranId: freshOrder.tranId,
            valId: gatewayValId,
            amount: freshOrder.totalAmount,
            currency: "BDT",
            status: recordStatus,
            cardType: gatewayCardType,
            session,
          });
          const updatedOrder = await Order.findById(freshOrder._id).session(session);
          return { type: "terminal_recorded", order: updatedOrder || { ...freshOrder, status: "failed", paymentStatus: "unpaid" }, payment, recordStatus };
        }

        const racedOrder = await Order.findById(freshOrder._id).session(session);
        if (racedOrder?.status === "confirmed" && racedOrder?.paymentStatus === "paid") {
          return { type: "already_confirmed", order: racedOrder };
        }
        if (racedOrder?.paymentStatus === "refund_pending") {
          return { type: "refund_pending", order: racedOrder };
        }
        if (racedOrder?.status === "failed" && racedOrder?.paymentStatus === "unpaid") {
          const existingFailed = await Payment.findOne({ tranId: racedOrder.tranId, status: "FAILED" }).session(session);
          const existingCancelled = existingFailed ? null : await Payment.findOne({ tranId: racedOrder.tranId, status: "CANCELLED" }).session(session);
          const existingTerminal = existingFailed || existingCancelled;
          return { type: "already_failed", order: racedOrder, payment: existingTerminal, recordStatus: existingTerminal?.status };
        }
        return { type: "not_payable", order: racedOrder || freshOrder };
      }

      if (freshOrder.status === "failed" && freshOrder.paymentStatus === "unpaid") {
        // Guard: only record a terminal outcome when the order is STILL
        // failed/unpaid in this transaction. This prevents a stale snapshot from
        // inserting a misleading terminal record after a concurrent valid success
        // confirms the order (which would leave both VALID and FAILED/CANCELLED).
        const guard = await Order.updateOne(
          { _id: freshOrder._id, status: "failed", paymentStatus: "unpaid", tranId: freshOrder.tranId },
          { $set: { status: "failed", paymentStatus: "unpaid" } },
          { session }
        );
        const stillFailedUnpaid = (guard.matchedCount ?? guard.modifiedCount ?? 0) > 0;
        if (!stillFailedUnpaid) {
          const racedOrder = await Order.findById(freshOrder._id).session(session);
          if (racedOrder?.status === "confirmed" && racedOrder?.paymentStatus === "paid") {
            return { type: "already_confirmed", order: racedOrder };
          }
          if (racedOrder?.paymentStatus === "refund_pending") {
            return { type: "refund_pending", order: racedOrder };
          }
          return { type: "not_payable", order: racedOrder || freshOrder };
        }

        const { payment } = await ensurePaymentRecord({
          order: freshOrder,
          tranId: freshOrder.tranId,
          valId: gatewayValId,
          amount: freshOrder.totalAmount,
          currency: "BDT",
          status: recordStatus,
          cardType: gatewayCardType,
          session,
        });
        return { type: "already_failed", order: freshOrder, payment, recordStatus };
      }

      return { type: "not_payable", order: freshOrder };
    });

    if (outcome.type === "already_confirmed") {
      return {
        alreadyProcessed: true,
        verified: true,
        paymentValid: false,
        reason: validation.reason,
        order: outcome.order,
        redirectUrl: getFrontendResultUrl("success", { tranId: outcome.order.tranId, orderId: String(outcome.order._id) }),
      };
    }
    if (outcome.type === "refund_pending") {
      return {
        alreadyProcessed: true,
        verified: true,
        paymentValid: false,
        reason: validation.reason,
        order: outcome.order,
        redirectUrl: getFrontendResultUrl("fail", { tranId: outcome.order.tranId, orderId: String(outcome.order._id), reason: "refund_pending" }),
      };
    }
    if (outcome.type === "terminal_recorded") {
      return {
        alreadyProcessed: false,
        verified: true,
        paymentValid: false,
        reason: validation.reason,
        order: outcome.order,
        paymentStatusRecorded: outcome.recordStatus,
        redirectUrl: getFrontendResultUrl("fail", { tranId: order.tranId, orderId: String(order._id), reason: "validation_failed" }),
      };
    }
    if (outcome.type === "already_failed") {
      return {
        alreadyProcessed: true,
        verified: true,
        paymentValid: false,
        reason: validation.reason,
        order: outcome.order,
        paymentStatusRecorded: outcome.recordStatus,
        redirectUrl: getFrontendResultUrl("fail", { tranId: order.tranId, orderId: String(order._id), reason: "validation_failed" }),
      };
    }

    return {
      alreadyProcessed: true,
      verified: true,
      paymentValid: false,
      reason: validation.reason,
      order: outcome.order,
      redirectUrl: getFrontendResultUrl("fail", { tranId: order.tranId, orderId: String(order._id), reason: "order_not_payable" }),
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

async function queryGatewayTransactionsByTranId(tranId) {
  const { storeId, storePasswd } = getSslCredentials();
  const url = new URL(SSLCOMMERZ_TRANS_QUERY_URL);
  url.searchParams.set("tran_id", tranId);
  url.searchParams.set("store_id", storeId);
  url.searchParams.set("store_passwd", storePasswd);
  url.searchParams.set("format", "json");

  let response;
  try {
    response = await fetch(url.toString(), { method: "GET" });
  } catch {
    throw new AppError(502, "Failed to connect to payment verification service.");
  }

  const data = await parseSslResponse(response);
  if (!response.ok) {
    throw new AppError(502, "Payment verification request failed.");
  }
  return data;
}

function pickGatewayElementsForTranId(data, tranId) {
  const elements = Array.isArray(data?.element) ? data.element : [];
  return elements.filter((el) => String(el?.tran_id || "") === String(tranId));
}

function elementAmountMatchesOrder(el, expectedAmount) {
  // Defensively verify amount when the gateway provides it.
  const raw = el?.amount ?? el?.currency_amount;
  if (raw === undefined || raw === null || raw === "") return true; // not provided
  const num = Number(raw);
  if (!Number.isFinite(num)) return false;
  return amountsMatch(num, expectedAmount);
}

function elementCurrencyMatchesExpected(el) {
  // If currency is present, it must match BDT (our only supported currency).
  const cur = el?.currency ?? el?.currency_type;
  if (cur === undefined || cur === null || cur === "") return true;
  const normalized = String(cur).trim().toUpperCase();
  if (!normalized) return true;
  return normalized === "BDT";
}

function gatewayStatusToPaymentRecordStatus(gatewayStatus) {
  const s = String(gatewayStatus || "").trim().toUpperCase();
  if (s === "FAILED") return "FAILED";
  // CANCELLED is the only other terminal non-success status in our schema.
  // EXPIRED/UNATTEMPTED are gateway terminal states that map to CANCELLED record status.
  if (s === "CANCELLED" || s === "EXPIRED" || s === "UNATTEMPTED") return "CANCELLED";
  return null;
}

async function verifyFailOrCancelWithGateway({ tranId, order, expectedStatuses }) {
  // Official server-side verification: Transaction Query by tran_id.
  // We never trust callback POST fields for state mutation.
  const data = await queryGatewayTransactionsByTranId(tranId);

  if (String(data?.APIConnect || "").toUpperCase() !== "DONE") {
    return { verified: false, reason: "gateway_api_not_connected", data };
  }

  const matches = pickGatewayElementsForTranId(data, tranId);
  if (matches.length === 0) {
    return { verified: false, reason: "no_matching_transaction", data };
  }

  const normalized = matches.map((el) => ({
    el,
    status: String(el?.status || "").trim().toUpperCase(),
  }));

  // If gateway shows any VALID/VALIDATED record for this tran_id, do not treat
  // as fail/cancel. This prevents forged fail/cancel downgrades.
  const hasValid = normalized.some((m) => m.status === "VALID" || m.status === "VALIDATED");
  if (hasValid) {
    return { verified: false, gatewaySaysPaid: true, reason: "gateway_reports_valid", data, matches };
  }

  // Accept only explicit, matching, non-success terminal statuses for this endpoint.
  const acceptable = new Set(expectedStatuses.map((s) => String(s).toUpperCase()));
  const matched = normalized.find((m) => {
    if (!acceptable.has(m.status)) return false;
    if (!elementAmountMatchesOrder(m.el, order.totalAmount)) return false;
    if (!elementCurrencyMatchesExpected(m.el)) return false;
    return true;
  });

  if (!matched) {
    return { verified: false, reason: "no_matching_terminal_status", data, matches };
  }

  return { verified: true, data, element: matched.el, status: matched.status };
}

async function handleTerminalCallback(payloadBody, config) {
  const { expectedGatewayStatuses, redirectType, processedReason } = config;
  const payload = extractCallbackPayload(payloadBody);
  if (!payload.tranId) throw new AppError(400, "Missing transaction ID.");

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

  // If already marked failed/unpaid and any terminal payment record exists for
  // this tranId, treat as already processed (idempotent). Do not mutate or
  // create records from an unverified callback.
  if (order.status === "failed" && order.paymentStatus === "unpaid") {
    const existingFailed = await Payment.findOne({ tranId: order.tranId, status: "FAILED" });
    const existingCancelled = existingFailed ? null : await Payment.findOne({ tranId: order.tranId, status: "CANCELLED" });
    const existingTerminal = existingFailed || existingCancelled;
    if (existingTerminal) {
      return {
        alreadyProcessed: true,
        order,
        redirectUrl: getFrontendResultUrl(redirectType, { tranId: order.tranId, orderId: String(order._id), reason: processedReason }),
      };
    }
    // Fall through to gateway verification to safely reconcile missing record.
  }

  // Verify with SSLCommerz Transaction Query API (server-side, credentialed).
  // Do NOT trust callback amount/currency/val_id/card_type/status for mutation.
  const verification = await verifyFailOrCancelWithGateway({
    tranId: order.tranId,
    order,
    expectedStatuses: expectedGatewayStatuses,
  });

  if (verification.gatewaySaysPaid) {
    // Gateway indicates this tran_id is VALID/VALIDATED; never downgrade.
    // Do not confirm here (success flow owns confirmation via val_id validation).
    return {
      alreadyProcessed: true,
      order,
      verified: false,
      reason: verification.reason,
      redirectUrl: getFrontendResultUrl("fail", {
        tranId: order.tranId,
        orderId: String(order._id),
        reason: "gateway_reports_valid",
      }),
    };
  }

  if (!verification.verified) {
    // Unverified/forged/ambiguous callback: no state change, no misleading record.
    return {
      alreadyProcessed: false,
      verified: false,
      ignored: true,
      reason: verification.reason,
      order,
      redirectUrl: getFrontendResultUrl(redirectType, {
        tranId: order.tranId,
        orderId: String(order._id),
        reason: "unverified_callback",
      }),
    };
  }

  const gatewayElement = verification.element || {};
  // Record status MUST come from verified gateway status (never callback POST, never route name).
  const recordStatus = gatewayStatusToPaymentRecordStatus(verification.status);
  if (recordStatus !== "FAILED" && recordStatus !== "CANCELLED") {
    return {
      alreadyProcessed: false,
      verified: false,
      ignored: true,
      reason: "unsupported_gateway_status",
      order,
      redirectUrl: getFrontendResultUrl(redirectType, {
        tranId: order.tranId,
        orderId: String(order._id),
        reason: "unverified_callback",
      }),
    };
  }

  // Atomically transition pending/unpaid -> failed/unpaid and persist the
  // corresponding terminal Payment record in the SAME transaction.
  // If another callback already confirmed/paid or moved to refund_pending,
  // do not create a misleading terminal record.
  const outcome = await runInTransaction(async (session) => {
    const freshOrder = await Order.findOne({ _id: order._id }).session(session);
    if (!freshOrder) {
      throw new AppError(404, "Order not found for this transaction.");
    }

    if (freshOrder.status === "confirmed" && freshOrder.paymentStatus === "paid") {
      return { type: "already_confirmed", order: freshOrder };
    }

    if (freshOrder.paymentStatus === "refund_pending") {
      return { type: "refund_pending", order: freshOrder };
    }

    if (freshOrder.status === "pending" && freshOrder.paymentStatus === "unpaid") {
      // Conditional transition: only move pending/unpaid -> failed/unpaid.
      const updateResult = await Order.updateOne(
        { _id: freshOrder._id, status: "pending", paymentStatus: "unpaid", tranId: freshOrder.tranId },
        { $set: { status: "failed", paymentStatus: "unpaid" } },
        { session }
      );

      if (updateResult.modifiedCount === 1) {
        // Transition succeeded in this transaction: create matching terminal record.
        const { payment } = await ensurePaymentRecord({
          order: freshOrder,
          tranId: freshOrder.tranId,
          valId: typeof gatewayElement.val_id === "string" && gatewayElement.val_id ? gatewayElement.val_id : undefined,
          amount: freshOrder.totalAmount,
          currency: "BDT",
          status: recordStatus,
          cardType: typeof gatewayElement.card_type === "string" && gatewayElement.card_type ? gatewayElement.card_type : undefined,
          session,
        });
        const updatedOrder = await Order.findById(freshOrder._id).session(session);
        return { type: "terminal_recorded", order: updatedOrder || { ...freshOrder, status: "failed", paymentStatus: "unpaid" }, payment, recordStatus };
      }

      // CAS lost: re-read and fall through to safe handling below.
      const racedOrder = await Order.findById(freshOrder._id).session(session);
      if (racedOrder?.status === "confirmed" && racedOrder?.paymentStatus === "paid") {
        return { type: "already_confirmed", order: racedOrder };
      }
      if (racedOrder?.paymentStatus === "refund_pending") {
        return { type: "refund_pending", order: racedOrder };
      }
      if (racedOrder?.status === "failed" && racedOrder?.paymentStatus === "unpaid") {
        // Another terminal callback won the race and already recorded appropriately.
        const existingFailed = await Payment.findOne({ tranId: racedOrder.tranId, status: "FAILED" }).session(session);
        const existingCancelled = existingFailed ? null : await Payment.findOne({ tranId: racedOrder.tranId, status: "CANCELLED" }).session(session);
        const existingTerminal = existingFailed || existingCancelled;
        return { type: "already_failed", order: racedOrder, payment: existingTerminal, recordStatus: existingTerminal?.status };
      }
      return { type: "not_payable", order: racedOrder || freshOrder };
    }

    if (freshOrder.status === "failed" && freshOrder.paymentStatus === "unpaid") {
      // Reconciliation: order is already failed/unpaid but may be missing a terminal record.
      // Guard against stale snapshots so a concurrent valid success cannot leave a misleading
      // terminal record alongside a confirmed/paid order.
      const guard = await Order.updateOne(
        { _id: freshOrder._id, status: "failed", paymentStatus: "unpaid", tranId: freshOrder.tranId },
        { $set: { status: "failed", paymentStatus: "unpaid" } },
        { session }
      );
      const stillFailedUnpaid = (guard.matchedCount ?? guard.modifiedCount ?? 0) > 0;
      if (!stillFailedUnpaid) {
        const racedOrder = await Order.findById(freshOrder._id).session(session);
        if (racedOrder?.status === "confirmed" && racedOrder?.paymentStatus === "paid") {
          return { type: "already_confirmed", order: racedOrder };
        }
        if (racedOrder?.paymentStatus === "refund_pending") {
          return { type: "refund_pending", order: racedOrder };
        }
        return { type: "not_payable", order: racedOrder || freshOrder };
      }

      const { payment } = await ensurePaymentRecord({
        order: freshOrder,
        tranId: freshOrder.tranId,
        valId: typeof gatewayElement.val_id === "string" && gatewayElement.val_id ? gatewayElement.val_id : undefined,
        amount: freshOrder.totalAmount,
        currency: "BDT",
        status: recordStatus,
        cardType: typeof gatewayElement.card_type === "string" && gatewayElement.card_type ? gatewayElement.card_type : undefined,
        session,
      });
      return { type: "already_failed", order: freshOrder, payment, recordStatus };
    }

    return { type: "not_payable", order: freshOrder };
  });

  if (outcome.type === "already_confirmed") {
    return {
      alreadyProcessed: true,
      verified: true,
      order: outcome.order,
      redirectUrl: getFrontendResultUrl("success", { tranId: outcome.order.tranId, orderId: String(outcome.order._id) }),
    };
  }

  if (outcome.type === "refund_pending") {
    return {
      alreadyProcessed: true,
      verified: true,
      order: outcome.order,
      redirectUrl: getFrontendResultUrl("fail", { tranId: outcome.order.tranId, orderId: String(outcome.order._id), reason: "refund_pending" }),
    };
  }

  if (outcome.type === "terminal_recorded") {
    return {
      alreadyProcessed: false,
      verified: true,
      order: outcome.order,
      paymentStatusRecorded: outcome.recordStatus,
      redirectUrl: getFrontendResultUrl(redirectType, { tranId: order.tranId, orderId: String(order._id), reason: processedReason }),
    };
  }

  if (outcome.type === "already_failed") {
    return {
      alreadyProcessed: true,
      verified: true,
      order: outcome.order,
      paymentStatusRecorded: outcome.recordStatus,
      redirectUrl: getFrontendResultUrl(redirectType, { tranId: order.tranId, orderId: String(order._id), reason: processedReason }),
    };
  }

  return {
    alreadyProcessed: true,
    verified: true,
    order: outcome.order,
    redirectUrl: getFrontendResultUrl("fail", { tranId: order.tranId, orderId: String(order._id), reason: "order_not_payable" }),
  };
}

export async function handlePaymentFail(payloadBody) {
  // Fail callback: accept verified terminal non-success gateway statuses.
  // Record status is derived from verified gateway status (never route name / POST body).
  return handleTerminalCallback(payloadBody, {
    expectedGatewayStatuses: ["FAILED", "CANCELLED"],
    redirectType: "fail",
    processedReason: "payment_failed",
  });
}

export async function handlePaymentCancel(payloadBody) {
  // Cancel callback: accept verified terminal non-success gateway statuses.
  // Record status is derived from verified gateway status (never route name / POST body).
  return handleTerminalCallback(payloadBody, {
    expectedGatewayStatuses: ["CANCELLED", "FAILED", "EXPIRED", "UNATTEMPTED"],
    redirectType: "cancel",
    processedReason: "payment_cancelled",
  });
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

function generateTranId() {
  return `KH-${Date.now()}-${crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
}

function isTerminalGatewayStatus(status) {
  const s = String(status || "").trim().toUpperCase();
  return ["FAILED", "CANCELLED", "EXPIRED", "UNATTEMPTED"].includes(s);
}

async function assertCurrentAttemptSafeToReplace(order) {
  // failed/unpaid means a verified fail/cancel callback already marked this attempt terminal.
  if (order.status === "failed" && order.paymentStatus === "unpaid") {
    return;
  }

  if (!(order.status === "pending" && order.paymentStatus === "unpaid")) {
    throw new AppError(409, "Only pending or failed unpaid orders can be paid/retried.");
  }

  // Pending/unpaid may still have an active gateway session (or an ambiguous init).
  // Only allow a new attempt when the current tranId is safely known terminal.
  const existingTerminal = await Payment.findOne({
    tranId: order.tranId,
    status: { $in: ["FAILED", "CANCELLED"] },
  }).select("_id status");
  if (existingTerminal) {
    return;
  }

  // Use official SSLCommerz Transaction Query by tran_id (server-side, credentialed).
  // Do not guess: if the gateway state is ambiguous/unreachable, block retry.
  let data;
  try {
    data = await queryGatewayTransactionsByTranId(order.tranId);
  } catch (err) {
    // Ambiguous (network/gateway error): we cannot prove no active session exists.
    if (err instanceof AppError && err.statusCode === 502) {
      throw new AppError(409, "Current payment attempt cannot be verified as inactive. Please wait and try again.");
    }
    throw err;
  }

  if (String(data?.APIConnect || "").toUpperCase() !== "DONE") {
    throw new AppError(409, "Current payment attempt cannot be verified as inactive. Please wait and try again.");
  }

  const matches = pickGatewayElementsForTranId(data, order.tranId);
  if (matches.length === 0) {
    // No transaction found for this tran_id: no active gateway session is known.
    return;
  }

  const hasValid = matches.some((el) => {
    const s = String(el?.status || "").trim().toUpperCase();
    return s === "VALID" || s === "VALIDATED";
  });
  if (hasValid) {
    throw new AppError(409, "A payment for this order is already validated. Please refresh order status.");
  }

  const hasPending = matches.some((el) => String(el?.status || "").trim().toUpperCase() === "PENDING");
  if (hasPending) {
    throw new AppError(409, "A payment attempt is already in progress. Please wait or complete it.");
  }

  const allTerminal = matches.every((el) => isTerminalGatewayStatus(el?.status));
  if (!allTerminal) {
    // Unknown/ambiguous gateway statuses: do not risk a second active session.
    throw new AppError(409, "Current payment attempt state is ambiguous. Please wait and try again.");
  }
}

export async function initiatePaymentForExistingOrder(authUser, orderId) {
  validateObjectId(orderId, "orderId");
  const order = await Order.findById(orderId);
  if (!order) throw new AppError(404, "Order not found.");
  if (!authUser?.email || order.buyerEmail !== authUser.email) {
    throw new AppError(403, "Forbidden: you do not own this order.");
  }

  const isRetryable =
    (order.status === "pending" && order.paymentStatus === "unpaid") ||
    (order.status === "failed" && order.paymentStatus === "unpaid");
  if (!isRetryable) {
    throw new AppError(409, "Only pending or failed unpaid orders can be paid/retried.");
  }

  // Prevent creating a second active gateway session when the current attempt may still be active.
  await assertCurrentAttemptSafeToReplace(order);

  // Create a fresh attempt: new unique tranId and (for failed) restore to pending/unpaid.
  // Atomic CAS prevents concurrent retries from overwriting each other's tranId.
  let activeOrder = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const newTranId = generateTranId();
    try {
      activeOrder = await Order.findOneAndUpdate(
        {
          _id: order._id,
          buyerEmail: order.buyerEmail,
          tranId: order.tranId,
          $or: [
            { status: "pending", paymentStatus: "unpaid" },
            { status: "failed", paymentStatus: "unpaid" },
          ],
        },
        {
          $set: {
            tranId: newTranId,
            status: "pending",
            paymentStatus: "unpaid",
          },
        },
        { new: true }
      );
      break;
    } catch (error) {
      // Extremely rare tranId collision on unique index: retry once with a new tranId.
      if (error?.code === 11000 && error?.keyPattern?.tranId && attempt === 0) {
        continue;
      }
      throw error;
    }
  }

  if (!activeOrder) {
    throw new AppError(409, "This order cannot be retried right now. Please refresh and try again.");
  }

  // Initiate SSLCommerz for the new attempt.
  // - Definite init failure (gateway rejected / pre-validation): revert order to previous
  //   attempt so it remains retryable without ambiguity.
  // - Ambiguous network/parse failure: keep pending/unpaid with new tranId; do NOT assume
  //   no session was created. Future retries are blocked until gateway query proves terminal/absent.
  try {
    const payment = await initiateSslPaymentForOrder(activeOrder, authUser);
    return { order: activeOrder, payment };
  } catch (err) {
    if (err?.gatewaySessionMayExist === true) {
      throw err;
    }
    // Definite failure: no gateway session was created. Revert to previous state.
    await Order.updateOne(
      { _id: order._id, tranId: activeOrder.tranId, status: "pending", paymentStatus: "unpaid" },
      { $set: { tranId: order.tranId, status: order.status, paymentStatus: order.paymentStatus } }
    );
    const reverted = await Order.findById(order._id);
    err.order = reverted || order;
    throw err;
  }
}
