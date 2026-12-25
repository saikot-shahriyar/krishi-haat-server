import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { Batch } from '../modules/batch/batch.model.js';
import { askHarvestAssistant } from '../modules/ai/ai.service.js';

let originalFind;
let originalFetch;
let originalApiKey;

function makeQuery(result) {
  return {
    select() { return this; },
    sort() { return this; },
    limit() { return Promise.resolve(result); },
  };
}

function mockGeminiReply(text = 'OK') {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
    }),
  });
}

beforeEach(() => {
  originalFind = Batch.find;
  originalFetch = globalThis.fetch;
  originalApiKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  Batch.find = () => makeQuery([]);
  mockGeminiReply('Assistant reply');
});

afterEach(() => {
  Batch.find = originalFind;
  globalThis.fetch = originalFetch;
  if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalApiKey;
});

function uniqueUser(suffix) {
  return { email: `msglen-${suffix}-${Date.now()}-${Math.random()}@example.com` };
}

test('exactly 500 characters is accepted (not truncated)', async () => {
  const message = 'a'.repeat(500);
  let capturedBody;
  globalThis.fetch = async (_url, options) => {
    capturedBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }),
    };
  };

  const result = await askHarvestAssistant(uniqueUser('500'), { message });

  assert.equal(result.reply, 'ok');
  const promptText = capturedBody.contents[0].parts[0].text;
  assert.ok(promptText.includes(message), 'full 500-char message should be sent to Gemini');
  assert.ok(!promptText.includes('a'.repeat(501)), 'message must not be extended');
  // Ensure the exact message length was preserved (no truncation)
  const buyerQuestionSection = promptText.split('BUYER_QUESTION:\n')[1];
  assert.equal(buyerQuestionSection, message);
});

test('501 characters is rejected with HTTP 400 and clear validation error', async () => {
  const message = 'b'.repeat(501);
  let fetchCalled = false;
  globalThis.fetch = async () => { fetchCalled = true; throw new Error('should not be called'); };

  await assert.rejects(
    () => askHarvestAssistant(uniqueUser('501'), { message }),
    (err) => {
      assert.equal(err.statusCode, 400);
      assert.equal(err.message, 'Validation failed.');
      assert.match(err.details?.message || '', /at most 500 characters/i);
      return true;
    }
  );

  assert.equal(fetchCalled, false, 'Gemini should not be called for oversized message');
});

test('whitespace-normalized message is handled consistently (accepted when normalized length is 500)', async () => {
  // 250 words separated by multiple spaces/newlines collapse to single spaces: "word word ..." => 4*250-1 = 999? No.
  // Build a message that is over 500 raw chars due to whitespace but normalizes to exactly 500.
  const core = 'a'.repeat(498); // 498 chars
  const raw = `  ${core}  b  `; // trims to "a...a  b" then collapses spaces => "a...a b" (500 chars)
  // Let's compute carefully.
  const normalized = raw.trim().replace(/\s+/g, ' ');
  assert.equal(normalized.length, 500, 'test setup: normalized message should be exactly 500 chars');

  let capturedBody;
  globalThis.fetch = async (_url, options) => {
    capturedBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }),
    };
  };

  const result = await askHarvestAssistant(uniqueUser('ws-500'), { message: raw });
  assert.equal(result.reply, 'ok');
  const buyerQuestionSection = capturedBody.contents[0].parts[0].text.split('BUYER_QUESTION:\n')[1];
  assert.equal(buyerQuestionSection, normalized);
});

test('whitespace-normalized message over 500 chars is rejected (no silent truncation)', async () => {
  // Raw has extra whitespace but normalized content exceeds 500.
  const core = 'x'.repeat(501);
  const raw = `  ${core.slice(0, 250)}   ${core.slice(250)}  `;
  const normalized = raw.trim().replace(/\s+/g, ' ');
  assert.equal(normalized.length, 502, 'test setup: normalized message should be 502 chars');

  let fetchCalled = false;
  globalThis.fetch = async () => { fetchCalled = true; throw new Error('should not be called'); };

  await assert.rejects(
    () => askHarvestAssistant(uniqueUser('ws-501'), { message: raw }),
    (err) => {
      assert.equal(err.statusCode, 400);
      assert.match(err.details?.message || '', /at most 500 characters/i);
      return true;
    }
  );
  assert.equal(fetchCalled, false);
});

test('empty messages are still rejected by existing validation', async () => {
  await assert.rejects(
    () => askHarvestAssistant(uniqueUser('empty'), { message: '' }),
    (err) => {
      assert.equal(err.statusCode, 400);
      assert.equal(err.message, 'Validation failed.');
      assert.equal(err.details?.message, 'message is required.');
      return true;
    }
  );

  await assert.rejects(
    () => askHarvestAssistant(uniqueUser('spaces'), { message: '    \n\t   ' }),
    (err) => {
      assert.equal(err.statusCode, 400);
      assert.equal(err.details?.message, 'message is required.');
      return true;
    }
  );

  await assert.rejects(
    () => askHarvestAssistant(uniqueUser('missing'), {}),
    (err) => {
      assert.equal(err.statusCode, 400);
      assert.equal(err.details?.message, 'message is required.');
      return true;
    }
  );
});
