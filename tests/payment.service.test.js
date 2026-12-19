import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { Batch } from '../modules/batch/batch.model.js';
import { Order } from '../modules/order/order.model.js';
import { Payment } from '../modules/payment/payment.model.js';
import {
  handlePaymentSuccess,
  handlePaymentFail,
  handlePaymentCancel,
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
    status: 'pending',
    paymentStatus: 'unpaid',
    tranId: 'KH-TEST-1',
    createdAt: new Date(),
    ...overrides,
  };
}

function mockSession() {
  return {
    async withTransaction(fn) { return fn(); },
    async endSession() {},
  };
}

let originals;
let orderState;
let batchState;
let paymentRecords;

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

  orderState = makeOrder();
  batchState = { _id: orderState.batchId, status: 'open', availableKg: 10 };
  paymentRecords = [];

  originals = {
    startSession: mongoose.startSession,
    fetch: global.fetch,
    orderFindOne: Order.findOne,
    orderFindById: Order.findById,
    orderUpdateOne: Order.updateOne,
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

  Batch.findOneAndUpdate = async (filter, update) => {
    if (String(filter._id) !== String(batchState._id)) return null;
    if (filter.status && filter.status !== batchState.status) return null;
    if (filter.availableKg?.$gte !== undefined && batchState.availableKg < filter.availableKg.$gte) return null;
    if (update?.$inc?.availableKg) batchState.availableKg += update.$inc.availableKg;
    return { ...batchState };
  };
  Batch.updateOne = async () => ({ modifiedCount: 1 });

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
  Payment.updateOne = async (filter, update) => {
    const rec = paymentRecords.find((p) => String(p._id) === String(filter._id));
    if (rec && update?.$set) Object.assign(rec, update.$set);
    return { modifiedCount: rec ? 1 : 0 };
  };

  global.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes('validationserverAPI.php')) {
      const requestedValId = new URL(urlStr).searchParams.get('val_id') || 'VAL123';
      return {
        ok: true,
        async text() {
          return JSON.stringify({
            status: 'VALID',
            tran_id: orderState.tranId,
            val_id: requestedValId,
            amount: String(orderState.totalAmount),
            currency: 'BDT',
            card_type: 'VISA',
          });
        },
      };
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
  Batch.findOneAndUpdate = originals.batchFindOneAndUpdate;
  Batch.updateOne = originals.batchUpdateOne;
  Payment.findOne = originals.paymentFindOne;
  Payment.findOneAndUpdate = originals.paymentFindOneAndUpdate;
  Payment.updateOne = originals.paymentUpdateOne;
});

test('1) success callback confirms pending order and records VALID payment', async () => {
  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' });
  assert.equal(result.order.status, 'confirmed');
  assert.equal(result.order.paymentStatus, 'paid');
  assert.equal(batchState.availableKg, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
  assert.equal(result.stockDeducted, true);
});

test('2) fail callback before genuine valid success does not block confirmation', async () => {
  await handlePaymentFail({ tran_id: orderState.tranId });
  assert.equal(orderState.status, 'failed');
  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' });
  assert.equal(result.order.status, 'confirmed');
  assert.equal(result.order.paymentStatus, 'paid');
  assert.equal(batchState.availableKg, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
  assert.ok(paymentRecords.some((p) => p.status === 'FAILED'));
});

test('3) cancel callback before genuine valid success does not block confirmation', async () => {
  await handlePaymentCancel({ tran_id: orderState.tranId });
  assert.equal(orderState.status, 'failed');
  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' });
  assert.equal(result.order.status, 'confirmed');
  assert.equal(result.order.paymentStatus, 'paid');
  assert.equal(batchState.availableKg, 0);
  assert.ok(paymentRecords.some((p) => p.status === 'CANCELLED'));
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
});

test('4) repeated success callbacks are idempotent (no double deduction)', async () => {
  const first = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' });
  const second = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' });
  assert.equal(first.order.status, 'confirmed');
  assert.equal(second.alreadyProcessed, true);
  assert.equal(batchState.availableKg, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
});

test('5) fail/cancel after successful payment does not downgrade order', async () => {
  await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' });
  const fail = await handlePaymentFail({ tran_id: orderState.tranId });
  const cancel = await handlePaymentCancel({ tran_id: orderState.tranId });
  assert.equal(orderState.status, 'confirmed');
  assert.equal(orderState.paymentStatus, 'paid');
  assert.equal(fail.alreadyProcessed, true);
  assert.equal(cancel.alreadyProcessed, true);
  assert.equal(batchState.availableKg, 0);
});

test('6) concurrent duplicate success callbacks do not double-deduct stock', async () => {
  await Promise.all([
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' }),
    handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' }),
  ]);
  assert.equal(orderState.status, 'confirmed');
  assert.equal(orderState.paymentStatus, 'paid');
  assert.equal(batchState.availableKg, 0);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
});

test('7) duplicate payment record prevention (same tranId+status upsert)', async () => {
  await handlePaymentFail({ tran_id: orderState.tranId });
  await handlePaymentFail({ tran_id: orderState.tranId });
  assert.equal(paymentRecords.filter((p) => p.status === 'FAILED').length, 1);
});

test('8) two buyers for last stock: second gets refund_pending, no oversell', async () => {
  await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' });
  assert.equal(batchState.availableKg, 0);

  orderState = makeOrder({
    _id: new mongoose.Types.ObjectId('65f000000000000000000099'),
    tranId: 'KH-TEST-2',
    buyerEmail: 'buyer2@example.com',
  });

  const result2 = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL999', amount: '1050', currency: 'BDT' });
  assert.equal(result2.refundPending, true);
  assert.equal(orderState.status, 'cancelled');
  assert.equal(orderState.paymentStatus, 'refund_pending');
  assert.equal(batchState.availableKg, 0);
  assert.ok(paymentRecords.some((p) => p.tranId === 'KH-TEST-2' && p.status === 'VALID'));
});

test('9) insufficient stock after validation marks refund_pending and keeps VALID record', async () => {
  batchState.availableKg = 0;
  const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' });
  assert.equal(result.refundPending, true);
  assert.equal(orderState.status, 'cancelled');
  assert.equal(orderState.paymentStatus, 'refund_pending');
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 1);
  assert.equal(batchState.availableKg, 0);
});

test('10) unsupported transaction environment fails safely with no partial mutation', async () => {
  mongoose.startSession = async () => ({
    async withTransaction() {
      const err = new Error('Transaction numbers are only allowed on a replica set member or mongos');
      err.code = 20;
      throw err;
    },
    async endSession() {},
  });

  await assert.rejects(
    () => handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' }),
    (err) => err.statusCode === 503
  );

  assert.equal(orderState.status, 'pending');
  assert.equal(orderState.paymentStatus, 'unpaid');
  assert.equal(batchState.availableKg, 10);
  assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 0);
});

test('11) invalid val_id/amount/tran mismatch are rejected safely', async () => {
  global.fetch = async () => ({
    ok: true,
    async text() {
      return JSON.stringify({ status: 'VALID', tran_id: orderState.tranId, val_id: 'VAL123', amount: '999', currency: 'BDT' });
    },
  });
  const mismatch = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '999', currency: 'BDT' });
  assert.equal(mismatch.paymentValid, false);
  assert.equal(orderState.status, 'failed');
  assert.equal(batchState.availableKg, 10);

  orderState.status = 'pending';
  orderState.paymentStatus = 'unpaid';
  global.fetch = async () => ({
    ok: true,
    async text() {
      return JSON.stringify({ status: 'VALID', tran_id: 'OTHER', val_id: 'VAL123', amount: '1050', currency: 'BDT' });
    },
  });
  const tranMismatch = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' });
  assert.equal(tranMismatch.paymentValid, false);
  assert.equal(batchState.availableKg, 10);

  orderState.status = 'pending';
  orderState.paymentStatus = 'unpaid';
  global.fetch = async () => ({
    ok: true,
    async text() {
      return JSON.stringify({ status: 'FAILED', tran_id: orderState.tranId, val_id: 'BAD', amount: '1050', currency: 'BDT' });
    },
  });
  const invalid = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'BAD', amount: '1050', currency: 'BDT' });
  assert.equal(invalid.paymentValid, false);
  assert.equal(orderState.status, 'failed');
  assert.equal(batchState.availableKg, 10);
});

test('12) missing amount/currency or missing/mismatched val_id are rejected safely', async () => {
  const base = () => ({
    status: 'VALID',
    tran_id: orderState.tranId,
    val_id: 'VAL123',
    amount: String(orderState.totalAmount),
    currency: 'BDT',
  });

  const cases = [
    { name: 'missing amount', response: { ...base(), amount: undefined, currency_amount: undefined } },
    { name: 'missing currency', response: { ...base(), currency: undefined } },
    { name: 'mismatched val_id', response: { ...base(), val_id: 'OTHER_VAL' } },
    { name: 'missing val_id', response: { ...base(), val_id: undefined } },
  ];

  for (const c of cases) {
    orderState.status = 'pending';
    orderState.paymentStatus = 'unpaid';
    batchState.availableKg = 10;
    // remove undefined keys so they are truly missing
    const payload = { ...c.response };
    Object.keys(payload).forEach((k) => payload[k] === undefined && delete payload[k]);
    global.fetch = async () => ({ ok: true, async text() { return JSON.stringify(payload); } });

    const result = await handlePaymentSuccess({ tran_id: orderState.tranId, val_id: 'VAL123', amount: '1050', currency: 'BDT' });
    assert.equal(result.paymentValid, false, c.name + ': should be invalid');
    assert.equal(orderState.status, 'failed', c.name + ': order should fail safely');
    assert.equal(orderState.paymentStatus, 'unpaid', c.name + ': payment should remain unpaid');
    assert.equal(batchState.availableKg, 10, c.name + ': stock must not be deducted');
    assert.equal(paymentRecords.filter((p) => p.status === 'VALID').length, 0, c.name + ': no VALID payment');
  }
});
