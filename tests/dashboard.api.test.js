import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { User } from '../modules/user/user.model.js';
import { Order } from '../modules/order/order.model.js';
import { Payment } from '../modules/payment/payment.model.js';
import { Batch } from '../modules/batch/batch.model.js';
import { getMyDashboardOverview } from '../modules/user/user.service.js';
import { getOperatorStats, getMyBatches } from '../modules/operator/operator.service.js';
import { getOrdersForBatch } from '../modules/order/order.service.js';
import { listAdminUsers, setOperatorVerification, getAdminAnalytics } from '../modules/admin/admin.service.js';

let originals;

beforeEach(() => {
  originals = {
    orderAgg: Order.aggregate,
    paymentAgg: Payment.aggregate,
    batchFind: Batch.find,
    batchCount: Batch.countDocuments,
    batchFindById: Batch.findById,
    orderFind: Order.find,
    orderCount: Order.countDocuments,
    userFind: User.find,
    userCount: User.countDocuments,
    userFindById: User.findById,
  };
});

afterEach(() => {
  Order.aggregate = originals.orderAgg;
  Payment.aggregate = originals.paymentAgg;
  Batch.find = originals.batchFind;
  Batch.countDocuments = originals.batchCount;
  Batch.findById = originals.batchFindById;
  Order.find = originals.orderFind;
  Order.countDocuments = originals.orderCount;
  User.find = originals.userFind;
  User.countDocuments = originals.userCount;
  User.findById = originals.userFindById;
});

test('user overview uses authenticated buyer email and returns aggregated totals', async () => {
  let orderMatch;
  let paymentMatch;
  Order.aggregate = async (pipeline) => { orderMatch = pipeline[0].$match; return [{ totalOrders: 3, activeOrders: 2, totalKgPurchased: 15 }]; };
  Payment.aggregate = async (pipeline) => { paymentMatch = pipeline[0].$match; return [{ totalSpent: 2500 }]; };

  const result = await getMyDashboardOverview({ email: 'buyer@example.com' });
  assert.deepEqual(orderMatch, { buyerEmail: 'buyer@example.com' });
  assert.deepEqual(paymentMatch, { buyerEmail: 'buyer@example.com', status: 'VALID' });
  assert.deepEqual(result, { totalOrders: 3, activeOrders: 2, totalKgPurchased: 15, totalSpent: 2500 });
});

test('operator stats and my batches are scoped to authenticated operator', async () => {
  let batchMatch;
  let paymentMatch;
  let batchFilter;
  Batch.aggregate = async (pipeline) => { batchMatch = pipeline[0].$match; return [{ totalBatches: 2, openBatches: 1, totalKgSold: 30 }]; };
  Payment.aggregate = async (pipeline) => { paymentMatch = pipeline[0].$match; return [{ totalRevenue: 5000 }]; };

  const stats = await getOperatorStats({ email: 'op@example.com' });
  assert.deepEqual(batchMatch, { operatorEmail: 'op@example.com' });
  assert.deepEqual(paymentMatch, { operatorEmail: 'op@example.com', status: 'VALID' });
  assert.equal(stats.totalRevenue, 5000);

  Batch.find = (filter) => { batchFilter = filter; return { sort() { return { skip() { return { limit() { return { lean() { return Promise.resolve([{ _id: 'b1' }]); } }; } }; } }; } }; };
  Batch.countDocuments = async () => 1;
  Order.aggregate = async () => [{ _id: 'b1', count: 3 }];
  const mine = await getMyBatches({ email: 'op@example.com' }, { status: 'open' });
  assert.deepEqual(batchFilter, { operatorEmail: 'op@example.com', status: 'open' });
  assert.equal(mine.total, 1);
  assert.equal(mine.batches[0].confirmedOrdersCount, 3);
});

test('batch orders returns summary and enforces ownership', async () => {
  const batchId = new mongoose.Types.ObjectId().toString();
  Batch.findById = () => ({ select: () => Promise.resolve({ _id: batchId, operatorEmail: 'op@example.com', totalKg: 100, availableKg: 40 }) });
  Order.find = () => ({ sort: () => Promise.resolve([{ _id: 'o1' }]) });
  Order.countDocuments = async () => 5;
  Payment.aggregate = async () => [{ revenue: 9000 }];

  const result = await getOrdersForBatch(batchId, { email: 'op@example.com' }, {});
  assert.equal(result.summary.totalOrders, 5);
  assert.equal(result.summary.totalKgSold, 60);
  assert.equal(result.summary.kgLeft, 40);
  assert.equal(result.summary.revenue, 9000);

  await assert.rejects(
    () => getOrdersForBatch(batchId, { email: 'other@example.com' }, {}),
    (err) => err.statusCode === 403
  );
});

test('admin users list filters and operator verification is role-guarded', async () => {
  let userFilter;
  User.find = (filter) => { userFilter = filter; return { select() { return { sort() { return { skip() { return { limit() { return Promise.resolve([]); } }; } }; } }; } }; };
  User.countDocuments = async () => 0;
  await listAdminUsers({ role: 'operator', isVerified: 'false', page: '1', limit: '10' });
  assert.deepEqual(userFilter, { role: 'operator', isVerified: false });

  User.findById = () => ({ select: () => Promise.resolve({ _id: 'u1', role: 'user' }) });
  await assert.rejects(
    () => setOperatorVerification(new mongoose.Types.ObjectId().toString(), true),
    (err) => err.statusCode === 400
  );
});

test('admin analytics returns aggregation datasets', async () => {
  let calls = 0;
  Payment.aggregate = async () => { calls++; return [{ category: 'Fruit', totalRevenue: 100, totalTransactions: 2 }]; };
  Order.aggregate = async () => { calls++; return [{ year: 2026, month: 12, totalOrders: 4, totalAmount: 500 }]; };
  const result = await getAdminAnalytics();
  assert.equal(calls, 2);
  assert.ok(Array.isArray(result.revenueByCategory));
  assert.ok(Array.isArray(result.ordersPerMonth));
});
