import test from "node:test";
import assert from "node:assert/strict";

import { ensureDemoUser, upsertById } from "../scripts/seed.js";

function createUserModel({ existing = null, updateResult = { modifiedCount: 1 } } = {}) {
  const calls = { findOne: [], select: [], updateOne: [] };
  const model = {
    findOne(filter) {
      calls.findOne.push(filter);
      return {
        select(projection) {
          calls.select.push(projection);
          return Promise.resolve(existing);
        },
      };
    },
    async updateOne(filter, update, options) {
      calls.updateOne.push({ filter, update, options });
      return updateResult;
    },
  };
  return { model, calls };
}

function makeSpec(overrides = {}) {
  return {
    email: "operator.demo@example.com",
    password: "password123",
    name: "Demo Operator",
    role: "operator",
    isVerified: true,
    phone: "01700000001",
    district: "Rajshahi",
    address: "Demo Farm Road, Rajshahi",
    farmName: "Demo Agro Farm",
    ...overrides,
  };
}

test("existing demo user is read-only even when farmName is missing", async () => {
  const existing = {
    _id: "existing-user-1",
    email: "operator.demo@example.com",
    role: "operator",
    isVerified: true,
    name: "Existing Operator",
  };
  const before = structuredClone(existing);
  const { model, calls } = createUserModel({ existing });
  const warnings = [];
  const authCalls = [];

  const result = await ensureDemoUser(
    {
      api: {
        signUpEmail: async (payload) => {
          authCalls.push(payload);
          throw new Error("signup must not be called for an existing user");
        },
      },
    },
    makeSpec(),
    {},
    { UserModel: model, warn: (message) => warnings.push(message) }
  );

  assert.deepEqual(existing, before);
  assert.equal("farmName" in existing, false);
  assert.equal(calls.updateOne.length, 0);
  assert.equal(authCalls.length, 0);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /farmName\(existing=missing\)/);
  assert.match(warnings[0], /leaving existing user unchanged/);
  assert.equal(result.action, "existing_mismatch");
  assert.equal(result.role, "operator");
});

test("role and isVerified mismatches warn without modifying existing users or aborting", async () => {
  const existingUsers = [
    {
      _id: "existing-user-2",
      email: "admin.demo@example.com",
      role: "user",
      isVerified: true,
      name: "Existing User",
      farmName: "Existing Farm",
    },
    {
      _id: "existing-user-3",
      email: "operator.demo@example.com",
      role: "user",
      isVerified: false,
      name: "Existing User",
      farmName: "Existing Farm",
    },
  ];
  const specs = [
    makeSpec({
      email: "admin.demo@example.com",
      role: "admin",
      isVerified: false,
      farmName: undefined,
      name: "Demo Admin",
    }),
    makeSpec({
      email: "operator.demo@example.com",
      role: "operator",
      isVerified: true,
      name: "Demo Operator",
    }),
  ];
  const env = { SEED_ALLOW_EXISTING_USER_PROMOTION: "YES_I_UNDERSTAND" };

  for (let i = 0; i < existingUsers.length; i += 1) {
    const existing = existingUsers[i];
    const before = structuredClone(existing);
    const { model, calls } = createUserModel({ existing });
    const warnings = [];

    const result = await ensureDemoUser(
      {
        api: {
          signUpEmail: async () => {
            throw new Error("signup must not be called for an existing user");
          },
        },
      },
      specs[i],
      env,
      { UserModel: model, warn: (message) => warnings.push(message) }
    );

    assert.deepEqual(existing, before);
    assert.equal(calls.updateOne.length, 0);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /role\(existing=/);
    assert.match(warnings[0], /isVerified\(existing=/);
    assert.match(warnings[0], /leaving existing user unchanged/);
    assert.equal(result.action, "existing_mismatch");
    assert.equal(result.role, existing.role);
  }
});

test("existing demo user with matching config is left unchanged without warnings", async () => {
  const existing = {
    _id: "existing-user-4",
    email: "buyer.demo@example.com",
    role: "user",
    isVerified: false,
    name: "Existing Buyer",
  };
  const before = structuredClone(existing);
  const { model, calls } = createUserModel({ existing });
  const warnings = [];

  const result = await ensureDemoUser(
    {
      api: {
        signUpEmail: async () => {
          throw new Error("signup must not be called for an existing user");
        },
      },
    },
    makeSpec({
      email: "buyer.demo@example.com",
      role: "user",
      isVerified: false,
      farmName: undefined,
    }),
    {},
    { UserModel: model, warn: (message) => warnings.push(message) }
  );

  assert.deepEqual(existing, before);
  assert.equal(calls.updateOne.length, 0);
  assert.equal(warnings.length, 0);
  assert.equal(result.action, "existing");
  assert.equal(result.role, "user");
});

test("missing demo user is still created through BetterAuth signup and initialized", async () => {
  const { model, calls } = createUserModel({ existing: null });
  const warnings = [];
  const signupCalls = [];

  const result = await ensureDemoUser(
    {
      api: {
        signUpEmail: async (payload) => {
          signupCalls.push(payload);
          return { user: { id: "new-user-1" } };
        },
      },
    },
    makeSpec({
      email: "Admin.Demo@Example.com ",
      role: "admin",
      isVerified: false,
      name: "Demo Admin",
      farmName: undefined,
    }),
    {},
    { UserModel: model, warn: (message) => warnings.push(message) }
  );

  assert.deepEqual(calls.findOne, [{ email: "admin.demo@example.com" }]);
  assert.equal(signupCalls.length, 1);
  assert.equal(signupCalls[0].body.email, "admin.demo@example.com");
  assert.equal(signupCalls[0].body.role, "user");
  assert.equal(signupCalls[0].body.password, "password123");
  assert.equal(calls.updateOne.length, 1);
  assert.deepEqual(calls.updateOne[0].filter, { _id: "new-user-1" });
  assert.deepEqual(Object.keys(calls.updateOne[0].update), ["$set"]);
  assert.equal(calls.updateOne[0].update.$set.role, "admin");
  assert.equal(calls.updateOne[0].update.$set.isVerified, false);
  assert.equal(calls.updateOne[0].update.$set.name, "Demo Admin");
  assert.equal("farmName" in calls.updateOne[0].update.$set, false);
  assert.equal(warnings.length, 0);
  assert.deepEqual(result, {
    action: "created",
    email: "admin.demo@example.com",
    role: "admin",
  });
});

test("new operator demo user keeps farmName initialization", async () => {
  const { model, calls } = createUserModel({ existing: null });

  const result = await ensureDemoUser(
    {
      api: {
        signUpEmail: async () => ({ user: { _id: "new-user-2" } }),
      },
    },
    makeSpec(),
    {},
    { UserModel: model, warn: () => {} }
  );

  assert.equal(result.action, "created");
  assert.equal(calls.updateOne.length, 1);
  const set = calls.updateOne[0].update.$set;
  assert.equal(set.role, "operator");
  assert.equal(set.isVerified, true);
  assert.equal(set.farmName, "Demo Agro Farm");
  assert.equal(set.phone, "01700000001");
  assert.equal(set.district, "Rajshahi");
  assert.equal(set.address, "Demo Farm Road, Rajshahi");
});

function createInMemorySeedModel(initialDocs = []) {
  const docs = new Map(
    initialDocs.map((doc) => [String(doc._id), structuredClone(doc)])
  );
  const calls = [];

  return {
    docs,
    calls,
    async updateOne(filter, update, options) {
      calls.push({ filter, update, options });
      const key = String(filter._id);

      if (docs.has(key)) {
        // $setOnInsert must not touch existing documents.
        return { upsertedCount: 0, matchedCount: 1, modifiedCount: 0 };
      }

      docs.set(key, structuredClone(update.$setOnInsert));
      return { upsertedCount: 1, matchedCount: 0, modifiedCount: 1 };
    },
  };
}

test("existing non-user seed documents are not overwritten and missing ones are inserted", async () => {
  for (const modelName of ["Crop", "Batch", "Order", "Payment"]) {
    const original = {
      _id: `${modelName.toLowerCase()}-1`,
      marker: "user-owned-data",
      status: "cancelled",
    };
    const model = createInMemorySeedModel([original]);
    const seedDoc = {
      _id: original._id,
      marker: "seed-data",
      status: "open",
      title: "Seed overwrite attempt",
    };

    const existingResult = await upsertById(model, seedDoc);

    assert.equal(existingResult, "existing");
    assert.deepEqual(model.docs.get(String(original._id)), original);
    assert.deepEqual(Object.keys(model.calls[0].update), ["$setOnInsert"]);
    assert.equal(model.calls[0].options.upsert, true);

    const newDoc = {
      _id: `${modelName.toLowerCase()}-2`,
      marker: "seed-data",
      status: "open",
    };
    const insertedResult = await upsertById(model, newDoc);

    assert.equal(insertedResult, "inserted");
    assert.deepEqual(model.docs.get(String(newDoc._id)), newDoc);
    assert.deepEqual(Object.keys(model.calls[1].update), ["$setOnInsert"]);
    assert.equal(model.calls[1].options.upsert, true);
  }
});
