import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { Batch } from '../modules/batch/batch.model.js';
import { updateBatch } from '../modules/batch/batch.service.js';

const operator = { email: 'op@example.com', name: 'Operator', role: 'operator', isVerified: true };

function makeBatch(overrides = {}) {
  return {
    _id: '64b200000000000000000001',
    cropId: '64b100000000000000000001',
    cropName: 'Tomato',
    category: 'Vegetable',
    title: 'Tomato Lot',
    description: 'Desc',
    image: 'https://example.com/tomato.jpg',
    district: 'Bogura',
    harvestDate: new Date('2026-12-30'),
    totalKg: 100,
    availableKg: 80,
    pricePerKg: 45,
    minOrderKg: 5,
    deliveryCharge: 50,
    status: 'open',
    operatorName: 'Operator',
    operatorEmail: 'op@example.com',
    farmName: 'Farm',
    createdAt: new Date('2026-01-01'),
    ...overrides,
  };
}

let originals;
let calls;

beforeEach(() => {
  originals = {
    findById: Batch.findById,
    findOneAndUpdate: Batch.findOneAndUpdate,
  };
  calls = { findById: [], findOneAndUpdate: [] };
});

afterEach(() => {
  Batch.findById = originals.findById;
  Batch.findOneAndUpdate = originals.findOneAndUpdate;
});

test('non-totalKg update does not overwrite availableKg (preserves concurrent payment deduction)', async () => {
  // Pre-read sees stale availableKg=80, but a concurrent payment already deducted stock in DB.
  // The update must NOT include availableKg, so the deduction is preserved.
  const staleBatch = makeBatch({ totalKg: 100, availableKg: 80 });
  const dbAfterConcurrentPayment = makeBatch({ totalKg: 100, availableKg: 70, title: 'New Title' });

  Batch.findById = async (id) => {
    calls.findById.push({ id });
    return { ...staleBatch };
  };
  Batch.findOneAndUpdate = async (filter, update, options) => {
    calls.findOneAndUpdate.push({ filter, update, options });
    return { ...dbAfterConcurrentPayment };
  };

  const result = await updateBatch(staleBatch._id, operator, { title: 'New Title' });

  assert.equal(calls.findOneAndUpdate.length, 1);
  const call = calls.findOneAndUpdate[0];
  assert.deepEqual(call.filter, { _id: staleBatch._id, operatorEmail: operator.email, status: 'open' });
  assert.deepEqual(call.update, { $set: { title: 'New Title' } });
  assert.equal('availableKg' in (call.update.$set || {}), false);
  assert.equal(call.options.new, true);
  assert.equal(call.options.runValidators, true);
  assert.equal(result.availableKg, 70);
});

test('totalKg change uses atomic delta so concurrent payment deduction is preserved', async () => {
  // Stale read: total=100, available=80 (sold=20). Operator increases total to 150.
  // Concurrent payment deducted 10kg before our atomic write, so DB currently has available=70.
  // Atomic pipeline should compute available = currentAvailable + (newTotal - currentTotal) = 70 + 50 = 120.
  const staleBatch = makeBatch({ totalKg: 100, availableKg: 80 });
  const dbResult = makeBatch({ totalKg: 150, availableKg: 120 });

  Batch.findById = async () => ({ ...staleBatch });
  Batch.findOneAndUpdate = async (filter, update, options) => {
    calls.findOneAndUpdate.push({ filter, update, options });
    return { ...dbResult };
  };

  const result = await updateBatch(staleBatch._id, operator, { totalKg: 150 });

  assert.equal(calls.findOneAndUpdate.length, 1);
  const call = calls.findOneAndUpdate[0];
  assert.equal(call.filter._id, staleBatch._id);
  assert.equal(call.filter.operatorEmail, operator.email);
  assert.equal(call.filter.status, 'open');
  // Guard ensures new total is not below currently sold quantity in DB.
  assert.deepEqual(call.filter.$expr, { $gte: [150, { $subtract: ['$totalKg', '$availableKg'] }] });

  // Pipeline update computes availableKg from current DB values (atomic, not stale soldKg).
  assert.ok(Array.isArray(call.update));
  assert.equal(call.update.length, 1);
  assert.deepEqual(call.update[0], {
    $set: {
      totalKg: 150,
      availableKg: { $add: ['$availableKg', { $subtract: [150, '$totalKg'] }] },
    },
  });
  assert.equal(call.options.new, true);
  assert.equal(call.options.runValidators, true);
  assert.equal(result.totalKg, 150);
  assert.equal(result.availableKg, 120);
});

test('totalKg change keeps other updated fields and still uses atomic availableKg delta', async () => {
  const staleBatch = makeBatch({ totalKg: 100, availableKg: 80, pricePerKg: 45 });
  const dbResult = makeBatch({ totalKg: 120, availableKg: 100, pricePerKg: 55 });

  Batch.findById = async () => ({ ...staleBatch });
  Batch.findOneAndUpdate = async (filter, update) => {
    calls.findOneAndUpdate.push({ filter, update });
    return { ...dbResult };
  };

  const result = await updateBatch(staleBatch._id, operator, { totalKg: 120, pricePerKg: 55 });

  const call = calls.findOneAndUpdate[0];
  assert.deepEqual(call.update[0].$set.pricePerKg, 55);
  assert.deepEqual(call.update[0].$set.totalKg, 120);
  assert.deepEqual(call.update[0].$set.availableKg, {
    $add: ['$availableKg', { $subtract: [120, '$totalKg'] }],
  });
  assert.equal(result.availableKg, 100);
});

test('rejects totalKg below sold quantity from stale read (clear validation error)', async () => {
  const staleBatch = makeBatch({ totalKg: 100, availableKg: 80 }); // sold 20
  Batch.findById = async () => ({ ...staleBatch });
  Batch.findOneAndUpdate = async () => {
    throw new Error('findOneAndUpdate should not be called when pre-check fails');
  };

  await assert.rejects(
    () => updateBatch(staleBatch._id, operator, { totalKg: 10 }),
    (err) => {
      assert.equal(err.statusCode, 400);
      assert.match(err.details.totalKg, /cannot be less than already sold quantity \(20 kg\)/);
      return true;
    }
  );
});

test('concurrent deduction makes new totalKg too small: atomic guard fails and re-read returns current sold error', async () => {
  // Stale pre-read: sold 20, so totalKg=30 passes pre-check.
  // But concurrent payment deducted more before atomic update; DB now sold 35.
  const staleBatch = makeBatch({ totalKg: 100, availableKg: 80 }); // sold 20
  const latestAfterRace = makeBatch({ totalKg: 100, availableKg: 65 }); // sold 35

  let findByIdCount = 0;
  Batch.findById = async () => {
    findByIdCount += 1;
    return { ...(findByIdCount === 1 ? staleBatch : latestAfterRace) };
  };
  Batch.findOneAndUpdate = async (filter) => {
    calls.findOneAndUpdate.push({ filter });
    // Atomic guard fails because actual sold in DB is 35, so totalKg 30 is below sold.
    return null;
  };

  await assert.rejects(
    () => updateBatch(staleBatch._id, operator, { totalKg: 30 }),
    (err) => {
      assert.equal(err.statusCode, 400);
      assert.match(err.details.totalKg, /cannot be less than already sold quantity \(35 kg\)/);
      return true;
    }
  );
  assert.equal(calls.findOneAndUpdate.length, 1);
  assert.deepEqual(calls.findOneAndUpdate[0].filter.$expr, {
    $gte: [30, { $subtract: ['$totalKg', '$availableKg'] }],
  });
});

test('concurrent status change after pre-read returns 409 (no stale overwrite)', async () => {
  const staleBatch = makeBatch({ status: 'open', totalKg: 100, availableKg: 80 });
  const latestDispatched = makeBatch({ status: 'dispatched', totalKg: 100, availableKg: 80 });

  let findByIdCount = 0;
  Batch.findById = async () => {
    findByIdCount += 1;
    return { ...(findByIdCount === 1 ? staleBatch : latestDispatched) };
  };
  Batch.findOneAndUpdate = async () => null; // filter status:'open' no longer matches

  await assert.rejects(
    () => updateBatch(staleBatch._id, operator, { title: 'Updated' }),
    (err) => {
      assert.equal(err.statusCode, 409);
      assert.match(err.message, /Only open batches can be updated/);
      return true;
    }
  );
});
