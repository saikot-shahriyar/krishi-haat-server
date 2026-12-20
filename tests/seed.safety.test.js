import test from "node:test";
import assert from "node:assert/strict";

import {
  SEED_CONFIRM_VALUE,
  SEED_EXISTING_USER_PROMOTION_CONFIRM,
  SEED_SMOKE_TEST_MODE_CONFIRM,
  TEST_DB_NAME,
  assertSeedSafety,
  buildSeedData,
  canPromoteExistingDemoUser,
  getBatchStockInconsistencies,
  getMongoTargetInfo,
  getSeedCredentials,
  resolveSeedMongoConfig,
  summarizeSeedData,
} from "../scripts/seedCore.js";

function makeEnv(overrides = {}) {
  return {
    NODE_ENV: "development",
    SEED_CONFIRM: SEED_CONFIRM_VALUE,
    SEED_ADMIN_EMAIL: "admin.demo@example.com",
    SEED_ADMIN_PASSWORD: "password123",
    SEED_OPERATOR1_EMAIL: "op1.demo@example.com",
    SEED_OPERATOR1_PASSWORD: "password123",
    SEED_OPERATOR2_EMAIL: "op2.demo@example.com",
    SEED_OPERATOR2_PASSWORD: "password123",
    SEED_BUYER_EMAIL: "buyer.demo@example.com",
    SEED_BUYER_PASSWORD: "password123",
    ...overrides,
  };
}

test("assertSeedSafety requires explicit confirmation in non-production too", () => {
  assert.throws(
    () => assertSeedSafety(makeEnv({ NODE_ENV: "development", SEED_CONFIRM: "" })),
    /Refusing to run seed without explicit confirmation/
  );
  assert.throws(
    () => assertSeedSafety(makeEnv({ NODE_ENV: "test", SEED_CONFIRM: undefined })),
    /Refusing to run seed without explicit confirmation/
  );
});

test("assertSeedSafety refuses production without explicit confirmation", () => {
  assert.throws(
    () => assertSeedSafety(makeEnv({ NODE_ENV: "production", SEED_CONFIRM: "" })),
    /Refusing to run seed without explicit confirmation/
  );
});

test("assertSeedSafety allows only the exact confirmation value", () => {
  assert.doesNotThrow(() =>
    assertSeedSafety(makeEnv({ NODE_ENV: "production", SEED_CONFIRM: SEED_CONFIRM_VALUE }))
  );
  assert.doesNotThrow(() =>
    assertSeedSafety(makeEnv({ NODE_ENV: "development", SEED_CONFIRM: SEED_CONFIRM_VALUE }))
  );
  assert.throws(
    () => assertSeedSafety(makeEnv({ NODE_ENV: "development", SEED_CONFIRM: "yes" })),
    /Refusing to run seed without explicit confirmation/
  );
});

test("getSeedCredentials requires env-provided credentials and normalizes emails", () => {
  const creds = getSeedCredentials(makeEnv({ SEED_ADMIN_EMAIL: "Admin.Demo@Example.com " }));
  assert.equal(creds.admin.email, "admin.demo@example.com");
  assert.equal(creds.admin.password, "password123");
  assert.equal(creds.operator1.farmName, "Rahim Agro Farm");
  assert.equal(creds.operator2.farmName, "Karim Fresh Fields");
});

test("getSeedCredentials throws when required credential is missing", () => {
  assert.throws(
    () => getSeedCredentials(makeEnv({ SEED_BUYER_PASSWORD: "" })),
    /Missing required seed environment variable: SEED_BUYER_PASSWORD/
  );
});

test("buildSeedData is deterministic and meets minimum coverage requirements", () => {
  const creds = getSeedCredentials(makeEnv());
  const a = buildSeedData(creds);
  const b = buildSeedData(creds);

  assert.deepEqual(
    a.crops.map((c) => String(c._id)),
    b.crops.map((c) => String(c._id))
  );
  assert.deepEqual(
    a.batches.map((x) => String(x._id)),
    b.batches.map((x) => String(x._id))
  );

  const summary = summarizeSeedData(a);
  assert.equal(summary.cropCount >= 8, true);
  assert.deepEqual(summary.cropCategories, [
    "Fish",
    "Fruit",
    "Honey & Dairy",
    "Rice & Grain",
    "Spice",
    "Vegetable",
  ]);
  assert.equal(summary.batchCount >= 10, true);
  assert.equal(summary.hasSoldOutOpenBatch, true);
  for (const status of ["cancelled", "delivered", "dispatched", "open"]) {
    assert.equal(summary.batchStatuses.includes(status), true);
  }
  assert.equal(summary.orderCount >= 4, true);
  assert.equal(summary.paymentCount >= 4, true);
  assert.equal(summary.hasDemoTranIds, true);
});

test("seed demo references are consistent and amounts/statuses are valid", () => {
  const data = buildSeedData(getSeedCredentials(makeEnv()));
  const batchIds = new Set(data.batches.map((b) => String(b._id)));
  const orderIds = new Set(data.orders.map((o) => String(o._id)));
  const cropNames = new Set(data.crops.map((c) => c.name));

  for (const batch of data.batches) {
    assert.equal(cropNames.has(batch.cropName), true);
    assert.equal(batch.availableKg <= batch.totalKg, true);
  }

  for (const order of data.orders) {
    assert.equal(batchIds.has(String(order.batchId)), true);
    assert.equal(order.totalAmount, order.quantityKg * order.pricePerKg + order.deliveryCharge);
    assert.match(order.tranId, /^DEMO-KH-SEED-/);
  }

  const validCombos = new Set([
    "pending:unpaid",
    "confirmed:paid",
    "dispatched:paid",
    "delivered:paid",
    "failed:unpaid",
    "cancelled:unpaid",
    "cancelled:refund_pending",
  ]);
  for (const order of data.orders) {
    assert.equal(validCombos.has(`${order.status}:${order.paymentStatus}`), true);
  }

  for (const payment of data.payments) {
    assert.equal(orderIds.has(String(payment.orderId)), true);
    assert.equal(batchIds.has(String(payment.batchId)), true);
    assert.match(payment.tranId, /^DEMO-KH-SEED-/);
    assert.match(String(payment.valId), /^DEMO-VAL-/);
    assert.equal(payment.currency, "BDT");
  }

  // Every confirmed/paid order has a VALID payment record.
  const validByOrder = new Set(
    data.payments.filter((p) => p.status === "VALID").map((p) => String(p.orderId))
  );
  for (const order of data.orders.filter((o) => o.status === "confirmed" && o.paymentStatus === "paid")) {
    assert.equal(validByOrder.has(String(order._id)), true);
  }
});

test("batch stock matches deducted quantities from confirmed/dispatched/delivered paid orders", () => {
  const data = buildSeedData(getSeedCredentials(makeEnv()));
  const inconsistencies = getBatchStockInconsistencies(data);
  assert.deepEqual(inconsistencies, []);
});

test("getMongoTargetInfo redacts credentials and extracts host/db", () => {
  const srv = getMongoTargetInfo("mongodb+srv://user:secret@cluster0.example.mongodb.net/mydb?retryWrites=true");
  assert.equal(srv.host, "cluster0.example.mongodb.net");
  assert.equal(srv.dbName, "mydb");
  assert.equal(JSON.stringify(srv).includes("secret"), false);
  assert.equal(JSON.stringify(srv).includes("user:"), false);

  const plain = getMongoTargetInfo("mongodb://admin:pass@localhost:27017/krishi-haat-db");
  assert.equal(plain.host, "localhost:27017");
  assert.equal(plain.dbName, "krishi-haat-db");

  const unknown = getMongoTargetInfo("");
  assert.deepEqual(unknown, { dbName: "(unknown)", host: "(unknown)" });
});

test("existing demo-user promotion requires explicit permission", () => {
  assert.equal(canPromoteExistingDemoUser(makeEnv({ SEED_ALLOW_EXISTING_USER_PROMOTION: "" })), false);
  assert.equal(canPromoteExistingDemoUser(makeEnv({ SEED_ALLOW_EXISTING_USER_PROMOTION: "yes" })), false);
  assert.equal(
    canPromoteExistingDemoUser(
      makeEnv({ SEED_ALLOW_EXISTING_USER_PROMOTION: SEED_EXISTING_USER_PROMOTION_CONFIRM })
    ),
    true
  );
});

test("resolveSeedMongoConfig uses TEST_MONGODB_URI only in explicit smoke-test mode", () => {
  const cfg = resolveSeedMongoConfig({
    SEED_SMOKE_TEST_MODE: SEED_SMOKE_TEST_MODE_CONFIRM,
    TEST_MONGODB_URI: "mongodb://127.0.0.1:27017/krishi-haat-test",
    MONGODB_URI: "mongodb+srv://user:secret@live.example.net/krishi-haat-db",
  });
  assert.equal(cfg.mode, "smoke-test");
  assert.equal(cfg.dbName, TEST_DB_NAME);
  assert.equal(cfg.host, "127.0.0.1:27017");
  assert.equal(cfg.mongoUri.includes("127.0.0.1"), true);
  assert.equal(cfg.mongoUri.includes("live.example.net"), false);
});

test("resolveSeedMongoConfig rejects smoke-test mode when TEST_MONGODB_URI is missing", () => {
  assert.throws(
    () =>
      resolveSeedMongoConfig({
        SEED_SMOKE_TEST_MODE: SEED_SMOKE_TEST_MODE_CONFIRM,
        MONGODB_URI: "mongodb://127.0.0.1:27017/krishi-haat-db",
      }),
    /TEST_MONGODB_URI is missing/
  );
});

test("resolveSeedMongoConfig rejects smoke-test mode when db name is not krishi-haat-test", () => {
  assert.throws(
    () =>
      resolveSeedMongoConfig({
        SEED_SMOKE_TEST_MODE: SEED_SMOKE_TEST_MODE_CONFIRM,
        TEST_MONGODB_URI: "mongodb://127.0.0.1:27017/krishi-haat-db",
      }),
    /database name must be exactly "krishi-haat-test"/
  );
});

test("resolveSeedMongoConfig keeps normal seed path on MONGODB_URI (no TEST_DB fallback)", () => {
  const cfg = resolveSeedMongoConfig({
    MONGODB_URI: "mongodb://127.0.0.1:27017/some-db",
  });
  assert.equal(cfg.mode, "manual");
  assert.equal(cfg.mongoUri, "mongodb://127.0.0.1:27017/some-db");
  assert.equal(cfg.dbName, "krishi-haat-db");
});
