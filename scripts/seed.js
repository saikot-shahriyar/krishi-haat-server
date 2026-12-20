import "dotenv/config";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import { getAuth, initAuth } from "../config/auth.js";
import { User } from "../modules/user/user.model.js";
import { Crop } from "../modules/crop/crop.model.js";
import { Batch } from "../modules/batch/batch.model.js";
import { Order } from "../modules/order/order.model.js";
import { Payment } from "../modules/payment/payment.model.js";
import {
  assertSeedSafety,
  buildSeedData,
  getSeedCredentials,
  summarizeSeedData,
} from "./seedCore.js";

function safeEmail(email) {
  return String(email).trim().toLowerCase();
}

async function ensureDemoUser(auth, spec) {
  const email = safeEmail(spec.email);
  const existing = await User.findOne({ email }).select("_id email role isVerified name");

  if (!existing) {
    // Create credentials/account records through BetterAuth (password format handled by BetterAuth).
    // The auth hook enforces public-registration safety (admin coerced, isVerified false).
    // We then apply server-side demo role/verification for the configured demo account only.
    const result = await auth.api.signUpEmail({
      body: {
        name: spec.name,
        email,
        password: spec.password,
        role: spec.role === "admin" ? "user" : spec.role, // hook allows user/operator; admin fixed below
        phone: spec.phone,
        district: spec.district,
        address: spec.address,
        farmName: spec.farmName,
      },
    });

    const createdId = result?.user?.id || result?.user?._id;
    if (!createdId) {
      throw new Error(`BetterAuth did not return a user id for ${spec.role} demo account.`);
    }

    await User.updateOne(
      { _id: createdId },
      {
        $set: {
          role: spec.role,
          isVerified: spec.isVerified,
          ...(spec.phone ? { phone: spec.phone } : {}),
          ...(spec.district ? { district: spec.district } : {}),
          ...(spec.address ? { address: spec.address } : {}),
          ...(spec.farmName ? { farmName: spec.farmName } : {}),
          name: spec.name,
        },
      }
    );

    return { action: "created", email, role: spec.role };
  }

  // Preserve existing user data. Only ensure required demo role/verification for this configured email.
  const update = {};
  if (existing.role !== spec.role) update.role = spec.role;
  if (Boolean(existing.isVerified) !== Boolean(spec.isVerified)) update.isVerified = spec.isVerified;
  // Ensure operator farmName exists for batch ownership/demo consistency; do not overwrite other fields.
  if (spec.farmName && !existing.farmName) update.farmName = spec.farmName;

  if (Object.keys(update).length > 0) {
    await User.updateOne({ _id: existing._id }, { $set: update });
    return { action: "updated", email, role: spec.role };
  }

  return { action: "existing", email, role: spec.role };
}

async function upsertById(Model, doc) {
  const { _id, ...rest } = doc;
  const result = await Model.updateOne(
    { _id },
    { $setOnInsert: { _id, ...rest } },
    { upsert: true }
  );
  if (result.upsertedCount === 1) return "inserted";
  return "existing";
}

export async function runSeed(env = process.env) {
  assertSeedSafety(env);
  const creds = getSeedCredentials(env);
  const data = buildSeedData(creds);

  await connectDB();
  initAuth();
  const auth = getAuth();

  const demoUsers = [
    { ...creds.admin, role: "admin", isVerified: false },
    { ...creds.operator1, role: "operator", isVerified: true },
    { ...creds.operator2, role: "operator", isVerified: true },
    { ...creds.buyer, role: "user", isVerified: false },
  ];

  const userResults = [];
  for (const spec of demoUsers) {
    userResults.push(await ensureDemoUser(auth, spec));
  }

  const counts = { crops: { inserted: 0, existing: 0 }, batches: { inserted: 0, existing: 0 }, orders: { inserted: 0, existing: 0 }, payments: { inserted: 0, existing: 0 } };

  for (const crop of data.crops) {
    counts.crops[await upsertById(Crop, crop)] += 1;
  }
  for (const batch of data.batches) {
    counts.batches[await upsertById(Batch, batch)] += 1;
  }
  for (const order of data.orders) {
    counts.orders[await upsertById(Order, order)] += 1;
  }
  for (const payment of data.payments) {
    counts.payments[await upsertById(Payment, payment)] += 1;
  }

  const summary = {
    users: userResults.map((r) => ({ action: r.action, role: r.role, emailConfigured: true })),
    data: summarizeSeedData(data),
    counts,
  };

  return summary;
}

async function main() {
  try {
    const summary = await runSeed(process.env);
    console.log("KrishiHaat seed completed (idempotent).");
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    const message = error?.message || "Seed failed.";
    console.error(`Seed failed: ${message}`);
    process.exit(1);
  });
}
