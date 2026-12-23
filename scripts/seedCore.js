import mongoose from "mongoose";

export const SEED_CONFIRM_VALUE = "YES_I_UNDERSTAND";
export const SEED_EXISTING_USER_PROMOTION_CONFIRM = "YES_I_UNDERSTAND";

export function assertSeedSafety(env = process.env) {
  // Require explicit confirmation for EVERY seed execution (all environments/DB targets).
  if (env.SEED_CONFIRM !== SEED_CONFIRM_VALUE) {
    throw new Error(
      `Refusing to run seed without explicit confirmation. Set SEED_CONFIRM=${SEED_CONFIRM_VALUE} to proceed intentionally.`
    );
  }
}

export function canPromoteExistingDemoUser(env = process.env) {
  return env.SEED_ALLOW_EXISTING_USER_PROMOTION === SEED_EXISTING_USER_PROMOTION_CONFIRM;
}

export function getMongoTargetInfo(mongoUri) {
  if (typeof mongoUri !== "string" || !mongoUri.trim()) {
    return { dbName: "(unknown)", host: "(unknown)" };
  }

  const raw = mongoUri.trim();
  try {
    // Works for mongodb:// and mongodb+srv:// in modern Node URL parsing.
    const url = new URL(raw);
    const dbName = decodeURIComponent((url.pathname || "").replace(/^\//, "")) || "(default)";
    const host = url.host || "(unknown)";
    return { dbName, host };
  } catch {
    // Best-effort redaction only; never return credentials.
    const withoutCreds = raw.replace(/^[a-z0-9+]+:\/\/[^@/]+@/i, (m) => {
      const scheme = m.slice(0, m.indexOf("://") + 3);
      return `${scheme}<credentials>@`;
    });
    const match = withoutCreds.match(/^[a-z0-9+]+:\/\/(?:<credentials>@)?([^/?]+)(?:\/([^?]*))?/i);
    return {
      host: match?.[1] || "(unknown)",
      dbName: match?.[2] ? decodeURIComponent(match[2]) : "(default)",
    };
  }
}

export const SEED_SMOKE_TEST_MODE_CONFIRM = "YES_I_UNDERSTAND";
export const TEST_DB_NAME = "krishi-haat-test";

export function resolveSeedMongoConfig(env = process.env) {
  const smokeMode = env.SEED_SMOKE_TEST_MODE === SEED_SMOKE_TEST_MODE_CONFIRM;

  if (smokeMode) {
    const rawUri = env.TEST_MONGODB_URI;
    if (typeof rawUri !== "string" || !rawUri.trim()) {
      throw new Error(
        "SEED_SMOKE_TEST_MODE is enabled but TEST_MONGODB_URI is missing. Set TEST_MONGODB_URI to an isolated disposable local/test MongoDB URI."
      );
    }

    const mongoUri = rawUri.trim();
    const target = getMongoTargetInfo(mongoUri);
    if (target.dbName !== TEST_DB_NAME) {
      throw new Error(
        `TEST_MONGODB_URI database name must be exactly "${TEST_DB_NAME}" (found "${target.dbName}"). Refusing to connect.`
      );
    }

    return {
      mode: "smoke-test",
      mongoUri,
      dbName: TEST_DB_NAME,
      host: target.host,
      uriDbName: target.dbName,
    };
  }

  // Normal manual seed path (existing behavior): use MONGODB_URI + fixed app DB name.
  const rawUri = env.MONGODB_URI;
  if (typeof rawUri !== "string" || !rawUri.trim()) {
    throw new Error("MONGODB_URI is not set.");
  }

  const mongoUri = rawUri.trim();
  const target = getMongoTargetInfo(mongoUri);
  return {
    mode: "manual",
    mongoUri,
    dbName: "krishi-haat-db",
    host: target.host,
    uriDbName: target.dbName,
  };
}

export function getRequiredEnv(name, env = process.env) {
  const value = env[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Missing required seed environment variable: ${name}`);
  }
  return value.trim();
}

export function getSeedCredentials(env = process.env) {
  return {
    admin: {
      email: getRequiredEnv("SEED_ADMIN_EMAIL", env).toLowerCase(),
      password: getRequiredEnv("SEED_ADMIN_PASSWORD", env),
      name: (env.SEED_ADMIN_NAME || "KrishiHaat Demo Admin").trim(),
    },
    operator1: {
      email: getRequiredEnv("SEED_OPERATOR1_EMAIL", env).toLowerCase(),
      password: getRequiredEnv("SEED_OPERATOR1_PASSWORD", env),
      name: (env.SEED_OPERATOR1_NAME || "Rahim Uddin").trim(),
      phone: (env.SEED_OPERATOR1_PHONE || "01700000001").trim(),
      district: (env.SEED_OPERATOR1_DISTRICT || "Rajshahi").trim(),
      address: (env.SEED_OPERATOR1_ADDRESS || "Demo Farm Road, Rajshahi").trim(),
      farmName: (env.SEED_OPERATOR1_FARM_NAME || "Rahim Agro Farm").trim(),
    },
    operator2: {
      email: getRequiredEnv("SEED_OPERATOR2_EMAIL", env).toLowerCase(),
      password: getRequiredEnv("SEED_OPERATOR2_PASSWORD", env),
      name: (env.SEED_OPERATOR2_NAME || "Karim Hossain").trim(),
      phone: (env.SEED_OPERATOR2_PHONE || "01700000002").trim(),
      district: (env.SEED_OPERATOR2_DISTRICT || "Bogura").trim(),
      address: (env.SEED_OPERATOR2_ADDRESS || "Demo Market Road, Bogura").trim(),
      farmName: (env.SEED_OPERATOR2_FARM_NAME || "Karim Fresh Fields").trim(),
    },
    buyer: {
      email: getRequiredEnv("SEED_BUYER_EMAIL", env).toLowerCase(),
      password: getRequiredEnv("SEED_BUYER_PASSWORD", env),
      name: (env.SEED_BUYER_NAME || "Amina Begum").trim(),
      phone: (env.SEED_BUYER_PHONE || "01800000001").trim(),
      district: (env.SEED_BUYER_DISTRICT || "Dhaka").trim(),
      address: (env.SEED_BUYER_ADDRESS || "Demo House, Mirpur, Dhaka").trim(),
    },
  };
}

function oid(id) {
  return new mongoose.Types.ObjectId(id);
}

export function getBatchStockInconsistencies({ batches, orders }) {
  const paidDeductStatuses = new Set(["confirmed", "dispatched", "delivered"]);
  const deductedByBatch = new Map();

  for (const order of orders) {
    if (!paidDeductStatuses.has(order.status) || order.paymentStatus !== "paid") continue;
    const key = String(order.batchId);
    deductedByBatch.set(key, (deductedByBatch.get(key) || 0) + Number(order.quantityKg || 0));
  }

  return batches
    .map((batch) => {
      const deductedKg = deductedByBatch.get(String(batch._id)) || 0;
      const expectedAvailableKg = Number(batch.totalKg) - deductedKg;
      return {
        batchId: String(batch._id),
        title: batch.title,
        totalKg: Number(batch.totalKg),
        availableKg: Number(batch.availableKg),
        deductedKg,
        expectedAvailableKg,
      };
    })
    .filter((row) => row.availableKg !== row.expectedAvailableKg);
}

export function buildSeedData(creds) {
  const now = new Date("2026-12-19T00:00:00.000Z");
  const harvestSoon = new Date("2026-12-28T00:00:00.000Z");
  const harvestMid = new Date("2027-01-10T00:00:00.000Z");
  const harvestLater = new Date("2027-02-05T00:00:00.000Z");
  const harvestPast = new Date("2026-11-20T00:00:00.000Z");

  const crops = [
    { _id: oid("64b100000000000000000001"), name: "Mango (Himsagar)", category: "Fruit", image: "https://images.unsplash.com/photo-1553279768-865429fa0078?w=800&q=80&auto=format&fit=crop", season: "Summer", description: "Sweet Himsagar mangoes from northern orchards.", isActive: true, createdAt: now },
    { _id: oid("64b100000000000000000002"), name: "Tomato", category: "Vegetable", image: "https://images.unsplash.com/photo-1546094096-0df4bcaaa337?w=800&q=80&auto=format&fit=crop", season: "Winter", description: "Fresh field tomatoes for everyday cooking.", isActive: true, createdAt: now },
    { _id: oid("64b100000000000000000003"), name: "BRRI Dhan 28 Rice", category: "Rice & Grain", image: "https://images.unsplash.com/photo-1586201375761-83865001e31c?w=800&q=80&auto=format&fit=crop", season: "Boro", description: "Clean parboiled rice grain from seasonal harvest.", isActive: true, createdAt: now },
    { _id: oid("64b100000000000000000004"), name: "Rui Fish", category: "Fish", image: "https://images.unsplash.com/photo-1510130387422-82bed34b37e9?w=800&q=80&auto=format&fit=crop", season: "Year-round", description: "Pond-raised Rui fish, harvested fresh.", isActive: true, createdAt: now },
    { _id: oid("64b100000000000000000005"), name: "Natural Honey", category: "Honey & Dairy", image: "https://images.unsplash.com/photo-1587049352846-4a222e784d38?w=800&q=80&auto=format&fit=crop", season: "Spring", description: "Raw natural honey collected from mustard fields.", isActive: true, createdAt: now },
    { _id: oid("64b100000000000000000006"), name: "Turmeric Powder Root", category: "Spice", image: "https://images.unsplash.com/photo-1615485500704-8e990f9900f7?w=800&q=80&auto=format&fit=crop", season: "Winter", description: "Aromatic turmeric roots suitable for drying and powder.", isActive: true, createdAt: now },
    { _id: oid("64b100000000000000000007"), name: "Banana (Sagor)", category: "Fruit", image: "https://images.unsplash.com/photo-1571771894821-ce9b6c11b08e?w=800&q=80&auto=format&fit=crop", season: "Year-round", description: "Sagor bananas grown with controlled farm practices.", isActive: true, createdAt: now },
    { _id: oid("64b100000000000000000008"), name: "Red Lentil", category: "Rice & Grain", image: "https://images.unsplash.com/photo-1596040033229-a9821ebd058d?w=800&q=80&auto=format&fit=crop", season: "Winter", description: "High-quality red lentils from local growers.", isActive: true, createdAt: now },
  ];

  const op1 = { name: creds.operator1.name, email: creds.operator1.email, farmName: creds.operator1.farmName, district: creds.operator1.district };
  const op2 = { name: creds.operator2.name, email: creds.operator2.email, farmName: creds.operator2.farmName, district: creds.operator2.district };

  const batches = [
    { _id: oid("64b200000000000000000001"), cropId: crops[0]._id, cropName: crops[0].name, category: crops[0].category, title: "Himsagar Mango Pre-Order Lot A", description: "Premium orchard mangoes, pre-order for upcoming harvest.", image: crops[0].image, district: "Rajshahi", harvestDate: harvestSoon, totalKg: 500, availableKg: 500, pricePerKg: 120, minOrderKg: 5, deliveryCharge: 60, status: "open", operatorName: op1.name, operatorEmail: op1.email, farmName: op1.farmName, createdAt: now },
    { _id: oid("64b200000000000000000002"), cropId: crops[1]._id, cropName: crops[1].name, category: crops[1].category, title: "Winter Tomato Fresh Batch", description: "Vine-ripened tomatoes harvested at peak freshness.", image: crops[1].image, district: "Bogura", harvestDate: harvestSoon, totalKg: 300, availableKg: 180, pricePerKg: 45, minOrderKg: 10, deliveryCharge: 50, status: "open", operatorName: op2.name, operatorEmail: op2.email, farmName: op2.farmName, createdAt: now },
    { _id: oid("64b200000000000000000003"), cropId: crops[2]._id, cropName: crops[2].name, category: crops[2].category, title: "BRRI Dhan 28 Bulk Lot", description: "Bulk rice grain lot for household pre-order.", image: crops[2].image, district: "Naogaon", harvestDate: harvestMid, totalKg: 1000, availableKg: 1000, pricePerKg: 65, minOrderKg: 20, deliveryCharge: 100, status: "open", operatorName: op1.name, operatorEmail: op1.email, farmName: op1.farmName, createdAt: now },
    // Sold-out open batch: stock fully deducted by confirmed+paid demo order DEMO-KH-SEED-0007.
    { _id: oid("64b200000000000000000004"), cropId: crops[3]._id, cropName: crops[3].name, category: crops[3].category, title: "Rui Fish Pond Harvest", description: "Fresh pond Rui fish, cleaned weight estimate by kg.", image: crops[3].image, district: "Mymensingh", harvestDate: harvestSoon, totalKg: 200, availableKg: 0, pricePerKg: 350, minOrderKg: 2, deliveryCharge: 80, status: "open", operatorName: op2.name, operatorEmail: op2.email, farmName: op2.farmName, createdAt: now },
    { _id: oid("64b200000000000000000005"), cropId: crops[4]._id, cropName: crops[4].name, category: crops[4].category, title: "Mustard Field Natural Honey", description: "Raw honey jar pre-order by kg equivalent.", image: crops[4].image, district: "Sirajganj", harvestDate: harvestMid, totalKg: 80, availableKg: 30, pricePerKg: 900, minOrderKg: 1, deliveryCharge: 70, status: "dispatched", operatorName: op1.name, operatorEmail: op1.email, farmName: op1.farmName, createdAt: now },
    { _id: oid("64b200000000000000000006"), cropId: crops[5]._id, cropName: crops[5].name, category: crops[5].category, title: "Turmeric Root Harvest Lot", description: "Fresh turmeric roots for household and spice use.", image: crops[5].image, district: "Bogura", harvestDate: harvestPast, totalKg: 150, availableKg: 50, pricePerKg: 110, minOrderKg: 5, deliveryCharge: 50, status: "delivered", operatorName: op2.name, operatorEmail: op2.email, farmName: op2.farmName, createdAt: now },
    { _id: oid("64b200000000000000000007"), cropId: crops[6]._id, cropName: crops[6].name, category: crops[6].category, title: "Sagor Banana Garden Lot", description: "Sweet Sagor bananas, direct from garden harvest.", image: crops[6].image, district: "Narsingdi", harvestDate: harvestLater, totalKg: 400, availableKg: 400, pricePerKg: 70, minOrderKg: 10, deliveryCharge: 60, status: "cancelled", operatorName: op1.name, operatorEmail: op1.email, farmName: op1.farmName, createdAt: now },
    { _id: oid("64b200000000000000000008"), cropId: crops[7]._id, cropName: crops[7].name, category: crops[7].category, title: "Red Lentil Winter Lot", description: "Clean red lentils packed after harvest.", image: crops[7].image, district: "Pabna", harvestDate: harvestMid, totalKg: 250, availableKg: 250, pricePerKg: 140, minOrderKg: 5, deliveryCharge: 60, status: "open", operatorName: op2.name, operatorEmail: op2.email, farmName: op2.farmName, createdAt: now },
    { _id: oid("64b200000000000000000009"), cropId: crops[0]._id, cropName: crops[0].name, category: crops[0].category, title: "Himsagar Mango Late Season Lot", description: "Late season mango pre-order with limited stock.", image: crops[0].image, district: "Chapainawabganj", harvestDate: harvestLater, totalKg: 200, availableKg: 200, pricePerKg: 130, minOrderKg: 5, deliveryCharge: 70, status: "open", operatorName: op1.name, operatorEmail: op1.email, farmName: op1.farmName, createdAt: now },
    { _id: oid("64b200000000000000000010"), cropId: crops[1]._id, cropName: crops[1].name, category: crops[1].category, title: "Tomato Bulk Supply Lot", description: "Bulk tomato lot for family and small shops.", image: crops[1].image, district: "Jessore", harvestDate: harvestMid, totalKg: 600, availableKg: 600, pricePerKg: 40, minOrderKg: 20, deliveryCharge: 80, status: "open", operatorName: op2.name, operatorEmail: op2.email, farmName: op2.farmName, createdAt: now },
  ];

  const buyer = { name: creds.buyer.name, email: creds.buyer.email, phone: creds.buyer.phone, address: creds.buyer.address, district: creds.buyer.district };

  // Representative orders with consistent references/amounts and valid status combinations.
  // tranId values are DEMO-only and must not be treated as real SSLCommerz transactions.
  const orders = [
    // Confirmed + paid (VALID payment). Stock deducted from batch 002 (300-120=180).
    { _id: oid("64b300000000000000000001"), batchId: batches[1]._id, batchTitle: batches[1].title, cropName: batches[1].cropName, image: batches[1].image, harvestDate: batches[1].harvestDate, operatorEmail: batches[1].operatorEmail, farmName: batches[1].farmName, buyerName: buyer.name, buyerEmail: buyer.email, buyerPhone: buyer.phone, deliveryAddress: buyer.address, deliveryDistrict: buyer.district, quantityKg: 120, pricePerKg: 45, deliveryCharge: 50, totalAmount: 5450, status: "confirmed", paymentStatus: "paid", tranId: "DEMO-KH-SEED-0001", createdAt: now },
    // Dispatched + paid (VALID payment). Stock deducted from batch 005 (80-50=30).
    { _id: oid("64b300000000000000000002"), batchId: batches[4]._id, batchTitle: batches[4].title, cropName: batches[4].cropName, image: batches[4].image, harvestDate: batches[4].harvestDate, operatorEmail: batches[4].operatorEmail, farmName: batches[4].farmName, buyerName: buyer.name, buyerEmail: buyer.email, buyerPhone: buyer.phone, deliveryAddress: buyer.address, deliveryDistrict: buyer.district, quantityKg: 50, pricePerKg: 900, deliveryCharge: 70, totalAmount: 45070, status: "dispatched", paymentStatus: "paid", tranId: "DEMO-KH-SEED-0002", createdAt: now },
    // Delivered + paid (VALID payment). Stock deducted from batch 006 (150-100=50).
    { _id: oid("64b300000000000000000003"), batchId: batches[5]._id, batchTitle: batches[5].title, cropName: batches[5].cropName, image: batches[5].image, harvestDate: batches[5].harvestDate, operatorEmail: batches[5].operatorEmail, farmName: batches[5].farmName, buyerName: buyer.name, buyerEmail: buyer.email, buyerPhone: buyer.phone, deliveryAddress: buyer.address, deliveryDistrict: buyer.district, quantityKg: 100, pricePerKg: 110, deliveryCharge: 50, totalAmount: 11050, status: "delivered", paymentStatus: "paid", tranId: "DEMO-KH-SEED-0003", createdAt: now },
    // Failed + unpaid (FAILED payment record).
    { _id: oid("64b300000000000000000004"), batchId: batches[0]._id, batchTitle: batches[0].title, cropName: batches[0].cropName, image: batches[0].image, harvestDate: batches[0].harvestDate, operatorEmail: batches[0].operatorEmail, farmName: batches[0].farmName, buyerName: buyer.name, buyerEmail: buyer.email, buyerPhone: buyer.phone, deliveryAddress: buyer.address, deliveryDistrict: buyer.district, quantityKg: 10, pricePerKg: 120, deliveryCharge: 60, totalAmount: 1260, status: "failed", paymentStatus: "unpaid", tranId: "DEMO-KH-SEED-0004", createdAt: now },
    // Cancelled + unpaid (CANCELLED payment record).
    { _id: oid("64b300000000000000000005"), batchId: batches[2]._id, batchTitle: batches[2].title, cropName: batches[2].cropName, image: batches[2].image, harvestDate: batches[2].harvestDate, operatorEmail: batches[2].operatorEmail, farmName: batches[2].farmName, buyerName: buyer.name, buyerEmail: buyer.email, buyerPhone: buyer.phone, deliveryAddress: buyer.address, deliveryDistrict: buyer.district, quantityKg: 20, pricePerKg: 65, deliveryCharge: 100, totalAmount: 1400, status: "cancelled", paymentStatus: "unpaid", tranId: "DEMO-KH-SEED-0005", createdAt: now },
    // Cancelled + refund_pending with preserved VALID payment (representative refund case).
    { _id: oid("64b300000000000000000006"), batchId: batches[6]._id, batchTitle: batches[6].title, cropName: batches[6].cropName, image: batches[6].image, harvestDate: batches[6].harvestDate, operatorEmail: batches[6].operatorEmail, farmName: batches[6].farmName, buyerName: buyer.name, buyerEmail: buyer.email, buyerPhone: buyer.phone, deliveryAddress: buyer.address, deliveryDistrict: buyer.district, quantityKg: 10, pricePerKg: 70, deliveryCharge: 60, totalAmount: 760, status: "cancelled", paymentStatus: "refund_pending", tranId: "DEMO-KH-SEED-0006", createdAt: now },
    // Confirmed + paid (VALID payment). Fully deducts batch 004 (200-200=0) to keep a consistent sold-out open batch.
    { _id: oid("64b300000000000000000007"), batchId: batches[3]._id, batchTitle: batches[3].title, cropName: batches[3].cropName, image: batches[3].image, harvestDate: batches[3].harvestDate, operatorEmail: batches[3].operatorEmail, farmName: batches[3].farmName, buyerName: buyer.name, buyerEmail: buyer.email, buyerPhone: buyer.phone, deliveryAddress: buyer.address, deliveryDistrict: buyer.district, quantityKg: 200, pricePerKg: 350, deliveryCharge: 80, totalAmount: 70080, status: "confirmed", paymentStatus: "paid", tranId: "DEMO-KH-SEED-0007", createdAt: now },
  ];

  const payments = [
    { _id: oid("64b400000000000000000001"), orderId: orders[0]._id, batchId: orders[0].batchId, tranId: orders[0].tranId, valId: "DEMO-VAL-0001", amount: orders[0].totalAmount, currency: "BDT", status: "VALID", cardType: "DEMO-SEED", buyerEmail: orders[0].buyerEmail, operatorEmail: orders[0].operatorEmail, cropName: orders[0].cropName, createdAt: now },
    { _id: oid("64b400000000000000000002"), orderId: orders[1]._id, batchId: orders[1].batchId, tranId: orders[1].tranId, valId: "DEMO-VAL-0002", amount: orders[1].totalAmount, currency: "BDT", status: "VALID", cardType: "DEMO-SEED", buyerEmail: orders[1].buyerEmail, operatorEmail: orders[1].operatorEmail, cropName: orders[1].cropName, createdAt: now },
    { _id: oid("64b400000000000000000003"), orderId: orders[2]._id, batchId: orders[2].batchId, tranId: orders[2].tranId, valId: "DEMO-VAL-0003", amount: orders[2].totalAmount, currency: "BDT", status: "VALID", cardType: "DEMO-SEED", buyerEmail: orders[2].buyerEmail, operatorEmail: orders[2].operatorEmail, cropName: orders[2].cropName, createdAt: now },
    { _id: oid("64b400000000000000000004"), orderId: orders[3]._id, batchId: orders[3].batchId, tranId: orders[3].tranId, valId: "DEMO-VAL-0004", amount: orders[3].totalAmount, currency: "BDT", status: "FAILED", cardType: "DEMO-SEED", buyerEmail: orders[3].buyerEmail, operatorEmail: orders[3].operatorEmail, cropName: orders[3].cropName, createdAt: now },
    { _id: oid("64b400000000000000000005"), orderId: orders[4]._id, batchId: orders[4].batchId, tranId: orders[4].tranId, valId: "DEMO-VAL-0005", amount: orders[4].totalAmount, currency: "BDT", status: "CANCELLED", cardType: "DEMO-SEED", buyerEmail: orders[4].buyerEmail, operatorEmail: orders[4].operatorEmail, cropName: orders[4].cropName, createdAt: now },
    { _id: oid("64b400000000000000000006"), orderId: orders[5]._id, batchId: orders[5].batchId, tranId: orders[5].tranId, valId: "DEMO-VAL-0006", amount: orders[5].totalAmount, currency: "BDT", status: "VALID", cardType: "DEMO-SEED", buyerEmail: orders[5].buyerEmail, operatorEmail: orders[5].operatorEmail, cropName: orders[5].cropName, createdAt: now },
    { _id: oid("64b400000000000000000007"), orderId: orders[6]._id, batchId: orders[6].batchId, tranId: orders[6].tranId, valId: "DEMO-VAL-0007", amount: orders[6].totalAmount, currency: "BDT", status: "VALID", cardType: "DEMO-SEED", buyerEmail: orders[6].buyerEmail, operatorEmail: orders[6].operatorEmail, cropName: orders[6].cropName, createdAt: now },
  ];

  return { crops, batches, orders, payments };
}

export function summarizeSeedData({ crops, batches, orders, payments }) {
  const categorySet = new Set(crops.map((c) => c.category));
  const batchStatuses = new Set(batches.map((b) => b.status));
  const hasSoldOutOpen = batches.some((b) => b.status === "open" && b.availableKg === 0);
  return {
    cropCount: crops.length,
    cropCategories: [...categorySet].sort(),
    batchCount: batches.length,
    batchStatuses: [...batchStatuses].sort(),
    hasSoldOutOpenBatch: hasSoldOutOpen,
    orderCount: orders.length,
    paymentCount: payments.length,
    hasDemoTranIds: [...orders, ...payments].every((r) => String(r.tranId).startsWith("DEMO-")),
  };
}
