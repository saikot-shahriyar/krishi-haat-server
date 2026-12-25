import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { getBatchOrdersController } from '../modules/batch/batch.controller.js';
import { getBatchOrdersController as getBatchOrdersControllerFromOrderModule } from '../modules/order/order.controller.js';
import { Batch } from '../modules/batch/batch.model.js';
import { Order } from '../modules/order/order.model.js';
import { Payment } from '../modules/payment/payment.model.js';

let originals;

beforeEach(() => {
  originals = {
    batchFindById: Batch.findById,
    orderFind: Order.find,
    orderCount: Order.countDocuments,
    paymentAgg: Payment.aggregate,
  };
});

afterEach(() => {
  Batch.findById = originals.batchFindById;
  Order.find = originals.orderFind;
  Order.countDocuments = originals.orderCount;
  Payment.aggregate = originals.paymentAgg;
});

function createMockRes() {
  return {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

async function runController(controller, req) {
  const res = createMockRes();
  let nextErr;
  const maybePromise = controller(req, res, (err) => { nextErr = err; });
  if (maybePromise && typeof maybePromise.then === 'function') await maybePromise;
  // asyncHandler does not return the inner promise; flush microtasks.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (nextErr) throw nextErr;
  return res;
}

const batchId = new mongoose.Types.ObjectId().toString();

function mockOwnedBatch() {
  Batch.findById = () => ({
    select: () =>
      Promise.resolve({
        _id: batchId,
        operatorEmail: 'op@example.com',
        totalKg: 100,
        availableKg: 40,
      }),
  });
  Order.find = () => ({ sort: () => Promise.resolve([{ _id: 'o1', quantityKg: 10 }]) });
  Order.countDocuments = async () => 5;
  Payment.aggregate = async () => [{ revenue: 9000 }];
}

test('batch controller returns batch orders with data.orders array and data.summary object', async () => {
  mockOwnedBatch();

  const res = await runController(getBatchOrdersController, {
    params: { id: batchId },
    user: { email: 'op@example.com' },
    query: {},
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body?.success, true);
  assert.ok(Array.isArray(res.body?.data?.orders), 'data.orders should be an array');
  assert.equal(res.body.data.orders.length, 1);
  assert.deepEqual(res.body.data.summary, {
    totalOrders: 5,
    totalKgSold: 60,
    kgLeft: 40,
    revenue: 9000,
  });
  // Frontend parsing contract: res.data.orders is the array, not nested.
  assert.equal(Array.isArray(res.body.data.orders.orders), false);
});

test('order controller returns batch orders with data.orders array and data.summary object', async () => {
  mockOwnedBatch();

  const res = await runController(getBatchOrdersControllerFromOrderModule, {
    params: { id: batchId },
    user: { email: 'op@example.com' },
    query: {},
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body?.success, true);
  assert.ok(Array.isArray(res.body?.data?.orders), 'data.orders should be an array');
  assert.deepEqual(res.body.data.summary, {
    totalOrders: 5,
    totalKgSold: 60,
    kgLeft: 40,
    revenue: 9000,
  });
  assert.equal(Array.isArray(res.body.data.orders.orders), false);
});
