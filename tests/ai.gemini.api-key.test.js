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
  process.env.GEMINI_API_KEY = 'super-secret-test-key';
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
  return { email: `gemini-key-${suffix}-${Date.now()}-${Math.random()}@example.com` };
}

test('sends API key via x-goog-api-key header and not in URL', async () => {
  let capturedUrl;
  let capturedOptions;
  globalThis.fetch = async (url, options) => {
    capturedUrl = url;
    capturedOptions = options;
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'hello' }] }, finishReason: 'STOP' }] }),
    };
  };

  const result = await askHarvestAssistant(uniqueUser('header'), { message: 'What tomatoes are available?' });

  assert.equal(result.reply, 'hello');
  assert.equal(capturedOptions.method, 'POST');
  assert.equal(capturedOptions.headers['x-goog-api-key'], 'super-secret-test-key');
  assert.equal(capturedOptions.headers['Content-Type'], 'application/json');

  // URL must not contain the key in any form.
  assert.ok(!capturedUrl.includes('key='), 'URL must not contain key query param');
  assert.ok(!capturedUrl.includes('super-secret-test-key'), 'URL must not contain the API key value');
  assert.ok(!capturedUrl.includes('?'), 'URL should not need query params');

  // Endpoint shape preserved (model in path, generateContent action).
  assert.equal(
    capturedUrl,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent'
  );
});

test('existing Gemini request body/response behavior remains unchanged', async () => {
  process.env.GEMINI_MODEL = 'gemini-test-model';
  let capturedUrl;
  let capturedOptions;
  globalThis.fetch = async (url, options) => {
    capturedUrl = url;
    capturedOptions = options;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          { content: { parts: [{ text: 'Line 1' }, { text: ' Line 2' }] }, finishReason: 'STOP' },
        ],
      }),
    };
  };

  const result = await askHarvestAssistant(uniqueUser('body'), { message: 'Need rice info' });

  // Response parsing preserved (joins parts, trims).
  assert.equal(result.reply, 'Line 1 Line 2');
  assert.deepEqual(result.context, { batchesConsidered: 0, model: 'gemini-test-model' });

  // URL uses configured model and has no key.
  assert.equal(
    capturedUrl,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent'
  );
  assert.ok(!capturedUrl.includes('key='));

  // Body shape preserved.
  const body = JSON.parse(capturedOptions.body);
  assert.ok(Array.isArray(body.systemInstruction.parts));
  assert.match(body.systemInstruction.parts[0].text, /Harvest Assistant for KrishiHaat/);
  assert.equal(body.contents[0].role, 'user');
  assert.match(body.contents[0].parts[0].text, /BUYER_QUESTION:\nNeed rice info/);
  assert.deepEqual(body.generationConfig, { temperature: 0.4, maxOutputTokens: 700 });
});

test('does not leak API key when request fails', async () => {
  globalThis.fetch = async () => {
    throw new Error('network down');
  };

  await assert.rejects(
    () => askHarvestAssistant(uniqueUser('fail'), { message: 'hello' }),
    (err) => {
      assert.equal(err.statusCode, 502);
      assert.equal(err.message, 'Failed to connect to the AI service.');
      assert.ok(!err.message.includes('super-secret-test-key'));
      return true;
    }
  );
});
