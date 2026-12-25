import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { verifyToken, verifyUser, verifyOperator, verifyOperatorAccount, verifyAdmin } from '../middlewares/auth.js';
import { initiatePaymentForExistingOrder, getMyPayments } from '../modules/payment/payment.service.js';
import { Order } from '../modules/order/order.model.js';
import { Payment } from '../modules/payment/payment.model.js';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

test('verifyToken rejects missing Bearer token with 401', async () => {
  const req = { headers: {} };
  const res = mockRes();
  let nextCalled = false;
  await verifyToken(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.success, false);
});

test('verifyToken rejects malformed/invalid token with 401', async () => {
  process.env.BETTER_AUTH_URL = process.env.BETTER_AUTH_URL || 'http://localhost:5000';
  const req = { headers: { authorization: 'Bearer not-a-real-jwt' } };
  const res = mockRes();
  let nextCalled = false;
  await verifyToken(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.success, false);
});

test('verifyUser allows buyer role only', () => {
  const res = mockRes();
  let next = false;
  verifyUser({ user: { role: 'user' } }, res, () => { next = true; });
  assert.equal(next, true);
});

test('verifyUser rejects operator with 403', () => {
  const res = mockRes();
  let next = false;
  verifyUser({ user: { role: 'operator' } }, res, () => { next = true; });
  assert.equal(next, false);
  assert.equal(res.statusCode, 403);
});

test('verifyUser rejects admin with 403', () => {
  const res = mockRes();
  let next = false;
  verifyUser({ user: { role: 'admin' } }, res, () => { next = true; });
  assert.equal(next, false);
  assert.equal(res.statusCode, 403);
});

test('verifyOperator rejects buyer with 403', () => {
  const res = mockRes();
  let next = false;
  verifyOperator({ user: { role: 'user', isVerified: true } }, res, () => { next = true; });
  assert.equal(next, false);
  assert.equal(res.statusCode, 403);
});

test('verifyAdmin rejects buyer with 403', () => {
  const res = mockRes();
  let next = false;
  verifyAdmin({ user: { role: 'user' } }, res, () => { next = true; });
  assert.equal(next, false);
  assert.equal(res.statusCode, 403);
});

test('getMyPayments filters by authenticated user email (no client identity override)', async () => {
  const original = Payment.find;
  let capturedFilter = null;
  Payment.find = (filter) => {
    capturedFilter = filter;
    return { sort: async () => [{ _id: 'p1', buyerEmail: filter.buyerEmail }] };
  };
  try {
    const result = await getMyPayments({ email: 'buyer@example.com' }, { buyerEmail: 'other@example.com', userId: 'x' });
    assert.deepEqual(capturedFilter, { buyerEmail: 'buyer@example.com' });
    assert.equal(result[0].buyerEmail, 'buyer@example.com');
  } finally {
    Payment.find = original;
  }
});

test('initiatePaymentForExistingOrder rejects when order belongs to another buyer', async () => {
  const original = Order.findById;
  Order.findById = async () => ({
    _id: new mongoose.Types.ObjectId(),
    buyerEmail: 'owner@example.com',
    status: 'pending',
    paymentStatus: 'unpaid',
  });
  try {
    await assert.rejects(
      () => initiatePaymentForExistingOrder({ email: 'other@example.com' }, '65f000000000000000000001'),
      (err) => err.statusCode === 403
    );
  } finally {
    Order.findById = original;
  }
});

test('initiatePaymentForExistingOrder rejects non-pending/unpaid order', async () => {
  const original = Order.findById;
  Order.findById = async () => ({
    _id: new mongoose.Types.ObjectId(),
    buyerEmail: 'buyer@example.com',
    status: 'confirmed',
    paymentStatus: 'paid',
  });
  try {
    await assert.rejects(
      () => initiatePaymentForExistingOrder({ email: 'buyer@example.com' }, '65f000000000000000000001'),
      (err) => err.statusCode === 409
    );
  } finally {
    Order.findById = original;
  }
});

test('verifyOperator rejects unverified operator with 403 (security preserved)', () => {
  const res = mockRes();
  let next = false;
  verifyOperator({ user: { role: 'operator', isVerified: false } }, res, () => { next = true; });
  assert.equal(next, false);
  assert.equal(res.statusCode, 403);
  assert.match(String(res.body?.message || ''), /not verified/i);
});

test('verifyOperator allows verified operator', () => {
  const res = mockRes();
  let next = false;
  verifyOperator({ user: { role: 'operator', isVerified: true } }, res, () => { next = true; });
  assert.equal(next, true);
});

test('verifyOperatorAccount allows unverified operator (dashboard read access)', () => {
  const res = mockRes();
  let next = false;
  verifyOperatorAccount({ user: { role: 'operator', isVerified: false } }, res, () => { next = true; });
  assert.equal(next, true);
});

test('verifyOperatorAccount allows verified operator', () => {
  const res = mockRes();
  let next = false;
  verifyOperatorAccount({ user: { role: 'operator', isVerified: true } }, res, () => { next = true; });
  assert.equal(next, true);
});

test('verifyOperatorAccount rejects non-operator roles', () => {
  for (const role of ['user', 'admin']) {
    const res = mockRes();
    let next = false;
    verifyOperatorAccount({ user: { role, isVerified: true } }, res, () => { next = true; });
    assert.equal(next, false);
    assert.equal(res.statusCode, 403);
  }
});

test('operator stats requires verified operator; unverified is rejected and verified can access (route-level middleware)', async () => {
  const express = (await import('express')).default;
  const { getOperatorStatsController } = await import('../modules/operator/operator.controller.js');
  const { createBatchController } = await import('../modules/batch/batch.controller.js');

  // Stub DB calls used by stats controller/service
  const { Batch } = await import('../modules/batch/batch.model.js');
  const { Payment } = await import('../modules/payment/payment.model.js');
  const origBatchAgg = Batch.aggregate;
  const origPaymentAgg = Payment.aggregate;
  Batch.aggregate = async () => [{ totalBatches: 0, openBatches: 0, totalKgSold: 0 }];
  Payment.aggregate = async () => [{ totalRevenue: 0 }];

  const app = express();
  app.use(express.json());
  // Simulate authenticated unverified operator (as verifyToken would set)
  app.use((req, _res, next) => { req.user = { email: 'op@example.com', role: 'operator', isVerified: false, name: 'Op' }; next(); });
  // Challenge 2: operator stats requires verified operator
  app.get('/api/operator/stats', verifyOperator, getOperatorStatsController);
  // Batch create/update also require verified operator
  app.post('/api/batches', verifyOperator, createBatchController);
  app.patch('/api/batches/:id', verifyOperator, (req, res) => res.status(200).json({ success: true }));
  app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ success: false, message: err.message }));

  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const statsRes = await fetch(`${base}/api/operator/stats`);
    assert.equal(statsRes.status, 403);
    const statsBody = await statsRes.json();
    assert.equal(statsBody.success, false);
    assert.match(String(statsBody.message || ''), /not verified/i);

    const createRes = await fetch(`${base}/api/batches`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(createRes.status, 403);
    const createBody = await createRes.json();
    assert.equal(createBody.success, false);
    assert.match(String(createBody.message || ''), /not verified/i);

    const updateRes = await fetch(`${base}/api/batches/65f000000000000000000001`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(updateRes.status, 403);
    const updateBody = await updateRes.json();
    assert.equal(updateBody.success, false);
    assert.match(String(updateBody.message || ''), /not verified/i);
  } finally {
    Batch.aggregate = origBatchAgg;
    Payment.aggregate = origPaymentAgg;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('verified operator can access operator dashboard stats route (route-level middleware)', async () => {
  const express = (await import('express')).default;
  const { getOperatorStatsController } = await import('../modules/operator/operator.controller.js');

  // Stub DB calls used by stats controller/service
  const { Batch } = await import('../modules/batch/batch.model.js');
  const { Payment } = await import('../modules/payment/payment.model.js');
  const origBatchAgg = Batch.aggregate;
  const origPaymentAgg = Payment.aggregate;
  Batch.aggregate = async () => [{ totalBatches: 2, openBatches: 1, totalKgSold: 50 }];
  Payment.aggregate = async () => [{ totalRevenue: 1200 }];

  const app = express();
  app.use((req, _res, next) => { req.user = { email: 'op@example.com', role: 'operator', isVerified: true, name: 'Op' }; next(); });
  app.get('/api/operator/stats', verifyOperator, getOperatorStatsController);
  app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ success: false, message: err.message }));

  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/operator/stats`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.stats.totalBatches, 2);
  } finally {
    Batch.aggregate = origBatchAgg;
    Payment.aggregate = origPaymentAgg;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('non-operator cannot access operator dashboard stats route (route-level middleware)', async () => {
  const express = (await import('express')).default;
  const { getOperatorStatsController } = await import('../modules/operator/operator.controller.js');

  const app = express();
  app.use((req, _res, next) => { req.user = { email: 'buyer@example.com', role: 'user', isVerified: false, name: 'Buyer' }; next(); });
  app.get('/api/operator/stats', verifyOperator, getOperatorStatsController);
  app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ success: false, message: err.message }));

  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/operator/stats`);
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.success, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
