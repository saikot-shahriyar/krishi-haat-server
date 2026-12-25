import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { Batch } from '../modules/batch/batch.model.js';
import { User } from '../modules/user/user.model.js';
import { Payment } from '../modules/payment/payment.model.js';
import { Order } from '../modules/order/order.model.js';
import { getMyBatches } from '../modules/operator/operator.service.js';
import { listAdminBatches, listAdminPayments, listAdminUsers } from '../modules/admin/admin.service.js';

let originals;

beforeEach(() => {
  originals = {
    batchFind: Batch.find,
    batchCount: Batch.countDocuments,
    userFind: User.find,
    userCount: User.countDocuments,
    paymentFind: Payment.find,
    paymentCount: Payment.countDocuments,
    paymentAgg: Payment.aggregate,
    orderAgg: Order.aggregate,
  };
});

afterEach(() => {
  Batch.find = originals.batchFind;
  Batch.countDocuments = originals.batchCount;
  User.find = originals.userFind;
  User.countDocuments = originals.userCount;
  Payment.find = originals.paymentFind;
  Payment.countDocuments = originals.paymentCount;
  Payment.aggregate = originals.paymentAgg;
  Order.aggregate = originals.orderAgg;
});

function mockFind(result, capture) {
  return (filter) => {
    capture.filter = filter;
    return {
      sort(sortArg) { capture.sort = sortArg; return this; },
      skip(n) { capture.skip = n; return this; },
      limit(n) { capture.limit = n; return this; },
      select(sel) { capture.select = sel; return this; },
      lean() { capture.lean = true; return this; },
      then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
    };
  };
}

test('operator my-batches paginates with filters and scoped ownership', async () => {
  const cap = {};
  Batch.find = mockFind([{ _id: 'b1' }], cap);
  Batch.countDocuments = async (filter) => { cap.countFilter = filter; return 12; };
  Order.aggregate = async (pipeline) => { cap.orderAgg = pipeline; return [{ _id: 'b1', count: 2 }]; };

  const res = await getMyBatches({ email: 'op@example.com' }, { status: 'open', page: '2', limit: '9' });
  assert.deepEqual(cap.filter, { operatorEmail: 'op@example.com', status: 'open' });
  assert.deepEqual(cap.countFilter, { operatorEmail: 'op@example.com', status: 'open' });
  assert.equal(cap.skip, 9);
  assert.equal(cap.limit, 9);
  assert.equal(cap.orderAgg[0].$match.status, 'confirmed');
  assert.deepEqual(res, { batches: [{ _id: 'b1', confirmedOrdersCount: 2 }], total: 12, page: 2, totalPages: 2 });
});

test('admin users pagination applies role filter and page boundaries', async () => {
  const cap = {};
  User.find = mockFind([{ _id: 'u1' }], cap);
  User.countDocuments = async (filter) => { cap.countFilter = filter; return 10; };

  const res = await listAdminUsers({ role: 'operator', isVerified: 'false', page: '2', limit: '9' });
  assert.deepEqual(cap.filter, { role: 'operator', isVerified: false });
  assert.deepEqual(cap.countFilter, { role: 'operator', isVerified: false });
  assert.equal(cap.skip, 9);
  assert.equal(cap.limit, 9);
  assert.equal(res.total, 10);
  assert.equal(res.page, 2);
  assert.equal(res.totalPages, 2);
});

test('admin batches pagination applies status filter and totals use same filter', async () => {
  const cap = {};
  Batch.find = mockFind([{ _id: 'b1' }], cap);
  Batch.countDocuments = async (filter) => { cap.countFilter = filter; return 19; };

  const res = await listAdminBatches({ status: 'open', page: '3', limit: '9' });
  assert.deepEqual(cap.filter, { status: 'open' });
  assert.deepEqual(cap.countFilter, { status: 'open' });
  assert.equal(cap.skip, 18);
  assert.equal(cap.limit, 9);
  assert.equal(res.total, 19);
  assert.equal(res.page, 3);
  assert.equal(res.totalPages, 3);
});

test('admin payments pagination applies status filter and keeps totalValidRevenue', async () => {
  const cap = {};
  Payment.find = mockFind([{ _id: 'p1' }], cap);
  Payment.countDocuments = async (filter) => { cap.countFilter = filter; return 9; };
  Payment.aggregate = async (pipeline) => { cap.aggPipeline = pipeline; return [{ totalValidRevenue: 5000 }]; };

  const res = await listAdminPayments({ status: 'VALID', page: '1', limit: '9' });
  assert.deepEqual(cap.filter, { status: 'VALID' });
  assert.deepEqual(cap.countFilter, { status: 'VALID' });
  assert.equal(cap.skip, 0);
  assert.equal(cap.limit, 9);
  assert.equal(res.total, 9);
  assert.equal(res.totalPages, 1);
  assert.equal(res.totalValidRevenue, 5000);
  assert.deepEqual(cap.aggPipeline[0], { $match: { status: 'VALID' } });
});
