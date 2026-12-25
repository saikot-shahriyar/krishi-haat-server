import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { Batch } from '../modules/batch/batch.model.js';
import { Order } from '../modules/order/order.model.js';
import { initiateSslPaymentForOrder } from '../modules/payment/payment.service.js';
import { getDhakaTodayDateString } from '../utils/harvestDate.js';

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

function dhakaDateOffset(days) {
  const [y, m, d] = getDhakaTodayDateString().split('-').map(Number);
  // Use UTC midday to avoid any local-midnight shifting when converted.
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return dt;
}

let originals;
let batchState;

beforeEach(() => {
  process.env.SSLCOMMERZ_STORE_ID = 'store';
  process.env.SSLCOMMERZ_STORE_PASSWORD = 'pass';
  process.env.BETTER_AUTH_URL = 'http://localhost:5000';
  process.env.CLIENT_URL = 'http://localhost:3000';
  process.env.SERVER_URL = 'http://localhost:5000';

  batchState = {
    _id: new mongoose.Types.ObjectId('65f000000000000000000002'),
    status: 'open',
    harvestDate: dhakaDateOffset(1),
    availableKg: 10,
  };

  originals = {
    batchFindById: Batch.findById,
    fetch: global.fetch,
  };

  Batch.findById = (id) => {
    const result = String(id) === String(batchState._id) ? { ...batchState } : null;
    const q = Promise.resolve(result);
    q.select = () => q;
    return q;
  };

  global.fetch = async (url, opts) => {
    const urlStr = String(url);
    if (urlStr.includes('/gwprocess/v4/api.php')) {
      const body = new URLSearchParams(opts?.body || '');
      return { ok: true, async text() { return JSON.stringify({ status: 'SUCCESS', GatewayPageURL: 'https://sandbox.sslcommerz.com/gw/' + body.get('tran_id'), sessionkey: 'S1' }); } };
    }
    throw new Error('unexpected fetch ' + url);
  };
});

afterEach(() => {
  Batch.findById = originals.batchFindById;
  global.fetch = originals.fetch;
});

test('payment init rejects harvest date equal to today (Asia/Dhaka)', async () => {
  batchState.harvestDate = dhakaDateOffset(0);
  const order = makeOrder({ batchId: batchState._id });
  await assert.rejects(
    () => initiateSslPaymentForOrder(order, { name: 'Buyer', email: 'buyer@example.com' }),
    (err) => err.statusCode === 409 && /harvest date has passed/i.test(err.message)
  );
});

test('payment init rejects past Dhaka harvest date', async () => {
  batchState.harvestDate = dhakaDateOffset(-1);
  const order = makeOrder({ batchId: batchState._id });
  await assert.rejects(
    () => initiateSslPaymentForOrder(order, { name: 'Buyer', email: 'buyer@example.com' }),
    (err) => err.statusCode === 409 && /harvest date has passed/i.test(err.message)
  );
});

test('payment init accepts tomorrow Dhaka harvest date', async () => {
  batchState.harvestDate = dhakaDateOffset(1);
  const order = makeOrder({ batchId: batchState._id });
  const result = await initiateSslPaymentForOrder(order, { name: 'Buyer', email: 'buyer@example.com' });
  assert.equal(result.gatewayUrl.includes(order.tranId), true);
  assert.equal(result.tranId, order.tranId);
});
