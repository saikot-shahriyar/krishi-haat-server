import test, { beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';

import { Batch } from '../modules/batch/batch.model.js';
import { getRelevantBatches } from '../modules/ai/ai.service.js';
import { getDhakaTodayDateString } from '../utils/harvestDate.js';

let originalFind;
let findCalls;

function makeQuery(result) {
  const q = {
    select() { return this; },
    sort() { return this; },
    limit() { return Promise.resolve(result); },
  };
  return q;
}

beforeEach(() => {
  originalFind = Batch.find;
  findCalls = [];
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-23T04:15:00.000Z') }); // 2026-12-23 10:15:00 Asia/Dhaka
});

afterEach(() => {
  Batch.find = originalFind;
  mock.timers.reset();
});

function expectedHarvestFloor() {
  const todayDhaka = getDhakaTodayDateString(new Date());
  return new Date(`${todayDhaka}T00:00:00.000Z`);
}

test('batch query includes open, availableKg>0, and harvestDate >= Dhaka today (keyword path)', async () => {
  Batch.find = (filter) => {
    findCalls.push(filter);
    return makeQuery([]);
  };

  await getRelevantBatches('fresh tomato dhaka');

  assert.equal(findCalls.length, 2, 'keyword miss should trigger fallback query');
  const floor = expectedHarvestFloor();

  for (const filter of findCalls) {
    assert.equal(filter.status, 'open');
    assert.deepEqual(filter.availableKg, { $gt: 0 });
    assert.deepEqual(filter.harvestDate, { $gte: floor });
  }

  // Primary query keeps relevance OR conditions.
  assert.ok(Array.isArray(findCalls[0].$or));
  assert.ok(findCalls[0].$or.length > 0);
  // Fallback query should not carry keyword OR filter.
  assert.equal('$or' in findCalls[1], false);
});

test('past harvest dates are excluded while today/future are included by filter boundary', async () => {
  const floor = expectedHarvestFloor();
  // Floor is Dhaka-today UTC midnight; "yesterday" is below floor, today/future are >= floor.
  const yesterday = new Date(floor.getTime() - 24 * 60 * 60 * 1000);
  const today = new Date(floor.getTime());
  const future = new Date(floor.getTime() + 24 * 60 * 60 * 1000);

  assert.ok(yesterday < floor, 'yesterday is before floor (excluded)');
  assert.ok(today >= floor, 'today is on/after floor (included)');
  assert.ok(future >= floor, 'future is on/after floor (included)');

  Batch.find = (filter) => {
    findCalls.push(filter);
    // Simulate MongoDB behavior for the harvestDate condition against sample docs.
    const docs = [
      { _id: 'past', title: 'Past batch', cropName: 'Tomato', category: 'Vegetable', district: 'Dhaka', harvestDate: yesterday, availableKg: 10, minOrderKg: 1, pricePerKg: 50, deliveryCharge: 30, farmName: 'A', status: 'open' },
      { _id: 'today', title: 'Today batch', cropName: 'Tomato', category: 'Vegetable', district: 'Dhaka', harvestDate: today, availableKg: 10, minOrderKg: 1, pricePerKg: 50, deliveryCharge: 30, farmName: 'B', status: 'open' },
      { _id: 'future', title: 'Future batch', cropName: 'Tomato', category: 'Vegetable', district: 'Dhaka', harvestDate: future, availableKg: 10, minOrderKg: 1, pricePerKg: 50, deliveryCharge: 30, farmName: 'C', status: 'open' },
    ];
    const filtered = docs.filter((d) => d.status === filter.status && d.availableKg > 0 && d.harvestDate >= filter.harvestDate.$gte);
    return makeQuery(filtered);
  };

  const results = await getRelevantBatches('tomato');

  assert.deepEqual(results.map((b) => b.batchId), ['today', 'future']);
  assert.ok(!results.some((b) => b.batchId === 'past'));
});

test('existing open/available stock conditions still exclude closed or sold-out batches', async () => {
  const floor = expectedHarvestFloor();
  const validDate = new Date(floor.getTime() + 24 * 60 * 60 * 1000);

  Batch.find = (filter) => {
    findCalls.push(filter);
    const docs = [
      { _id: 'open-ok', title: 'Open', cropName: 'Potato', category: 'Vegetable', district: 'Dhaka', harvestDate: validDate, availableKg: 5, minOrderKg: 1, pricePerKg: 40, deliveryCharge: 20, farmName: 'A', status: 'open' },
      { _id: 'soldout', title: 'Sold out', cropName: 'Potato', category: 'Vegetable', district: 'Dhaka', harvestDate: validDate, availableKg: 0, minOrderKg: 1, pricePerKg: 40, deliveryCharge: 20, farmName: 'B', status: 'open' },
      { _id: 'cancelled', title: 'Cancelled', cropName: 'Potato', category: 'Vegetable', district: 'Dhaka', harvestDate: validDate, availableKg: 5, minOrderKg: 1, pricePerKg: 40, deliveryCharge: 20, farmName: 'C', status: 'cancelled' },
      { _id: 'dispatched', title: 'Dispatched', cropName: 'Potato', category: 'Vegetable', district: 'Dhaka', harvestDate: validDate, availableKg: 5, minOrderKg: 1, pricePerKg: 40, deliveryCharge: 20, farmName: 'D', status: 'dispatched' },
    ];
    const filtered = docs.filter((d) => {
      if (filter.status && d.status !== filter.status) return false;
      if (filter.availableKg?.$gt !== undefined && !(d.availableKg > filter.availableKg.$gt)) return false;
      if (filter.harvestDate?.$gte && d.harvestDate < filter.harvestDate.$gte) return false;
      return true;
    });
    return makeQuery(filtered);
  };

  const results = await getRelevantBatches('potato');
  assert.deepEqual(results.map((b) => b.batchId), ['open-ok']);
  assert.deepEqual(findCalls[0].status, 'open');
  assert.deepEqual(findCalls[0].availableKg, { $gt: 0 });
});

test('fallback query (no keyword match) also applies harvestDate filter', async () => {
  const floor = expectedHarvestFloor();
  Batch.find = (filter) => {
    findCalls.push(filter);
    return makeQuery([]);
  };

  await getRelevantBatches('zzzzzz-no-match-term');

  assert.equal(findCalls.length, 2);
  assert.deepEqual(findCalls[0].harvestDate, { $gte: floor });
  assert.deepEqual(findCalls[1].harvestDate, { $gte: floor });
  // fallback has no $or
  assert.equal('$or' in findCalls[1], false);
});
