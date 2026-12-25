import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { Batch } from '../modules/batch/batch.model.js';
import { Order } from '../modules/order/order.model.js';
import { Payment } from '../modules/payment/payment.model.js';
import { handlePaymentSuccess, handlePaymentFail, handlePaymentCancel } from '../modules/payment/payment.service.js';

function makeOrder(overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId('65f000000000000000000001'),
    batchId: new mongoose.Types.ObjectId('65f000000000000000000002'),
    batchTitle: 'Mango Batch', cropName: 'Mango', image: 'img',
    harvestDate: new Date('2026-12-30'), operatorEmail: 'op@example.com', farmName: 'Farm',
    buyerName: 'Buyer', buyerEmail: 'buyer@example.com', buyerPhone: '01700000000',
    deliveryAddress: 'Addr', deliveryDistrict: 'Dhaka', quantityKg: 10, pricePerKg: 100,
    deliveryCharge: 50, totalAmount: 1050, status: 'pending', paymentStatus: 'unpaid',
    tranId: 'KH-RACE-1', createdAt: new Date(), ...overrides,
  };
}

function mockSession() { return { async withTransaction(fn) { return fn(); }, async endSession() {} }; }

let originals, orderState, batchState, paymentRecords;

beforeEach(() => {
  process.env.SSLCOMMERZ_STORE_ID = 'store';
  process.env.SSLCOMMERZ_STORE_PASSWORD = 'pass';
  process.env.BETTER_AUTH_URL = 'http://localhost:5000';
  process.env.CLIENT_URL = 'http://localhost:3000';
  process.env.SERVER_URL = 'http://localhost:5000';

  orderState = makeOrder();
  batchState = { _id: orderState.batchId, status: 'open', availableKg: 10 };
  paymentRecords = [];

  originals = {
    startSession: mongoose.startSession, fetch: global.fetch,
    orderFindOne: Order.findOne, orderFindById: Order.findById, orderUpdateOne: Order.updateOne,
    batchFindOneAndUpdate: Batch.findOneAndUpdate, batchUpdateOne: Batch.updateOne,
    paymentFindOne: Payment.findOne, paymentFindOneAndUpdate: Payment.findOneAndUpdate, paymentUpdateOne: Payment.updateOne,
  };

  mongoose.startSession = async () => mockSession();
  Order.findOne = (query) => {
    const match = () => {
      if (query?.tranId) return query.tranId === orderState.tranId ? { ...orderState } : null;
      if (query?._id) return String(query._id) === String(orderState._id) ? { ...orderState } : null;
      return null;
    };
    const q = Promise.resolve(match()); q.session = () => Promise.resolve(match()); return q;
  };
  Order.findById = (id) => {
    const result = String(id) === String(orderState._id) ? { ...orderState } : null;
    const q = Promise.resolve(result); q.session = () => Promise.resolve(result); return q;
  };
  Order.updateOne = async (filter, update) => {
    const idMatch = !filter._id || String(filter._id) === String(orderState._id);
    const statusOk = !filter.status || filter.status === orderState.status || (filter.status.$in && filter.status.$in.includes(orderState.status));
    const payOk = !filter.paymentStatus || filter.paymentStatus === orderState.paymentStatus || (filter.paymentStatus.$in && filter.paymentStatus.$in.includes(orderState.paymentStatus));
    const tranOk = !filter.tranId || filter.tranId === orderState.tranId;
    const orOk = !filter.$or || filter.$or.some((c) => (!c.status || c.status === orderState.status) && (!c.paymentStatus || c.paymentStatus === orderState.paymentStatus));
    if (idMatch && statusOk && payOk && tranOk && orOk) { if (update?.$set) Object.assign(orderState, update.$set); return { modifiedCount: 1 }; }
    return { modifiedCount: 0 };
  };
  Batch.findOneAndUpdate = async (filter, update) => {
    if (String(filter._id) !== String(batchState._id)) return null;
    if (filter.status && filter.status !== batchState.status) return null;
    if (filter.availableKg?.$gte !== undefined && batchState.availableKg < filter.availableKg.$gte) return null;
    if (update?.$inc?.availableKg) batchState.availableKg += update.$inc.availableKg;
    return { ...batchState };
  };
  Batch.updateOne = async (filter, update) => {
    if (String(filter._id) !== String(batchState._id)) return { modifiedCount: 0 };
    if (update?.$inc?.availableKg) batchState.availableKg += update.$inc.availableKg;
    return { modifiedCount: 1 };
  };
  Payment.findOne = (filter) => {
    const statusMatch = (p) => {
      if (!filter.status) return true;
      if (typeof filter.status === 'string') return p.status === filter.status;
      if (filter.status.$in) return filter.status.$in.includes(p.status);
      return p.status === filter.status;
    };
    const rec = paymentRecords.find((p) => (!filter.tranId || p.tranId === filter.tranId) && statusMatch(p)) || null;
    const result = rec ? { ...rec } : null;
    const q = Promise.resolve(result); q.session = () => Promise.resolve(result); q.select = () => q; return q;
  };
  Payment.findOneAndUpdate = async (filter, update) => {
    let rec = paymentRecords.find((p) => p.tranId === filter.tranId && p.status === filter.status);
    if (!rec) { rec = { _id: new mongoose.Types.ObjectId(), ...update.$setOnInsert, ...(update.$set || {}) }; paymentRecords.push(rec); }
    else if (update.$set) { Object.assign(rec, update.$set); }
    return { ...rec };
  };
  Payment.updateOne = async (filter, update) => {
    const rec = paymentRecords.find((p) => String(p._id) === String(filter._id));
    if (rec && update?.$set) Object.assign(rec, update.$set);
    return { modifiedCount: rec ? 1 : 0 };
  };
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('validationserverAPI.php')) {
      const requestedValId = new URL(urlStr).searchParams.get('val_id') || 'VAL123';
      return { ok: true, async text() { return JSON.stringify({ status: 'VALID', tran_id: orderState.tranId, val_id: requestedValId, amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA' }); } };
    }
    if (urlStr.includes('merchantTransIDvalidationAPI.php')) {
      const requestedTranId = new URL(urlStr).searchParams.get('tran_id') || orderState.tranId;
      return { ok: true, async text() { return JSON.stringify({ APIConnect: 'DONE', no_of_trans_found: 1, element: [{ tran_id: requestedTranId, status: 'FAILED', val_id: '', amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA' }] }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };
});

afterEach(() => {
  mongoose.startSession = originals.startSession; global.fetch = originals.fetch;
  Order.findOne = originals.orderFindOne; Order.findById = originals.orderFindById; Order.updateOne = originals.orderUpdateOne;
  Batch.findOneAndUpdate = originals.batchFindOneAndUpdate; Batch.updateOne = originals.batchUpdateOne;
  Payment.findOne = originals.paymentFindOne; Payment.findOneAndUpdate = originals.paymentFindOneAndUpdate; Payment.updateOne = originals.paymentUpdateOne;
});

test('concurrency: multiple identical success callbacks concurrently deduct stock only once', async () => {
  await Promise.all([
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL1', amount: '1050', currency: 'BDT' }),
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL1', amount: '1050', currency: 'BDT' }),
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL1', amount: '1050', currency: 'BDT' }),
  ]);
  assert.equal(orderState.status, 'confirmed');
  assert.equal(orderState.paymentStatus, 'paid');
  assert.equal(batchState.availableKg, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
});

test('concurrency: success racing fail never downgrades confirmed/paid order', async () => {
  await Promise.all([
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL1', amount: '1050', currency: 'BDT' }),
    handlePaymentFail({ tran_id: orderState.tranId }),
  ]);
  // Final state must be consistent: either confirmed/paid with one VALID record, or failed/unpaid only if success never validated.
  assert.ok(batchState.availableKg >= 0);
  if (paymentRecords.some((p) => p.status === 'VALID')) {
    assert.equal(orderState.status, 'confirmed');
    assert.equal(orderState.paymentStatus, 'paid');
    assert.equal(batchState.availableKg, 0);
  }
  // no downgrade from confirmed
  if (orderState.status === 'confirmed') assert.equal(orderState.paymentStatus, 'paid');
});

test('concurrency: success racing cancel never downgrades confirmed/paid order', async () => {
  await Promise.all([
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL1', amount: '1050', currency: 'BDT' }),
    handlePaymentCancel({ tran_id: orderState.tranId }),
  ]);
  assert.ok(batchState.availableKg >= 0);
  if (orderState.status === 'confirmed') {
    assert.equal(orderState.paymentStatus, 'paid');
    assert.equal(batchState.availableKg, 0);
    assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
  }
});

test('concurrency: fail racing cancel yields consistent failed/unpaid state (no corruption)', async () => {
  await Promise.all([
    handlePaymentFail({ tran_id: orderState.tranId, amount: '1050', currency: 'BDT' }),
    handlePaymentCancel({ tran_id: orderState.tranId, amount: '1050', currency: 'BDT' }),
  ]);
  assert.equal(orderState.status, 'failed');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 0);
  const failed = paymentRecords.filter((p) => p.status === 'FAILED');
  const cancelled = paymentRecords.filter((p) => p.status === 'CANCELLED');
  assert.ok(failed.length <= 1);
  assert.ok(cancelled.length <= 1);
  assert.ok(failed.length + cancelled.length >= 1);
});

test('concurrency: duplicate fail callbacks are idempotent', async () => {
  await Promise.all([
    handlePaymentFail({ tran_id: orderState.tranId }),
    handlePaymentFail({ tran_id: orderState.tranId }),
    handlePaymentFail({ tran_id: orderState.tranId }),
  ]);
  assert.equal(orderState.status, 'failed');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(paymentRecords.filter((p) => p.status === 'FAILED').length, 1);
});

test('concurrency: duplicate cancel callbacks are idempotent', async () => {
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('merchantTransIDvalidationAPI.php')) {
      return { ok: true, async text() { return JSON.stringify({ APIConnect: 'DONE', no_of_trans_found: 1, element: [{ tran_id: orderState.tranId, status: 'CANCELLED', val_id: '', amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA' }] }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };
  await Promise.all([
    handlePaymentCancel({ tran_id: orderState.tranId }),
    handlePaymentCancel({ tran_id: orderState.tranId }),
  ]);
  assert.equal(orderState.status, 'failed');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(paymentRecords.filter((p) => p.status === 'CANCELLED').length, 1);
});

test('concurrency: delayed legitimate success after verified fail/cancel is accepted (consistent policy)', async () => {
  await handlePaymentFail({ tran_id: orderState.tranId });
  assert.equal(orderState.status, 'failed');
  await Promise.all([
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL-LATE', amount: '1050', currency: 'BDT' }),
    handlePaymentCancel({ tran_id: orderState.tranId }),
  ]);
  assert.equal(orderState.status, 'confirmed');
  assert.equal(orderState.paymentStatus, 'paid');
  assert.equal(batchState.availableKg, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
});

test('concurrency: old-attempt success cannot confirm current order or deduct stock', async () => {
  const oldTranId = 'KH-OLD-ATTEMPT';
  paymentRecords.push({ _id: new mongoose.Types.ObjectId(), orderId: orderState._id, batchId: orderState.batchId, tranId: oldTranId, amount: 1050, currency: 'BDT', status: 'FAILED', buyerEmail: orderState.buyerEmail, operatorEmail: orderState.operatorEmail, cropName: orderState.cropName, createdAt: new Date() });
  orderState.tranId = 'KH-NEW-ATTEMPT';
  orderState.status = 'pending';
  orderState.paymentStatus = 'unpaid';

  await assert.rejects(
    () => handlePaymentSuccess({ tran_id: oldTranId, val_id: 'OLDVAL', amount: '1050', currency: 'BDT' }),
    (err) => err.statusCode === 404
  );
  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 0);
});

test('concurrency: stock never goes below zero and deducts once under racing successes', async () => {
  batchState.availableKg = 10;
  const orderA = { ...orderState, _id: new mongoose.Types.ObjectId('65f0000000000000000000a1'), tranId: 'KH-A', quantityKg: 10, totalAmount: 1050 };
  const orderB = { ...orderState, _id: new mongoose.Types.ObjectId('65f0000000000000000000b1'), tranId: 'KH-B', quantityKg: 10, totalAmount: 1050 };

  Order.findOne = (query) => {
    const match = () => {
      if (query?.tranId === 'KH-A') return { ...orderA };
      if (query?.tranId === 'KH-B') return { ...orderB };
      if (query?._id && String(query._id) === String(orderA._id)) return { ...orderA };
      if (query?._id && String(query._id) === String(orderB._id)) return { ...orderB };
      return null;
    };
    const q = Promise.resolve(match()); q.session = () => Promise.resolve(match()); return q;
  };
  Order.findById = (id) => {
    const result = String(id) === String(orderA._id) ? { ...orderA } : (String(id) === String(orderB._id) ? { ...orderB } : null);
    const q = Promise.resolve(result ? { ...result } : null); q.session = () => Promise.resolve(result ? { ...result } : null); return q;
  };
  Order.updateOne = async (filter, update) => {
    const target = String(filter._id) === String(orderA._id) ? orderA : (String(filter._id) === String(orderB._id) ? orderB : null);
    if (!target) return { modifiedCount: 0 };
    const statusOk = !filter.status || filter.status === target.status || (filter.status.$in && filter.status.$in.includes(target.status));
    const payOk = !filter.paymentStatus || filter.paymentStatus === target.paymentStatus || (filter.paymentStatus.$in && filter.paymentStatus.$in.includes(target.paymentStatus));
    const tranOk = !filter.tranId || filter.tranId === target.tranId;
    const orOk = !filter.$or || filter.$or.some((c) => (!c.status || c.status === target.status) && (!c.paymentStatus || c.paymentStatus === target.paymentStatus));
    if (statusOk && payOk && tranOk && orOk) { if (update?.$set) Object.assign(target, update.$set); return { modifiedCount: 1 }; }
    return { modifiedCount: 0 };
  };
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('validationserverAPI.php')) {
      const requestedValId = new URL(urlStr).searchParams.get('val_id') || 'VAL-A';
      const tranId = requestedValId === 'VAL-A' ? 'KH-A' : 'KH-B';
      return { ok: true, async text() { return JSON.stringify({ status: 'VALID', tran_id: tranId, val_id: requestedValId, amount: '1050', currency: 'BDT', card_type: 'VISA' }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };

  await Promise.all([
    handlePaymentSuccess({ tran_id: 'KH-A', val_id: 'VAL-A', amount: '1050', currency: 'BDT' }),
    handlePaymentSuccess({ tran_id: 'KH-B', val_id: 'VAL-B', amount: '1050', currency: 'BDT' }),
  ]);

  assert.ok(batchState.availableKg >= 0);
  assert.equal(batchState.availableKg, 0);
  const confirmed = [orderA, orderB].filter((o) => o.status === 'confirmed' && o.paymentStatus === 'paid');
  const refundPending = [orderA, orderB].filter((o) => o.status === 'cancelled' && o.paymentStatus === 'refund_pending');
  assert.equal(confirmed.length, 1);
  assert.equal(refundPending.length, 1);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 2);
});
