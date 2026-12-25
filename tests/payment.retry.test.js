import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { Batch } from '../modules/batch/batch.model.js';
import { Order } from '../modules/order/order.model.js';
import { Payment } from '../modules/payment/payment.model.js';
import {
  handlePaymentSuccess,
  initiatePaymentForExistingOrder,
} from '../modules/payment/payment.service.js';

function makeOrder(overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId('65f000000000000000000001'),
    batchId: new mongoose.Types.ObjectId('65f000000000000000000002'),
    batchTitle: 'Mango Batch',
    cropName: 'Mango',
    image: 'img',
    harvestDate: new Date('2026-12-30'),
    operatorEmail: 'op@example.com',
    farmName: 'Farm',
    buyerName: 'Buyer',
    buyerEmail: 'buyer@example.com',
    buyerPhone: '01700000000',
    deliveryAddress: 'Addr',
    deliveryDistrict: 'Dhaka',
    quantityKg: 10,
    pricePerKg: 100,
    deliveryCharge: 50,
    totalAmount: 1050,
    status: 'failed',
    paymentStatus: 'unpaid',
    tranId: 'KH-OLD-FAILED-1',
    createdAt: new Date(),
    ...overrides,
  };
}

function mockSession() {
  return { async withTransaction(fn) { return fn(); }, async endSession() {} };
}

let originals;
let orderState;
let batchState;
let paymentRecords;
let sslInitCalls;

function stubOrderFindById() {
  Order.findById = (id) => {
    const result = String(id) === String(orderState._id) ? { ...orderState } : null;
    const q = Promise.resolve(result);
    q.session = () => Promise.resolve(result);
    return q;
  };
}

beforeEach(() => {
  process.env.SSLCOMMERZ_STORE_ID = 'store';
  process.env.SSLCOMMERZ_STORE_PASSWORD = 'pass';
  process.env.BETTER_AUTH_URL = 'http://localhost:5000';
  process.env.CLIENT_URL = 'http://localhost:3000';
  process.env.SERVER_URL = 'http://localhost:5000';

  orderState = makeOrder();
  batchState = { _id: orderState.batchId, status: 'open', harvestDate: new Date('2026-12-30'), availableKg: 10 };
  paymentRecords = [];
  sslInitCalls = [];

  originals = {
    startSession: mongoose.startSession,
    fetch: global.fetch,
    orderFindOne: Order.findOne,
    orderFindById: Order.findById,
    orderUpdateOne: Order.updateOne,
    orderFindOneAndUpdate: Order.findOneAndUpdate,
    batchFindById: Batch.findById,
    batchFindOneAndUpdate: Batch.findOneAndUpdate,
    batchUpdateOne: Batch.updateOne,
    paymentFindOne: Payment.findOne,
    paymentFindOneAndUpdate: Payment.findOneAndUpdate,
    paymentUpdateOne: Payment.updateOne,
  };

  mongoose.startSession = async () => mockSession();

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

  stubOrderFindById();

  Order.findOneAndUpdate = async (filter, update) => {
    const idMatch = !filter._id || String(filter._id) === String(orderState._id);
    const emailOk = !filter.buyerEmail || filter.buyerEmail === orderState.buyerEmail;
    const tranOk = !filter.tranId || filter.tranId === orderState.tranId;
    const statusOk = !filter.status || filter.status === orderState.status || (filter.status.$in && filter.status.$in.includes(orderState.status));
    const payOk = !filter.paymentStatus || filter.paymentStatus === orderState.paymentStatus || (filter.paymentStatus.$in && filter.paymentStatus.$in.includes(orderState.paymentStatus));
    const orOk = !filter.$or || filter.$or.some((c) => (!c.status || c.status === orderState.status) && (!c.paymentStatus || c.paymentStatus === orderState.paymentStatus));
    if (idMatch && emailOk && tranOk && statusOk && payOk && orOk) {
      if (update?.$set) Object.assign(orderState, update.$set);
      return { ...orderState };
    }
    return null;
  };

  Order.updateOne = async (filter, update) => {
    const idMatch = !filter._id || String(filter._id) === String(orderState._id);
    const statusOk = !filter.status || filter.status === orderState.status || (filter.status.$in && filter.status.$in.includes(orderState.status));
    const payOk = !filter.paymentStatus || filter.paymentStatus === orderState.paymentStatus || (filter.paymentStatus.$in && filter.paymentStatus.$in.includes(orderState.paymentStatus));
    const tranOk = !filter.tranId || filter.tranId === orderState.tranId;
    const orOk = !filter.$or || filter.$or.some((c) => (!c.status || c.status === orderState.status) && (!c.paymentStatus || c.paymentStatus === orderState.paymentStatus));
    if (idMatch && statusOk && payOk && tranOk && orOk) {
      if (update?.$set) Object.assign(orderState, update.$set);
      return { modifiedCount: 1 };
    }
    return { modifiedCount: 0 };
  };

  Batch.findById = (id) => {
    const result = String(id) === String(batchState._id) ? { ...batchState } : null;
    const q = Promise.resolve(result);
    q.select = () => q;
    return q;
  };

  Batch.findOneAndUpdate = async (filter, update) => {
    if (String(filter._id) !== String(batchState._id)) return null;
    if (filter.status && filter.status !== batchState.status) return null;
    if (filter.availableKg?.$gte !== undefined && batchState.availableKg < filter.availableKg.$gte) return null;
    if (update?.$inc?.availableKg) batchState.availableKg += update.$inc.availableKg;
    return { ...batchState };
  };
  Batch.updateOne = async () => ({ modifiedCount: 1 });

  Payment.findOne = (filter) => {
    const statusMatch = (p) => {
      if (!filter.status) return true;
      if (typeof filter.status === 'string') return p.status === filter.status;
      if (filter.status.$in) return filter.status.$in.includes(p.status);
      return p.status === filter.status;
    };
    const rec = paymentRecords.find((p) => (!filter.tranId || p.tranId === filter.tranId) && statusMatch(p)) || null;
    const result = rec ? { ...rec } : null;
    const q = Promise.resolve(result);
    q.session = () => Promise.resolve(result);
    q.select = () => q;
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
  Payment.updateOne = async (filter, update) => {
    const rec = paymentRecords.find((p) => String(p._id) === String(filter._id));
    if (rec && update?.$set) Object.assign(rec, update.$set);
    return { modifiedCount: rec ? 1 : 0 };
  };

  global.fetch = async (url, opts) => {
    const urlStr = String(url);
    if (urlStr.includes('/gwprocess/v4/api.php')) {
      const body = new URLSearchParams(opts?.body || '');
      sslInitCalls.push({ tranId: body.get('tran_id'), total_amount: body.get('total_amount') });
      return { ok: true, async text() { return JSON.stringify({ status: 'SUCCESS', GatewayPageURL: 'https://sandbox.sslcommerz.com/gw/' + body.get('tran_id'), sessionkey: 'S1' }); } };
    }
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
  mongoose.startSession = originals.startSession;
  global.fetch = originals.fetch;
  Order.findOne = originals.orderFindOne;
  Order.findById = originals.orderFindById;
  Order.updateOne = originals.orderUpdateOne;
  Order.findOneAndUpdate = originals.orderFindOneAndUpdate;
  Batch.findById = originals.batchFindById;
  Batch.findOneAndUpdate = originals.batchFindOneAndUpdate;
  Batch.updateOne = originals.batchUpdateOne;
  Payment.findOne = originals.paymentFindOne;
  Payment.findOneAndUpdate = originals.paymentFindOneAndUpdate;
  Payment.updateOne = originals.paymentUpdateOne;
});

test('retry: failed/unpaid order gets new tranId and becomes pending/unpaid before gateway init', async () => {
  const oldTranId = orderState.tranId;
  const result = await initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id));
  assert.notEqual(result.order.tranId, oldTranId);
  assert.match(result.order.tranId, /^KH-/);
  assert.equal(result.order.status, 'pending');
  assert.equal(result.order.paymentStatus, 'unpaid');
  assert.equal(result.payment.gatewayUrl.includes(result.order.tranId), true);
  assert.equal(sslInitCalls.length, 1);
  assert.equal(sslInitCalls[0].tranId, result.order.tranId);
  assert.equal(sslInitCalls[0].total_amount, '1050');
});

test('retry: pending/unpaid order can also be re-initiated with a new tranId', async () => {
  orderState.status = 'pending';
  orderState.paymentStatus = 'unpaid';
  const oldTranId = orderState.tranId;
  const result = await initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id));
  assert.notEqual(result.order.tranId, oldTranId);
  assert.equal(result.order.status, 'pending');
  assert.equal(result.order.paymentStatus, 'unpaid');
});

test('retry: rejects paid, confirmed, cancelled, and refund-pending orders', async () => {
  const cases = [
    { status: 'confirmed', paymentStatus: 'paid' },
    { status: 'cancelled', paymentStatus: 'refund_pending' },
    { status: 'cancelled', paymentStatus: 'unpaid' },
    { status: 'delivered', paymentStatus: 'paid' },
  ];
  for (const c of cases) {
    orderState.status = c.status;
    orderState.paymentStatus = c.paymentStatus;
    orderState.tranId = 'KH-OLD-FAILED-1';
    await assert.rejects(
      () => initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id)),
      (err) => err.statusCode === 409
    );
  }
});

test('retry: enforces buyer ownership', async () => {
  await assert.rejects(
    () => initiatePaymentForExistingOrder({ email: 'other@example.com', name: 'Other' }, String(orderState._id)),
    (err) => err.statusCode === 403
  );
});

test('retry: previous payment records remain unchanged after retry init', async () => {
  paymentRecords.push({ _id: new mongoose.Types.ObjectId(), orderId: orderState._id, batchId: orderState.batchId, tranId: orderState.tranId, amount: 1050, currency: 'BDT', status: 'FAILED', buyerEmail: orderState.buyerEmail, operatorEmail: orderState.operatorEmail, cropName: orderState.cropName, createdAt: new Date() });
  const oldTranId = orderState.tranId;
  await initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id));
  assert.equal(paymentRecords.length, 1);
  assert.equal(paymentRecords[0].tranId, oldTranId);
  assert.equal(paymentRecords[0].status, 'FAILED');
  assert.equal(paymentRecords[0].amount, 1050);
});

test('retry: concurrent retries cannot overwrite each other (CAS conflict)', async () => {
  const real = Order.findOneAndUpdate;
  let calls = 0;
  Order.findOneAndUpdate = async (filter, update) => { calls += 1; if (calls === 1) return real(filter, update); return null; };
  const r1 = await initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id));
  assert.notEqual(r1.order.tranId, 'KH-OLD-FAILED-1');
  Order.findOneAndUpdate = async () => null;
  await assert.rejects(
    () => initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id)),
    (err) => err.statusCode === 409
  );
});

test('retry: definite gateway init rejection reverts to previous attempt (retryable)', async () => {
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('/gwprocess/v4/api.php')) {
      // Gateway responded with a definite rejection (no session URL) -> not ambiguous.
      return { ok: false, async text() { return JSON.stringify({ failedreason: 'Invalid store' }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };
  const oldTranId = orderState.tranId;
  await assert.rejects(
    () => initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id)),
    (err) => err.statusCode === 502
  );
  // Reverted to original failed/unpaid attempt (safely retryable).
  assert.equal(orderState.status, 'failed');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(orderState.tranId, oldTranId);
  assert.equal(paymentRecords.length, 0);

  global.fetch = async (url, opts) => {
    const urlStr = String(url);
    if (urlStr.includes('/gwprocess/v4/api.php')) {
      return { ok: true, async text() { return JSON.stringify({ status: 'SUCCESS', GatewayPageURL: 'https://sandbox.sslcommerz.com/gw/ok', sessionkey: 'S2' }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };
  const retryResult = await initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id));
  assert.equal(retryResult.order.status, 'pending');
  assert.equal(retryResult.order.paymentStatus, 'unpaid');
  assert.notEqual(retryResult.order.tranId, oldTranId);
});

test('retry: ambiguous network init failure blocks retry until gateway confirms no active session', async () => {
  const oldTranId = orderState.tranId;
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('/gwprocess/v4/api.php')) {
      throw new Error('network down'); // ambiguous: no response
    }
    throw new Error('unexpected fetch ' + url);
  };
  await assert.rejects(
    () => initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id)),
    (err) => err.statusCode === 502
  );
  // Order left pending/unpaid with new tranId (ambiguous; session may exist).
  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  const ambiguousTranId = orderState.tranId;
  assert.notEqual(ambiguousTranId, oldTranId);
  assert.equal(paymentRecords.length, 0);

  // Retry while gateway query is ambiguous (network error) -> blocked.
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('merchantTransIDvalidationAPI.php')) {
      throw new Error('query network down');
    }
    throw new Error('unexpected fetch ' + url);
  };
  await assert.rejects(
    () => initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id)),
    (err) => err.statusCode === 409
  );
  assert.equal(orderState.tranId, ambiguousTranId);

  // Retry when gateway confirms session is still pending/active -> blocked.
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('merchantTransIDvalidationAPI.php')) {
      return { ok: true, async text() { return JSON.stringify({ APIConnect: 'DONE', no_of_trans_found: 1, element: [{ tran_id: ambiguousTranId, status: 'PENDING', val_id: '', amount: '1050', currency: 'BDT' }] }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };
  await assert.rejects(
    () => initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id)),
    (err) => err.statusCode === 409
  );
  assert.equal(orderState.tranId, ambiguousTranId);

  // Retry when gateway confirms no transaction found (no active session) -> allowed.
  global.fetch = async (url, opts) => {
    const urlStr = String(url);
    if (urlStr.includes('merchantTransIDvalidationAPI.php')) {
      return { ok: true, async text() { return JSON.stringify({ APIConnect: 'DONE', no_of_trans_found: 0, element: [] }); } };
    }
    if (urlStr.includes('/gwprocess/v4/api.php')) {
      return { ok: true, async text() { return JSON.stringify({ status: 'SUCCESS', GatewayPageURL: 'https://sandbox.sslcommerz.com/gw/ok2', sessionkey: 'S3' }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };
  const retryResult = await initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id));
  assert.notEqual(retryResult.order.tranId, ambiguousTranId);
  assert.equal(retryResult.order.status, 'pending');
  assert.equal(retryResult.payment.gatewayUrl, 'https://sandbox.sslcommerz.com/gw/ok2');
});

test('retry: delayed success callback from old tranId cannot confirm order or deduct stock', async () => {
  paymentRecords.push({ _id: new mongoose.Types.ObjectId(), orderId: orderState._id, batchId: orderState.batchId, tranId: orderState.tranId, amount: 1050, currency: 'BDT', status: 'FAILED', buyerEmail: orderState.buyerEmail, operatorEmail: orderState.operatorEmail, cropName: orderState.cropName, createdAt: new Date() });
  const oldTranId = orderState.tranId;
  const retry = await initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id));
  assert.notEqual(retry.order.tranId, oldTranId);

  await assert.rejects(
    () => handlePaymentSuccess({ tran_id: oldTranId, val_id: 'OLDVAL', amount: '1050', currency: 'BDT' }),
    (err) => err.statusCode === 404
  );

  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 0);
});

test('retry: current attempt success confirms order and deducts stock; old records preserved', async () => {
  const oldTranId = orderState.tranId;
  paymentRecords.push({ _id: new mongoose.Types.ObjectId(), orderId: orderState._id, batchId: orderState.batchId, tranId: oldTranId, amount: 1050, currency: 'BDT', status: 'FAILED', buyerEmail: orderState.buyerEmail, operatorEmail: orderState.operatorEmail, cropName: orderState.cropName, createdAt: new Date() });
  const retry = await initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id));
  const newTranId = retry.order.tranId;

  const result = await handlePaymentSuccess({ tran_id: newTranId, val_id: 'VAL-NEW', amount: '1050', currency: 'BDT' });
  assert.equal(result.order.status, 'confirmed');
  assert.equal(result.order.paymentStatus, 'paid');
  assert.equal(batchState.availableKg, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID' && p.tranId === newTranId).length, 1);
  assert.equal(paymentRecords.filter((p) => p.status === 'FAILED' && p.tranId === oldTranId).length, 1);
});


test('retry: blocks second retry while current attempt gateway session is active/pending', async () => {
  // Simulate order already claimed as pending/unpaid for a new attempt (CAS done, gateway init in flight/active).
  orderState.status = 'pending';
  orderState.paymentStatus = 'unpaid';
  orderState.tranId = 'KH-ACTIVE-ATTEMPT';
  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('merchantTransIDvalidationAPI.php')) {
      return { ok: true, async text() { return JSON.stringify({ APIConnect: 'DONE', no_of_trans_found: 1, element: [{ tran_id: 'KH-ACTIVE-ATTEMPT', status: 'PENDING', val_id: '', amount: '1050', currency: 'BDT' }] }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };
  await assert.rejects(
    () => initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id)),
    (err) => err.statusCode === 409
  );
  assert.equal(orderState.tranId, 'KH-ACTIVE-ATTEMPT');
  assert.equal(orderState.status, 'pending');
});

test('retry: allows retry after gateway confirms current pending attempt is terminal FAILED/CANCELLED', async () => {
  orderState.status = 'pending';
  orderState.paymentStatus = 'unpaid';
  orderState.tranId = 'KH-TERMINAL-PENDING';
  global.fetch = async (url, opts) => {
    const urlStr = String(url);
    if (urlStr.includes('merchantTransIDvalidationAPI.php')) {
      return { ok: true, async text() { return JSON.stringify({ APIConnect: 'DONE', no_of_trans_found: 1, element: [{ tran_id: 'KH-TERMINAL-PENDING', status: 'FAILED', val_id: '', amount: '1050', currency: 'BDT' }] }); } };
    }
    if (urlStr.includes('/gwprocess/v4/api.php')) {
      return { ok: true, async text() { return JSON.stringify({ status: 'SUCCESS', GatewayPageURL: 'https://sandbox.sslcommerz.com/gw/retry-ok', sessionkey: 'S4' }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };
  const result = await initiatePaymentForExistingOrder({ email: 'buyer@example.com', name: 'Buyer' }, String(orderState._id));
  assert.notEqual(result.order.tranId, 'KH-TERMINAL-PENDING');
  assert.equal(result.order.status, 'pending');
  assert.equal(result.payment.gatewayUrl, 'https://sandbox.sslcommerz.com/gw/retry-ok');
});
