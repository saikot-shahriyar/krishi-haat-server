import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { Batch } from '../modules/batch/batch.model.js';
import { listBatches } from '../modules/batch/batch.service.js';
import { validateBatchListQuery } from '../modules/batch/batch.validation.js';

let originals;
let capturedFilter;
let capturedSort;
let capturedSkip;
let capturedLimit;

beforeEach(() => {
  originals = { find: Batch.find, countDocuments: Batch.countDocuments };
  capturedFilter = capturedSort = capturedSkip = capturedLimit = undefined;

  Batch.find = (filter) => {
    capturedFilter = filter;
    return {
      sort(sort) { capturedSort = sort; return this; },
      skip(n) { capturedSkip = n; return this; },
      limit(n) { capturedLimit = n; return Promise.resolve([{ _id: 'b1' }]); },
    };
  };
  Batch.countDocuments = async (filter) => { capturedFilter = filter; return 1; };
});

afterEach(() => {
  Batch.find = originals.find;
  Batch.countDocuments = originals.countDocuments;
});

test('default listing returns only open batches with newest sort and pagination', async () => {
  const result = await listBatches({ page: 1, limit: 9, sort: 'newest' });
  assert.deepEqual(capturedFilter, { status: 'open' });
  assert.deepEqual(capturedSort, { createdAt: -1, _id: -1 });
  assert.equal(capturedSkip, 0);
  assert.equal(capturedLimit, 9);
  assert.equal(result.total, 1);
  assert.equal(result.page, 1);
});

test('search matches batch title or crop name safely (escaped regex)', async () => {
  await listBatches({ page: 1, limit: 9, search: 'man.go+', sort: 'newest' });
  assert.equal(capturedFilter.status, 'open');
  assert.ok(Array.isArray(capturedFilter.$or));
  assert.equal(capturedFilter.$or.length, 2);
  assert.equal(capturedFilter.$or[0].title instanceof RegExp, true);
  assert.equal(capturedFilter.$or[1].cropName instanceof RegExp, true);
  // regex should be escaped/literal, not treat '.' as wildcard or '+' as quantifier
  assert.equal(capturedFilter.$or[0].title.test('man.go+'), true);
  assert.equal(capturedFilter.$or[0].title.test('manXgo+'), false);
  assert.equal(capturedFilter.$or[0].title.test('man.goooo'), false);
  assert.equal(capturedFilter.$or[0].title.flags.includes('i'), true);
});

test('category and district filters are applied', async () => {
  await listBatches({ page: 1, limit: 9, category: 'Fruit', district: 'Rajshahi', sort: 'newest' });
  assert.equal(capturedFilter.status, 'open');
  assert.equal(capturedFilter.category, 'Fruit');
  assert.equal(capturedFilter.district instanceof RegExp, true);
  assert.equal(capturedFilter.district.source, '^Rajshahi$');
});

test('combined search/category/district/sort are applied together', async () => {
  await listBatches({ page: 2, limit: 9, search: 'mango', category: 'Fruit', district: 'Rajshahi', sort: 'price_asc' });
  assert.equal(capturedFilter.status, 'open');
  assert.equal(capturedFilter.category, 'Fruit');
  assert.ok(capturedFilter.$or);
  assert.ok(capturedFilter.district);
  assert.deepEqual(capturedSort, { pricePerKg: 1, createdAt: -1 });
  assert.equal(capturedSkip, 9);
});

test('supports all three required sorting options', async () => {
  await listBatches({ page: 1, limit: 9, sort: 'price_asc' });
  assert.deepEqual(capturedSort, { pricePerKg: 1, createdAt: -1 });

  await listBatches({ page: 1, limit: 9, sort: 'price_desc' });
  assert.deepEqual(capturedSort, { pricePerKg: -1, createdAt: -1 });

  await listBatches({ page: 1, limit: 9, sort: 'harvest_asc' });
  assert.deepEqual(capturedSort, { harvestDate: 1, createdAt: -1 });
});

test('validation accepts hyphenated sort aliases and normalizes them', () => {
  const req = { query: { sort: 'price-asc', page: '1', limit: '9' } };
  const result = validateBatchListQuery(req);
  assert.equal(result.query.sort, 'price_asc');

  const req2 = { query: { sort: 'price-desc' } };
  assert.equal(validateBatchListQuery(req2).query.sort, 'price_desc');

  const req3 = { query: { sort: 'harvest-asc' } };
  assert.equal(validateBatchListQuery(req3).query.sort, 'harvest_asc');
});

test('invalid query handling is safe (rejects invalid sort/category/page)', () => {
  assert.throws(() => validateBatchListQuery({ query: { sort: 'priceUp' } }), (err) => err.statusCode === 400);
  assert.throws(() => validateBatchListQuery({ query: { category: 'Nope' } }), (err) => err.statusCode === 400);
  assert.throws(() => validateBatchListQuery({ query: { page: '0' } }), (err) => err.statusCode === 400);
  assert.throws(() => validateBatchListQuery({ query: { limit: '999' } }), (err) => err.statusCode === 400);
});
