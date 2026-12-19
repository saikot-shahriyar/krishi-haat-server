import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { verifyToken, verifyUser, verifyOperator, verifyAdmin } from '../middlewares/auth.js';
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
