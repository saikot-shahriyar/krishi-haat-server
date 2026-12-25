import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { Batch } from '../modules/batch/batch.model.js';
import { Order } from '../modules/order/order.model.js';
import { Payment } from '../modules/payment/payment.model.js';
import { handlePaymentSuccess } from '../modules/payment/payment.service.js';

function makeOrder(overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId('65f000000000000000000001'),
    batchId: new mongoose.Types.ObjectId('65f000000000000000000002'),
    batchTitle: 'Mango Batch', cropName: 'Mango', image: 'img',
    harvestDate: new Date('2026-12-30'), operatorEmail: 'op@example.com', farmName: 'Farm',
    buyerName: 'Buyer', buyerEmail: 'buyer@example.com', buyerPhone: '01700000000',
    deliveryAddress: 'Addr', deliveryDistrict: 'Dhaka', quantityKg: 10, pricePerKg: 100,
    deliveryCharge: 50, totalAmount: 1050, status: 'pending', paymentStatus: 'unpaid',
    tranId: 'KH-SUCCESS-VAL-1', createdAt: new Date(), ...overrides,
  };
}

function mockSession() { return { async withTransaction(fn) { return fn(); }, async endSession() {} }; }

let originals, orderState, batchState, paymentRecords, validationResponse, validationHttpOk, fetchShouldThrow;

function stubDb() {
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
    const rec = paymentRecords.find((p) => p.tranId === filter.tranId && p.status === filter.status) || null;
    const q = Promise.resolve(rec ? { ...rec } : null); q.session = () => Promise.resolve(rec ? { ...rec } : null); return q;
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
}

beforeEach(() => {
  process.env.SSLCOMMERZ_STORE_ID = 'store';
  process.env.SSLCOMMERZ_STORE_PASSWORD = 'pass';
  process.env.BETTER_AUTH_URL = 'http://localhost:5000';
  process.env.CLIENT_URL = 'http://localhost:3000';
  process.env.SERVER_URL = 'http://localhost:5000';

  orderState = makeOrder();
  batchState = { _id: orderState.batchId, status: 'open', availableKg: 10 };
  paymentRecords = [];
  validationHttpOk = true;
  fetchShouldThrow = null;
  validationResponse = {
    status: 'VALID', tran_id: orderState.tranId, val_id: 'VAL123',
    amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA',
  };

  originals = {
    startSession: mongoose.startSession, fetch: global.fetch,
    orderFindOne: Order.findOne, orderFindById: Order.findById, orderUpdateOne: Order.updateOne,
    batchFindOneAndUpdate: Batch.findOneAndUpdate, batchUpdateOne: Batch.updateOne,
    paymentFindOne: Payment.findOne, paymentFindOneAndUpdate: Payment.findOneAndUpdate, paymentUpdateOne: Payment.updateOne,
  };

  mongoose.startSession = async () => mockSession();
  stubDb();

  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('validationserverAPI.php')) {
      if (fetchShouldThrow) throw fetchShouldThrow;
      return { ok: validationHttpOk, async text() { return JSON.stringify(validationResponse); } };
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

test('invalid success callback: mismatched val_id does not mutate order or create payment', async () => {
  validationResponse = {
    status: 'VALID', tran_id: orderState.tranId, val_id: 'OTHER-VAL',
    amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA',
  };
  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });

  assert.equal(result.ignored, true);
  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.length, 0);
});

test('invalid success callback: mismatched tran_id in validation response does not mutate order or create payment', async () => {
  validationResponse = {
    status: 'FAILED', tran_id: 'KH-OTHER-TRAN', val_id: 'VAL123',
    amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA',
  };
  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });

  assert.equal(result.ignored, true);
  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.length, 0);
});

test('invalid success callback: amount mismatch does not mutate order or create payment', async () => {
  validationResponse = {
    status: 'FAILED', tran_id: orderState.tranId, val_id: 'VAL123',
    amount: '1.00', currency: 'BDT', card_type: 'VISA',
  };
  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });

  assert.equal(result.ignored, true);
  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(paymentRecords.length, 0);
});

test('invalid gateway response: non-OK validation response does not mutate order or create payment', async () => {
  validationHttpOk = false;
  validationResponse = { status: 'FAILED' };

  await assert.rejects(
    () => handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' }),
    (err) => err.statusCode === 502
  );

  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.length, 0);
});

test('invalid gateway response: network error during validation does not mutate order or create payment', async () => {
  fetchShouldThrow = new Error('socket hang up');

  await assert.rejects(
    () => handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' }),
    (err) => err.statusCode === 502
  );

  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.length, 0);
});

test('invalid gateway response: malformed JSON does not mutate order or create payment', async () => {
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('validationserverAPI.php')) {
      return { ok: true, async text() { return '<html>bad gateway</html>'; } };
    }
    throw new Error('unexpected fetch ' + url);
  };

  await assert.rejects(
    () => handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' }),
    (err) => err.statusCode === 502
  );

  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.length, 0);
});

test('legitimate terminal failure: verified FAILED validation records failure atomically and marks order failed/unpaid', async () => {
  validationResponse = {
    status: 'FAILED', tran_id: orderState.tranId, val_id: 'VAL123',
    amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA-FAILED',
  };

  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });

  assert.equal(result.verified, true);
  assert.equal(result.paymentValid, false);
  assert.equal(orderState.status, 'failed');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.length, 1);
  assert.equal(paymentRecords[0].status, 'FAILED');
  assert.equal(paymentRecords[0].tranId, orderState.tranId);
  assert.equal(paymentRecords[0].valId, 'VAL123');
  assert.equal(paymentRecords[0].amount, 1050);
  assert.equal(paymentRecords[0].currency, 'BDT');
});

test('legitimate terminal failure: verified CANCELLED validation records CANCELLED payment (not FAILED)', async () => {
  validationResponse = {
    status: 'CANCELLED', tran_id: orderState.tranId, val_id: 'VAL123',
    amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA',
  };

  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });

  assert.equal(result.verified, true);
  assert.equal(orderState.status, 'failed');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(paymentRecords.length, 1);
  assert.equal(paymentRecords[0].status, 'CANCELLED');
});

test('legitimate terminal failure does not overwrite confirmed/paid order', async () => {
  orderState.status = 'confirmed';
  orderState.paymentStatus = 'paid';
  batchState.availableKg = 0;
  paymentRecords.push({
    _id: new mongoose.Types.ObjectId(), orderId: orderState._id, batchId: orderState.batchId,
    tranId: orderState.tranId, valId: 'VAL-REAL', amount: 1050, currency: 'BDT', status: 'VALID',
    buyerEmail: orderState.buyerEmail, operatorEmail: orderState.operatorEmail, cropName: orderState.cropName, createdAt: new Date(),
  });
  validationResponse = {
    status: 'FAILED', tran_id: orderState.tranId, val_id: 'VAL123',
    amount: String(orderState.totalAmount), currency: 'BDT',
  };

  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });

  assert.equal(orderState.status, 'confirmed');
  assert.equal(orderState.paymentStatus, 'paid');
  assert.equal(paymentRecords.filter((p) => p.status === 'FAILED').length, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
  assert.equal(result.alreadyProcessed, true);
});

test('legitimate terminal failure does not overwrite refund_pending order', async () => {
  orderState.status = 'cancelled';
  orderState.paymentStatus = 'refund_pending';
  batchState.availableKg = 10;
  paymentRecords.push({
    _id: new mongoose.Types.ObjectId(), orderId: orderState._id, batchId: orderState.batchId,
    tranId: orderState.tranId, valId: 'VAL-REAL', amount: 1050, currency: 'BDT', status: 'VALID',
    buyerEmail: orderState.buyerEmail, operatorEmail: orderState.operatorEmail, cropName: orderState.cropName, createdAt: new Date(),
  });
  validationResponse = {
    status: 'FAILED', tran_id: orderState.tranId, val_id: 'VAL123',
    amount: String(orderState.totalAmount), currency: 'BDT',
  };

  await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });

  assert.equal(orderState.status, 'cancelled');
  assert.equal(orderState.paymentStatus, 'refund_pending');
  assert.equal(paymentRecords.filter((p) => p.status === 'FAILED').length, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
});

test('duplicate invalid success callbacks (mismatched val_id) remain side-effect free', async () => {
  validationResponse = {
    status: 'VALID', tran_id: orderState.tranId, val_id: 'OTHER-VAL',
    amount: String(orderState.totalAmount), currency: 'BDT',
  };

  await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });
  await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });

  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.length, 0);
});

test('concurrent valid Success vs invalid (mismatched val_id) Success: valid wins, no side effects from invalid', async () => {
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('validationserverAPI.php')) {
      const requestedValId = new URL(urlStr).searchParams.get('val_id');
      if (requestedValId === 'VAL-GOOD') {
        return { ok: true, async text() { return JSON.stringify({ status: 'VALID', tran_id: orderState.tranId, val_id: 'VAL-GOOD', amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA' }); } };
      }
      // Attacker/mismatched val_id: gateway returns response that does not match requested val_id.
      return { ok: true, async text() { return JSON.stringify({ status: 'VALID', tran_id: orderState.tranId, val_id: 'SOME-OTHER-VAL', amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA' }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };

  const [good, bad] = await Promise.all([
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL-GOOD' }),
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL-BAD' }),
  ]);

  assert.equal(orderState.status, 'confirmed');
  assert.equal(orderState.paymentStatus, 'paid');
  assert.equal(batchState.availableKg, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
  assert.equal(paymentRecords.filter((p) => p.status === 'FAILED').length, 0);
  assert.ok(good.order.status === 'confirmed' || bad.order.status === 'confirmed');
});



test('terminal failure on already-failed order: records verified terminal record without changing state', async () => {
  orderState.status = 'failed';
  orderState.paymentStatus = 'unpaid';
  validationResponse = {
    status: 'FAILED', tran_id: orderState.tranId, val_id: 'VAL123',
    amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA',
  };

  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });

  assert.equal(result.verified, true);
  assert.equal(orderState.status, 'failed');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(paymentRecords.filter((p) => p.status === 'FAILED').length, 1);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 0);
});

test('duplicate terminal failure callbacks on failed/unpaid order are idempotent (no duplicate records)', async () => {
  orderState.status = 'failed';
  orderState.paymentStatus = 'unpaid';
  validationResponse = {
    status: 'FAILED', tran_id: orderState.tranId, val_id: 'VAL123',
    amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA',
  };

  await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });
  await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123' });

  assert.equal(orderState.status, 'failed');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(paymentRecords.filter((p) => p.status === 'FAILED').length, 1);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 0);
});

test('concurrent terminal failure vs valid success: no misleading terminal record when success confirms', async () => {
  // Order is already failed/unpaid with no terminal record (e.g. prior ambiguous callback path).
  orderState.status = 'failed';
  orderState.paymentStatus = 'unpaid';
  batchState.availableKg = 10;

  let failValidationCalls = 0;
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('validationserverAPI.php')) {
      const requestedValId = new URL(urlStr).searchParams.get('val_id');
      if (requestedValId === 'VAL-GOOD') {
        return { ok: true, async text() { return JSON.stringify({ status: 'VALID', tran_id: orderState.tranId, val_id: 'VAL-GOOD', amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA' }); } };
      }
      // Terminal failure validation for same tran.
      failValidationCalls += 1;
      return { ok: true, async text() { return JSON.stringify({ status: 'FAILED', tran_id: orderState.tranId, val_id: 'VAL-FAIL', amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA' }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };

  // Force a race: when terminal-failure path tries its failed/unpaid guard update,
  // simulate that a concurrent valid success already confirmed the order.
  const realUpdateOne = Order.updateOne;
  let guardIntercepted = false;
  Order.updateOne = async (filter, update, options) => {
    // Intercept the no-op guard from terminal-failure failed/unpaid branch:
    // same-status failed/unpaid set with no $or pending transition.
    const isGuard =
      filter?.status === 'failed' &&
      filter?.paymentStatus === 'unpaid' &&
      update?.$set?.status === 'failed' &&
      update?.$set?.paymentStatus === 'unpaid' &&
      !filter.$or;
    if (isGuard && !guardIntercepted) {
      guardIntercepted = true;
      // Simulate concurrent valid success having confirmed already.
      orderState.status = 'confirmed';
      orderState.paymentStatus = 'paid';
      return { modifiedCount: 0, matchedCount: 0 };
    }
    return realUpdateOne(filter, update, options);
  };

  const [failResult] = await Promise.all([
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL-FAIL' }),
  ]);

  // The terminal failure callback must not create a misleading terminal record.
  assert.equal(orderState.status, 'confirmed');
  assert.equal(orderState.paymentStatus, 'paid');
  assert.equal(paymentRecords.filter((p) => p.status === 'FAILED').length, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'CANCELLED').length, 0);
  assert.equal(failResult.order.status, 'confirmed');
});


test('concurrent terminal-failure callback and valid-success callback: valid success wins safely', async () => {
  // failed/unpaid order is confirmable by a genuine validated success.
  orderState.status = 'failed';
  orderState.paymentStatus = 'unpaid';
  batchState.availableKg = 10;

  let releaseFailValidation;
  const failValidationGate = new Promise((resolve) => { releaseFailValidation = resolve; });

  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('validationserverAPI.php')) {
      const requestedValId = new URL(urlStr).searchParams.get('val_id');
      if (requestedValId === 'VAL-GOOD') {
        return { ok: true, async text() { return JSON.stringify({ status: 'VALID', tran_id: orderState.tranId, val_id: 'VAL-GOOD', amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA' }); } };
      }
      // Delay terminal-failure validation so valid success can confirm first.
      await failValidationGate;
      return { ok: true, async text() { return JSON.stringify({ status: 'FAILED', tran_id: orderState.tranId, val_id: 'VAL-FAIL', amount: String(orderState.totalAmount), currency: 'BDT', card_type: 'VISA' }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };

  const failPromise = handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL-FAIL' });
  const goodPromise = handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL-GOOD' });
  // Let valid success complete, then release terminal failure callback.
  await goodPromise;
  releaseFailValidation();
  await failPromise;

  assert.equal(orderState.status, 'confirmed');
  assert.equal(orderState.paymentStatus, 'paid');
  assert.equal(batchState.availableKg, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
  assert.equal(paymentRecords.filter((p) => p.status === 'FAILED').length, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'CANCELLED').length, 0);
});
