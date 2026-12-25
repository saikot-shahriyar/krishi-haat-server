import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCreateBatch, validateUpdateBatch } from '../modules/batch/batch.validation.js';
import { getDhakaTodayDateString } from '../utils/harvestDate.js';

function makeCreateBody(overrides = {}) {
  return {
    cropId: '507f1f77bcf86cd799439011',
    title: 'Fresh Tomatoes',
    description: 'Good batch',
    image: 'https://example.com/tomato.jpg',
    district: 'Dhaka',
    harvestDate: '2099-01-01',
    totalKg: 100,
    pricePerKg: 50,
    minOrderKg: 1,
    deliveryCharge: 20,
    ...overrides,
  };
}

test('create batch validation rejects past harvestDate (BD calendar)', () => {
  assert.throws(
    () => validateCreateBatch({ body: makeCreateBody({ harvestDate: '2000-01-01' }) }),
    (err) => err.statusCode === 400 && /future date/i.test(err.details?.harvestDate || '')
  );
});

test('create batch validation rejects today harvestDate (BD calendar)', () => {
  const todayBd = getDhakaTodayDateString(new Date());
  assert.throws(
    () => validateCreateBatch({ body: makeCreateBody({ harvestDate: todayBd }) }),
    (err) => err.statusCode === 400 && /future date/i.test(err.details?.harvestDate || '')
  );
});

test('create batch validation accepts a future harvestDate', () => {
  const result = validateCreateBatch({ body: makeCreateBody({ harvestDate: '2099-12-31' }) });
  assert.equal(result.body.harvestDate instanceof Date, true);
});

test('update batch validation rejects past/today harvestDate and accepts future', () => {
  const todayBd = getDhakaTodayDateString(new Date());
  assert.throws(
    () => validateUpdateBatch({ body: { harvestDate: todayBd } }),
    (err) => err.statusCode === 400 && /future date/i.test(err.details?.harvestDate || '')
  );

  const ok = validateUpdateBatch({ body: { harvestDate: '2099-12-31' } });
  assert.equal(ok.body.harvestDate instanceof Date, true);
});
