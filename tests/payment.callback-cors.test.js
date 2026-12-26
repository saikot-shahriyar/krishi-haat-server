import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import mongoose from "mongoose";

import { createCorsMiddleware } from "../middlewares/cors.js";
import { errorHandler } from "../middlewares/errorHandler.js";
import { notFound } from "../middlewares/notFound.js";
import paymentRouter from "../modules/payment/payment.route.js";
import { Batch } from "../modules/batch/batch.model.js";
import { Order } from "../modules/order/order.model.js";
import { Payment } from "../modules/payment/payment.model.js";

function makeOrder(overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId("65f000000000000000000011"),
    batchId: new mongoose.Types.ObjectId("65f000000000000000000012"),
    batchTitle: "Mango Batch",
    cropName: "Mango",
    image: "img",
    harvestDate: new Date("2026-12-30"),
    operatorEmail: "op@example.com",
    farmName: "Farm",
    buyerName: "Buyer",
    buyerEmail: "buyer@example.com",
    buyerPhone: "01700000000",
    deliveryAddress: "Addr",
    deliveryDistrict: "Dhaka",
    quantityKg: 5,
    pricePerKg: 100,
    deliveryCharge: 50,
    totalAmount: 550,
    status: "pending",
    paymentStatus: "unpaid",
    tranId: "KH-CORS-TEST-1",
    createdAt: new Date(),
    ...overrides,
  };
}

function mockSession() {
  return {
    async withTransaction(fn) {
      return fn();
    },
    async endSession() {},
  };
}

let originals;
let orderState;
let batchState;
let paymentRecords;
let validationResponse;
let server;
let baseUrl;

function stubDb() {
  Order.findOne = (query) => {
    const match = () => {
      if (query?.tranId) return query.tranId === orderState.tranId ? { ...orderState } : null;
      if (query?._id) return String(query._id) === String(orderState._id) ? { ...orderState } : null;
      return null;
    };
    const q = Promise.resolve(match());
    q.session = () => Promise.resolve(match());
    return q;
  };
  Order.findById = (id) => {
    const match = String(id) === String(orderState._id) ? { ...orderState } : null;
    const q = Promise.resolve(match);
    q.session = () => Promise.resolve(match);
    return q;
  };
  Order.updateOne = async (filter, update) => {
    const idMatch = !filter._id || String(filter._id) === String(orderState._id);
    const statusOk =
      !filter.status ||
      filter.status === orderState.status ||
      (filter.status.$in && filter.status.$in.includes(orderState.status));
    const payOk =
      !filter.paymentStatus ||
      filter.paymentStatus === orderState.paymentStatus ||
      (filter.paymentStatus.$in && filter.paymentStatus.$in.includes(orderState.paymentStatus));
    const tranOk = !filter.tranId || filter.tranId === orderState.tranId;
    if (idMatch && statusOk && payOk && tranOk) {
      if (update?.$set) Object.assign(orderState, update.$set);
      return { modifiedCount: 1 };
    }
    return { modifiedCount: 0 };
  };
  Batch.findOneAndUpdate = async (filter, update) => {
    if (String(filter._id) !== String(batchState._id)) return null;
    if (filter.status && filter.status !== batchState.status) return null;
    if (filter.availableKg?.$gte !== undefined && batchState.availableKg < filter.availableKg.$gte) {
      return null;
    }
    if (update?.$inc?.availableKg) batchState.availableKg += update.$inc.availableKg;
    return { ...batchState };
  };
  Payment.findOne = (filter) => {
    const rec = paymentRecords.find((p) => p.tranId === filter.tranId && p.status === filter.status) || null;
    const q = Promise.resolve(rec ? { ...rec } : null);
    q.session = () => Promise.resolve(rec ? { ...rec } : null);
    return q;
  };
  Payment.findOneAndUpdate = async (filter, update) => {
    let rec = paymentRecords.find((p) => p.tranId === filter.tranId && p.status === filter.status);
    if (!rec) {
      rec = { _id: new mongoose.Types.ObjectId(), ...update.$setOnInsert, ...(update.$set || {}) };
      paymentRecords.push(rec);
    } else if (update.$set) {
      Object.assign(rec, update.$set);
    }
    return { ...rec };
  };
}

beforeEach(async () => {
  process.env.SSLCOMMERZ_STORE_ID = "store";
  process.env.SSLCOMMERZ_STORE_PASSWORD = "pass";
  process.env.BETTER_AUTH_URL = "https://api.krishihaat.example.com";
  process.env.CLIENT_URL = "https://krishihaat.example.com";
  delete process.env.CLIENT_PAYMENT_SUCCESS_URL;
  delete process.env.CLIENT_PAYMENT_FAIL_URL;
  delete process.env.CLIENT_PAYMENT_CANCEL_URL;

  orderState = makeOrder();
  batchState = { _id: orderState.batchId, status: "open", availableKg: 10 };
  paymentRecords = [];
  validationResponse = {
    status: "VALID",
    tran_id: orderState.tranId,
    val_id: "VAL-CORS-1",
    amount: String(orderState.totalAmount),
    currency: "BDT",
    card_type: "VISA",
  };

  originals = {
    startSession: mongoose.startSession,
    fetch: global.fetch,
    orderFindOne: Order.findOne,
    orderFindById: Order.findById,
    orderUpdateOne: Order.updateOne,
    batchFindOneAndUpdate: Batch.findOneAndUpdate,
    paymentFindOne: Payment.findOne,
    paymentFindOneAndUpdate: Payment.findOneAndUpdate,
  };

  mongoose.startSession = async () => mockSession();
  stubDb();

  const realFetch = originals.fetch;
  global.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url || "";
    if (url.startsWith("https://sandbox.sslcommerz.com/")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify(validationResponse),
      };
    }
    return realFetch(input, init);
  };

  const app = express();
  app.use(createCorsMiddleware(["https://krishihaat.example.com"]));
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.get("/api/orders", (req, res) => {
    res.status(200).json({ success: true, data: [] });
  });
  app.use("/api/payment", paymentRouter);
  app.use("/api/payments", paymentRouter);
  app.use(notFound);
  app.use(errorHandler);

  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  mongoose.startSession = originals.startSession;
  global.fetch = originals.fetch;
  Order.findOne = originals.orderFindOne;
  Order.findById = originals.orderFindById;
  Order.updateOne = originals.orderUpdateOne;
  Batch.findOneAndUpdate = originals.batchFindOneAndUpdate;
  Payment.findOne = originals.paymentFindOne;
  Payment.findOneAndUpdate = originals.paymentFindOneAndUpdate;
});

test("SSLCommerz success callback without Origin header reaches handler and confirms order", async () => {
  const res = await fetch(`${baseUrl}/api/payment/success`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ tran_id: orderState.tranId, val_id: "VAL-CORS-1" }).toString(),
    redirect: "manual",
  });

  assert.equal(res.status, 302);
  assert.match(res.headers.get("location") || "", /^https:\/\/krishihaat\.example\.com\/payment\/success/);
  assert.equal(orderState.status, "confirmed");
  assert.equal(orderState.paymentStatus, "paid");
  assert.equal(batchState.availableKg, 5);
});

test("SSLCommerz success callback with sandbox.sslcommerz.com Origin reaches handler and does not weaken CORS", async () => {
  const res = await fetch(`${baseUrl}/api/payment/success`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "https://sandbox.sslcommerz.com",
    },
    body: new URLSearchParams({ tran_id: orderState.tranId, val_id: "VAL-CORS-1" }).toString(),
    redirect: "manual",
  });

  assert.equal(res.status, 302);
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  assert.equal(orderState.status, "confirmed");
  assert.equal(orderState.paymentStatus, "paid");
  assert.equal(batchState.availableKg, 5);
});

test("SSLCommerz fail and cancel callbacks (and /api/payments alias) allow untrusted/null Origin", async () => {
  validationResponse = {
    status: "FAILED",
    tran_id: orderState.tranId,
    val_id: "VAL-FAIL-1",
    amount: String(orderState.totalAmount),
    currency: "BDT",
  };

  const failRes = await fetch(`${baseUrl}/api/payment/fail`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "https://sandbox.sslcommerz.com",
    },
    body: new URLSearchParams({ tran_id: orderState.tranId, val_id: "VAL-FAIL-1" }).toString(),
    redirect: "manual",
  });
  assert.equal(failRes.status, 302);
  assert.match(failRes.headers.get("location") || "", /^https:\/\/krishihaat\.example\.com\/payment\/fail/);

  orderState.status = "pending";
  orderState.paymentStatus = "unpaid";
  validationResponse = {
    status: "CANCELLED",
    tran_id: orderState.tranId,
    val_id: "VAL-CANCEL-1",
    amount: String(orderState.totalAmount),
    currency: "BDT",
  };

  const cancelRes = await fetch(`${baseUrl}/api/payments/cancel`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "null",
    },
    body: new URLSearchParams({ tran_id: orderState.tranId, val_id: "VAL-CANCEL-1" }).toString(),
    redirect: "manual",
  });
  assert.equal(cancelRes.status, 302);
  assert.match(cancelRes.headers.get("location") || "", /^https:\/\/krishihaat\.example\.com\/payment\/cancel/);
});

test("unverified SSLCommerz callback never confirms order or deducts batch stock", async () => {
  validationResponse = {
    status: "VALID",
    tran_id: orderState.tranId,
    val_id: "DIFFERENT-VAL-ID",
    amount: String(orderState.totalAmount),
    currency: "BDT",
  };

  const res = await fetch(`${baseUrl}/api/payment/success`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "https://sandbox.sslcommerz.com",
    },
    body: new URLSearchParams({ tran_id: orderState.tranId, val_id: "VAL-CORS-1" }).toString(),
    redirect: "manual",
  });

  assert.equal(res.status, 302);
  assert.match(res.headers.get("location") || "", /^https:\/\/krishihaat\.example\.com\/payment\/fail/);
  assert.equal(orderState.status, "pending");
  assert.equal(orderState.paymentStatus, "unpaid");
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.length, 0);
});

test("normal browser request from trusted origin succeeds with CORS header", async () => {
  const res = await fetch(`${baseUrl}/api/orders`, {
    method: "GET",
    headers: { Origin: "https://krishihaat.example.com" },
  });

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://krishihaat.example.com");
  const json = await res.json();
  assert.equal(json.success, true);
});

test("browser request from untrusted origin to non-callback route is rejected with 403", async () => {
  const res = await fetch(`${baseUrl}/api/payment/init`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://evil.example.com",
    },
    body: JSON.stringify({ orderId: String(orderState._id) }),
  });

  assert.equal(res.status, 403);
  const json = await res.json();
  assert.deepEqual(json, {
    success: false,
    message: "Forbidden: origin not allowed.",
  });
});

test("SSLCommerz POST callback with query string still bypasses CORS and confirms order", async () => {
  const res = await fetch(`${baseUrl}/api/payment/success?source=gateway`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "https://sandbox.sslcommerz.com",
    },
    body: new URLSearchParams({ tran_id: orderState.tranId, val_id: "VAL-CORS-1" }).toString(),
    redirect: "manual",
  });

  assert.equal(res.status, 302);
  assert.equal(orderState.status, "confirmed");
  assert.equal(orderState.paymentStatus, "paid");
});

test("non-POST methods, trailing-slash, nested paths, and unrelated payment routes do not bypass CORS", async () => {
  const blockedCases = [
    { method: "GET", path: "/api/payment/success" },
    { method: "PUT", path: "/api/payment/success" },
    { method: "PATCH", path: "/api/payment/fail" },
    { method: "DELETE", path: "/api/payment/cancel" },
    { method: "POST", path: "/api/payment/success/" },
    { method: "POST", path: "/api/payment/success/extra" },
    { method: "GET", path: "/api/payment/my" },
  ];

  for (const { method, path } of blockedCases) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Origin: "https://sandbox.sslcommerz.com" },
    });
    assert.equal(res.status, 403, `${method} ${path} should be rejected with 403`);
    const json = await res.json();
    assert.deepEqual(json, {
      success: false,
      message: "Forbidden: origin not allowed.",
    });
  }
});
