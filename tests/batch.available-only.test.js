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
      limit(n) {
        q._limit = n;
        captured.limit = n;
        const total = captured.mockTotal ?? 0;
        const remaining = Math.max(0, total - q._skip);
        const count = Math.min(n, remaining);
        const source = captured.mockDocs ?? Array.from({ length: total }, (_, i) => ({ _id: `b${i + 1}` }));
        return Promise.resolve(source.slice(q._skip, q._skip + count));
      },
    };
  };
  Batch.countDocuments = async (filter) => { captured.countFilter = filter; return captured.mockTotal ?? 0; };
});

afterEach(() => {
  Batch.find = originals.find;
  Batch.countDocuments = originals.countDocuments;
});

test('availableOnly=true excludes sold-out/non-open batches before pagination (filter used for find+count)', async () => {
  captured.mockTotal = 12;
  await listBatches({ page: 2, limit: 9, sort: 'newest', availableOnly: true });

  // Both find and count must use the same pre-pagination filter.
  assert.deepEqual(captured.filter, captured.countFilter);
  assert.deepEqual(captured.filter, { status: 'open', availableKg: { $gt: 0 } });
  // Pagination still applied after filtering.
  assert.equal(captured.skip, 9);
  assert.equal(captured.limit, 9);
  assert.deepEqual(captured.sort, { createdAt: -1, _id: -1 });
});

test('availableOnly=true returns newest eligible batches and allows selecting the first 6 of 9', async () => {
  // Simulate 9 eligible newest-first batches returned by page 1 query.
  captured.mockDocs = [
    { _id: 'b10', status: 'open', availableKg: 5, createdAt: '2026-12-10' },
    { _id: 'b9',  status: 'open', availableKg: 1, createdAt: '2026-12-09' },
    { _id: 'b8',  status: 'open', availableKg: 20, createdAt: '2026-12-08' },
    { _id: 'b7',  status: 'open', availableKg: 3, createdAt: '2026-12-07' },
    { _id: 'b6',  status: 'open', availableKg: 9, createdAt: '2026-12-06' },
    { _id: 'b5',  status: 'open', availableKg: 2, createdAt: '2026-12-05' },
    { _id: 'b4',  status: 'open', availableKg: 7, createdAt: '2026-12-04' },
    { _id: 'b3',  status: 'open', availableKg: 4, createdAt: '2026-12-03' },
    { _id: 'b2',  status: 'open', availableKg: 8, createdAt: '2026-12-02' },
  ];
  captured.mockTotal = 9;

  const result = await listBatches({ page: 1, limit: 9, sort: 'newest', availableOnly: true });

  assert.deepEqual(captured.filter, { status: 'open', availableKg: { $gt: 0 } });
  assert.equal(result.batches.length, 9); // API page still returns 9 per page
  const homeSelection = result.batches.slice(0, 6);
  assert.equal(homeSelection.length, 6);
  assert.deepEqual(homeSelection.map((b) => b._id), ['b10', 'b9', 'b8', 'b7', 'b6', 'b5']);
});

test('existing behavior unchanged when availableOnly is omitted', async () => {
  captured.mockTotal = 12;
  const result = await listBatches({ page: 1, limit: 9, sort: 'newest' });

  assert.deepEqual(captured.filter, { status: 'open' });
  assert.equal('availableKg' in captured.filter, false);
  assert.deepEqual(captured.sort, { createdAt: -1, _id: -1 });
  assert.equal(captured.skip, 0);
  assert.equal(captured.limit, 9);
  assert.equal(result.total, 12);
  assert.equal(result.totalPages, 2);
  assert.equal(result.page, 1);
});

test('pagination still returns 9 items per page with availableOnly=true', async () => {
  captured.mockTotal = 20;
  const result = await listBatches({ page: 1, limit: 9, sort: 'newest', availableOnly: true });

  assert.equal(captured.limit, 9);
  assert.equal(result.batches.length, 9);
  assert.equal(result.totalPages, 3);
  assert.equal(result.page, 1);

  const page2 = await listBatches({ page: 2, limit: 9, sort: 'newest', availableOnly: true });
  assert.equal(captured.skip, 9);
  assert.equal(page2.batches.length, 9);
});

test('validateBatchListQuery accepts availableOnly=true/false and rejects invalid values', () => {
  const t = validateBatchListQuery({ query: { availableOnly: 'true', page: '1', limit: '9', sort: 'newest' } });
  assert.equal(t.query.availableOnly, true);

  const f = validateBatchListQuery({ query: { availableOnly: 'false' } });
  assert.equal(f.query.availableOnly, false);

  const omitted = validateBatchListQuery({ query: {} });
  assert.equal('availableOnly' in omitted.query, false);

  assert.throws(() => validateBatchListQuery({ query: { availableOnly: '1' } }), (err) => err.statusCode === 400);
  assert.throws(() => validateBatchListQuery({ query: { availableOnly: 'yes' } }), (err) => err.statusCode === 400);
});
