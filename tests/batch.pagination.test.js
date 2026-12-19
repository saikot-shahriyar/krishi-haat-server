import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { Batch } from '../modules/batch/batch.model.js';
import { listBatches } from '../modules/batch/batch.service.js';
import { validateBatchListQuery } from '../modules/batch/batch.validation.js';

let originals;
let captured;

beforeEach(() => {
  originals = { find: Batch.find, countDocuments: Batch.countDocuments };
  captured = {};
  Batch.find = (filter) => {
    captured.filter = filter;
    const q = { _skip: 0, _limit: 0 };
    return {
      sort(sort) { captured.sort = sort; return this; },
      skip(n) { q._skip = n; captured.skip = n; return this; },
      limit(n) { q._limit = n; captured.limit = n; const total = captured.mockTotal ?? 0; const remaining = Math.max(0, total - q._skip); const count = Math.min(n, remaining); return Promise.resolve(Array.from({ length: count }, (_, i) => ({ _id: `b${q._skip + i + 1}` }))); },
    };
  };
  Batch.countDocuments = async (filter) => { captured.countFilter = filter; return captured.mockTotal ?? 0; };
});

afterEach(() => {
  Batch.find = originals.find;
  Batch.countDocuments = originals.countDocuments;
});

test('default page is 1 with limit 9', async () => {
  captured.mockTotal = 12;
  const result = await listBatches({ page: 1, limit: 9, sort: 'newest' });
  assert.equal(captured.skip, 0);
  assert.equal(captured.limit, 9);
  assert.equal(result.page, 1);
  assert.equal(result.total, 12);
  assert.equal(result.totalPages, 2);
  assert.equal(result.batches.length, 9);
});

test('page 2 uses skip 9 and returns correct page metadata', async () => {
  captured.mockTotal = 12;
  const result = await listBatches({ page: 2, limit: 9, sort: 'newest' });
  assert.equal(captured.skip, 9);
  assert.equal(captured.limit, 9);
  assert.equal(result.page, 2);
  assert.equal(result.totalPages, 2);
  assert.equal(result.batches.length, 3);
});

test('pagination combined with search/filter/sort uses same filter for find and count', async () => {
  captured.mockTotal = 20;
  await listBatches({ page: 2, limit: 9, search: 'mango', category: 'Fruit', district: 'Rajshahi', sort: 'price_asc' });
  assert.deepEqual(captured.filter, captured.countFilter);
  assert.equal(captured.filter.status, 'open');
  assert.equal(captured.filter.category, 'Fruit');
  assert.ok(captured.filter.$or);
  assert.deepEqual(captured.sort, { pricePerKg: 1, createdAt: -1 });
  assert.equal(captured.skip, 9);
  assert.equal(captured.limit, 9);
});

test('empty results return total 0 and totalPages 1', async () => {
  captured.mockTotal = 0;
  const result = await listBatches({ page: 1, limit: 9, sort: 'newest' });
  assert.deepEqual(result.batches, []);
  assert.equal(result.total, 0);
  assert.equal(result.totalPages, 1);
});

test('invalid page values are rejected safely', () => {
  assert.throws(() => validateBatchListQuery({ query: { page: '0' } }), (e) => e.statusCode === 400);
  assert.throws(() => validateBatchListQuery({ query: { page: '-1' } }), (e) => e.statusCode === 400);
  assert.throws(() => validateBatchListQuery({ query: { page: 'abc' } }), (e) => e.statusCode === 400);
  assert.throws(() => validateBatchListQuery({ query: { page: '1.5' } }), (e) => e.statusCode === 400);
  assert.throws(() => validateBatchListQuery({ query: { limit: '5' } }), (e) => e.statusCode === 400);
});
