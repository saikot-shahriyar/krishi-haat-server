import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { Batch } from '../modules/batch/batch.model.js';
import { validateRequest } from '../middlewares/validateRequest.js';
import { validateBatchListQuery } from '../modules/batch/batch.validation.js';
import { listBatchesController } from '../modules/batch/batch.controller.js';

let originals;
let captured;
let server;
let baseUrl;

beforeEach(async () => {
  originals = { find: Batch.find, countDocuments: Batch.countDocuments };
  captured = {};

  Batch.find = (filter) => {
    captured.filter = filter;
    return {
      sort(sort) { captured.sort = sort; return this; },
      skip(n) { captured.skip = n; return this; },
      limit(n) {
        captured.limit = n;
        const total = captured.mockTotal ?? 1;
        const remaining = Math.max(0, total - (captured.skip || 0));
        const count = Math.min(n, remaining);
        return Promise.resolve(Array.from({ length: count }, (_, i) => ({ _id: `b${(captured.skip || 0) + i + 1}` })));
      },
    };
  };
  Batch.countDocuments = async (filter) => { captured.countFilter = filter; return captured.mockTotal ?? 1; };

  const app = express();
  // Mirrors the real route: GET /api/batches with query validation then controller
  app.get('/api/batches', validateRequest(validateBatchListQuery), listBatchesController);
  // minimal error handler to expose status/details like the app
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Internal Server Error',
      details: err.details || undefined,
    });
  });

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  Batch.find = originals.find;
  Batch.countDocuments = originals.countDocuments;
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('validated query reaches controller under Express 5 and original req.query is not mutated', async () => {
  captured.mockTotal = 1;
  // include extra unknown param and unsanitized spacing/case to prove sanitized validatedQuery is used
  const res = await fetch(`${baseUrl}/api/batches?search=%20mango%20&category=Fruit&district=%20Rajshahi%20&sort=price-asc&page=1&limit=9&extra=boom`);
  assert.equal(res.status, 200);
  const body = await res.json();

  // Controller/service used sanitized/normalized values from validatedQuery
  assert.equal(captured.filter.status, 'open');
  assert.deepEqual(captured.sort, { pricePerKg: 1, createdAt: -1 });
  assert.ok(Array.isArray(captured.filter.$or));
  assert.equal(captured.filter.$or[0].title.source, 'mango'); // trimmed
  assert.equal(captured.filter.district.source, '^Rajshahi$'); // trimmed
  assert.equal(captured.skip, 0);
  assert.equal(captured.limit, 9);

  // Response echoes the sanitized/normalized query (not raw req.query)
  assert.equal(body.query.search, 'mango');
  assert.equal(body.query.category, 'Fruit');
  assert.equal(body.query.district, 'Rajshahi');
  assert.equal(body.query.sort, 'price_asc');
  assert.equal(body.query.page, 1);
  assert.equal(body.query.limit, 9);
  // extra param must not be echoed/passed through
  assert.equal(Object.prototype.hasOwnProperty.call(body.query, 'extra'), false);
});

test('original req.query object is not mutated by validation middleware (Express 5)', async () => {
  // Mount a dedicated app to inspect req.query and req.validatedQuery inside the handler
  const app = express();
  let seen;
  app.get('/probe', validateRequest(validateBatchListQuery), (req, res) => {
    seen = {
      queryKeys: Object.keys(req.query).sort(),
      querySearch: req.query.search,
      querySort: req.query.sort,
      hasValidatedQuery: Object.prototype.hasOwnProperty.call(req, 'validatedQuery'),
      validatedSearch: req.validatedQuery?.search,
      validatedSort: req.validatedQuery?.sort,
      sameReference: req.query === req.validatedQuery,
    };
    res.json({ ok: true });
  });

  const probeServer = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = probeServer.address();
    const res = await fetch(`http://127.0.0.1:${port}/probe?search=%20mango%20&sort=price-asc&page=1&limit=9`);
    assert.equal(res.status, 200);

    // Original req.query was not replaced/mutated to the sanitized object
    assert.equal(seen.querySearch, ' mango '); // raw parsed value remains
    assert.equal(seen.querySort, 'price-asc'); // raw parsed value remains
    assert.equal(seen.hasValidatedQuery, true);
    assert.equal(seen.validatedSearch, 'mango'); // sanitized
    assert.equal(seen.validatedSort, 'price_asc'); // normalized
    assert.equal(seen.sameReference, false);
  } finally {
    await new Promise((resolve) => probeServer.close(resolve));
  }
});

test('sorting options work through actual middleware/controller flow', async () => {
  const cases = [
    { sort: 'price-asc', expected: { pricePerKg: 1, createdAt: -1 } },
    { sort: 'price-desc', expected: { pricePerKg: -1, createdAt: -1 } },
    { sort: 'harvest-asc', expected: { harvestDate: 1, createdAt: -1 } },
  ];

  for (const c of cases) {
    captured.sort = undefined;
    const res = await fetch(`${baseUrl}/api/batches?sort=${encodeURIComponent(c.sort)}&page=1&limit=9`);
    assert.equal(res.status, 200, `expected 200 for sort=${c.sort}`);
    const body = await res.json();
    assert.deepEqual(captured.sort, c.expected, `sort map mismatch for ${c.sort}`);
    // response echoes normalized sort value
    const normalized = c.sort.replace('-', '_');
    assert.equal(body.query.sort, normalized);
  }
});

test('invalid sorting values return HTTP 400 through middleware/controller flow', async () => {
  const res = await fetch(`${baseUrl}/api/batches?sort=priceUp`);
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.success, false);
  assert.equal(body.message, 'Validation failed.');
  assert.match(body.details?.sort || '', /sort must be one of/i);
});

test('existing search, filtering and pagination behavior remains intact through request flow', async () => {
  captured.mockTotal = 20;
  const res = await fetch(`${baseUrl}/api/batches?search=mango&category=Fruit&district=Rajshahi&sort=price-desc&page=2&limit=9`);
  assert.equal(res.status, 200);
  const body = await res.json();

  assert.deepEqual(captured.filter, captured.countFilter);
  assert.equal(captured.filter.status, 'open');
  assert.equal(captured.filter.category, 'Fruit');
  assert.ok(Array.isArray(captured.filter.$or));
  assert.equal(captured.filter.$or[0].title.test('sweet mango'), true);
  assert.equal(captured.filter.district.test('Rajshahi'), true);
  assert.deepEqual(captured.sort, { pricePerKg: -1, createdAt: -1 });
  assert.equal(captured.skip, 9);
  assert.equal(captured.limit, 9);

  assert.equal(body.total, 20);
  assert.equal(body.page, 2);
  assert.equal(body.totalPages, 3);
  assert.equal(body.data.batches.length, 9);
  assert.equal(body.query.search, 'mango');
  assert.equal(body.query.category, 'Fruit');
  assert.equal(body.query.district, 'Rajshahi');
  assert.equal(body.query.sort, 'price_desc');
  assert.equal(body.query.limit, 9);
});
