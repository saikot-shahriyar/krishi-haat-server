import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { Batch } from '../modules/batch/batch.model.js';
import { askHarvestAssistant } from '../modules/ai/ai.service.js';

let originalFind;
let originalFetch;
let originalApiKey;
let originalModel;

function makeQuery(result) {
  return {
    select() { return this; },
    sort() { return this; },
    limit() { return Promise.resolve(result); },
  };
}

beforeEach(() => {
  originalFind = Batch.find;
  originalFetch = globalThis.fetch;
  originalApiKey = process.env.GEMINI_API_KEY;
  originalModel = process.env.GEMINI_MODEL;
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  delete process.env.GEMINI_MODEL;
  Batch.find = () => makeQuery([]);
});

afterEach(() => {
  Batch.find = originalFind;
  globalThis.fetch = originalFetch;
  if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalApiKey;
  if (originalModel === undefined) delete process.env.GEMINI_MODEL;
  else process.env.GEMINI_MODEL = originalModel;
});

function uniqueUser(suffix) {
  return { email: `gemini-timeout-${suffix}-${Date.now()}-${Math.random()}@example.com` };
}

test('passes an AbortSignal timeout to Gemini fetch', async () => {
  let capturedOptions;
  globalThis.fetch = async (_url, options) => {
    capturedOptions = options;
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }),
    };
  };

  const result = await askHarvestAssistant(uniqueUser('signal'), { message: 'tomato' });

  assert.equal(result.reply, 'ok');
  assert.ok(capturedOptions.signal instanceof AbortSignal, 'fetch should receive an AbortSignal');
  assert.equal(capturedOptions.signal.aborted, false, 'signal should not be aborted during normal request');
});

test('timed-out Gemini request returns HTTP 504 with user-friendly message', async () => {
  globalThis.fetch = async () => {
    const err = new Error('The operation was aborted due to timeout');
    err.name = 'TimeoutError';
    throw err;
  };

  await assert.rejects(
    () => askHarvestAssistant(uniqueUser('timeout'), { message: 'tomato' }),
    (err) => {
      assert.equal(err.statusCode, 504);
      assert.equal(err.message, 'The AI service took too long to respond. Please try again.');
      assert.equal(err.isOperational, true);
      // No internal details leaked
      assert.ok(!err.message.includes('aborted'));
      assert.ok(!err.message.includes('TimeoutError'));
      return true;
    }
  );
});

test('existing successful responses remain unchanged', async () => {
  let capturedOptions;
  globalThis.fetch = async (_url, options) => {
    capturedOptions = options;
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'Fresh advice' }] }, finishReason: 'STOP' }] }),
    };
  };

  const result = await askHarvestAssistant(uniqueUser('success'), { message: 'potato storage tips' });

  assert.equal(result.reply, 'Fresh advice');
  assert.deepEqual(result.context, { batchesConsidered: 0, model: 'gemini-3.1-flash-lite' });
  assert.equal(capturedOptions.method, 'POST');
});

test('other Gemini/network errors still return existing 502 behavior', async () => {
  globalThis.fetch = async () => {
    throw new Error('network down');
  };

  await assert.rejects(
    () => askHarvestAssistant(uniqueUser('network'), { message: 'hello' }),
    (err) => {
      assert.equal(err.statusCode, 502);
      assert.equal(err.message, 'Failed to connect to the AI service.');
      return true;
    }
  );
});

test('non-timeout API error responses remain unchanged (429 example)', async () => {
  globalThis.fetch = async () => ({
    ok: false,
    status: 429,
    json: async () => ({ error: { message: 'rate limited upstream' } }),
  });

  await assert.rejects(
    () => askHarvestAssistant(uniqueUser('429'), { message: 'hello' }),
    (err) => {
      assert.equal(err.statusCode, 429);
      assert.equal(err.message, 'AI service is rate-limited. Please try again shortly.');
      return true;
    }
  );
});
