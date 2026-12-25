import test, { beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';

import { checkRateLimit, rateBuckets } from '../modules/ai/ai.service.js';

beforeEach(() => {
  rateBuckets.clear();
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T00:00:00.000Z') });
});

afterEach(() => {
  rateBuckets.clear();
  mock.timers.reset();
});

test('allows 10 requests per user per minute and blocks the 11th with HTTP 429', () => {
  for (let i = 0; i < 10; i += 1) {
    assert.doesNotThrow(() => checkRateLimit('user-a@example.com'));
  }

  assert.throws(
    () => checkRateLimit('user-a@example.com'),
    (err) => {
      assert.equal(err.statusCode, 429);
      assert.match(err.message, /Too many AI requests\. Please try again in \d+ seconds\./);
      return true;
    }
  );
});

test('window resets after 60 seconds (expired timestamps no longer block)', () => {
  for (let i = 0; i < 10; i += 1) {
    checkRateLimit('user-reset@example.com');
  }
  assert.throws(() => checkRateLimit('user-reset@example.com'), (err) => err.statusCode === 429);

  // Advance just under 60s: still blocked.
  mock.timers.tick(59_000);
  assert.throws(() => checkRateLimit('user-reset@example.com'), (err) => err.statusCode === 429);

  // Advance past the 60s window: allowed again.
  mock.timers.tick(2_000); // total 61s
  assert.doesNotThrow(() => checkRateLimit('user-reset@example.com'));
});

test('different users have independent limits', () => {
  for (let i = 0; i < 10; i += 1) {
    checkRateLimit('user-a@example.com');
  }
  assert.throws(() => checkRateLimit('user-a@example.com'), (err) => err.statusCode === 429);

  // Different user should still be allowed.
  for (let i = 0; i < 10; i += 1) {
    assert.doesNotThrow(() => checkRateLimit('user-b@example.com'));
  }
  assert.throws(() => checkRateLimit('user-b@example.com'), (err) => err.statusCode === 429);

  // Original user still blocked within same window.
  assert.throws(() => checkRateLimit('user-a@example.com'), (err) => err.statusCode === 429);
});

test('expired entries are cleaned up to prevent unbounded memory growth', () => {
  // Create stale entries for many users.
  for (let i = 0; i < 50; i += 1) {
    checkRateLimit(`stale-${i}@example.com`);
  }
  assert.equal(rateBuckets.size, 50);

  // Advance past the window so all existing entries are expired.
  mock.timers.tick(61_000);

  // A new request for a fresh user should trigger cleanup of expired entries.
  checkRateLimit('fresh@example.com');

  // Only the fresh active user should remain.
  assert.equal(rateBuckets.size, 1);
  assert.ok(rateBuckets.has('fresh@example.com'));
  assert.ok(!rateBuckets.has('stale-0@example.com'));
});

test('anonymous key is rate-limited consistently', () => {
  for (let i = 0; i < 10; i += 1) {
    assert.doesNotThrow(() => checkRateLimit(undefined));
  }
  assert.throws(
    () => checkRateLimit(undefined),
    (err) => {
      assert.equal(err.statusCode, 429);
      assert.match(err.message, /Too many AI requests/);
      return true;
    }
  );
});
