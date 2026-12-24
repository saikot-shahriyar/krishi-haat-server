import mongoose from "mongoose";
import { Batch } from "./batch.model.js";
import { Crop } from "../crop/crop.model.js";
import { Order } from "../order/order.model.js";
import { AppError } from "../../utils/AppError.js";
import { validateObjectId } from "../../utils/validation.js";

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getOperatorIdentity(authUser) {
  const email = authUser?.email;
  const name = authUser?.name;
  if (!email || !name) {
    throw new AppError(403, "Forbidden: operator profile is incomplete.");
  }
  return {
    operatorEmail: email,
    operatorName: name,
    farmName: authUser?.farmName || "",
  };
}

export async function createBatch(authUser, payload) {
  validateObjectId(payload.cropId, "cropId");

  const crop = await Crop.findById(payload.cropId).select("name category isActive");
  if (!crop) throw new AppError(404, "Crop not found.");
  if (crop.isActive !== true) {
    throw new AppError(400, "Validation failed.", { cropId: "Selected crop is not active." });
  }

  const operator = getOperatorIdentity(authUser);

  const batch = await Batch.create({
    ...payload,
    cropId: crop._id,
    cropName: crop.name,
    category: crop.category,
    status: "open",
    availableKg: payload.totalKg,
    operatorName: operator.operatorName,
    operatorEmail: operator.operatorEmail,
    farmName: operator.farmName,
  });

  return batch;
}

export async function listBatches(query) {
  const { page = 1, limit = 9, search = "", category, district, sort = "newest", availableOnly } = query;

  const filter = { status: "open" };
  if (availableOnly === true) {
    filter.availableKg = { $gt: 0 };
  }
  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ title: rx }, { cropName: rx }];
  }
  if (category) filter.category = category;
  if (district) {
    filter.district = new RegExp(`^${escapeRegex(district)}$`, "i");
  }

  const sortMap = {
    price_asc: { pricePerKg: 1, createdAt: -1 },
    price_desc: { pricePerKg: -1, createdAt: -1 },
    harvest_asc: { harvestDate: 1, createdAt: -1 },
    harvest_desc: { harvestDate: -1, createdAt: -1 },
    newest: { createdAt: -1, _id: -1 },
  };
  const sortDoc = sortMap[sort] || sortMap.newest;

  const skip = (page - 1) * limit;
  const [batches, total] = await Promise.all([
    Batch.find(filter).sort(sortDoc).skip(skip).limit(limit),
    Batch.countDocuments(filter),
  ]);

  return {
    batches,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getBatchById(id) {
  validateObjectId(id, "id");
  const batch = await Batch.findById(id);
  if (!batch) throw new AppError(404, "Batch not found.");
  return batch;
}

function assertBatchOwner(batch, authUser) {
  if (!authUser?.email || batch.operatorEmail !== authUser.email) {
    throw new AppError(403, "Forbidden: you do not own this batch.");
  }
}

export async function updateBatch(id, authUser, updates) {
  validateObjectId(id, "id");

  // Pre-read for clear ownership/status/validation errors. Stock math is enforced atomically below.
  const batch = await Batch.findById(id);
  if (!batch) throw new AppError(404, "Batch not found.");
  assertBatchOwner(batch, authUser);

  if (batch.status !== "open") {
    throw new AppError(409, "Only open batches can be updated.");
  }

  const soldKg = Math.max(0, (batch.totalKg || 0) - (batch.availableKg || 0));
  if (updates.totalKg !== undefined && updates.totalKg < soldKg) {
    throw new AppError(400, "Validation failed.", {
      totalKg: `totalKg cannot be less than already sold quantity (${soldKg} kg).`,
    });
  }

  // Ensure minOrderKg is not greater than the effective totalKg.
  const effectiveTotalKg = updates.totalKg !== undefined ? updates.totalKg : batch.totalKg;
  const effectiveMinOrderKg = updates.minOrderKg !== undefined ? updates.minOrderKg : batch.minOrderKg;
  if (effectiveMinOrderKg > effectiveTotalKg) {
    throw new AppError(400, "Validation failed.", {
      minOrderKg: "minOrderKg cannot be greater than totalKg.",
    });
  }

  // Atomic update: never overwrite availableKg from a stale read.
  // - When totalKg changes: adjust availableKg by the same delta against current DB values
  //   and guard that new totalKg is not below currently sold quantity.
  // - When totalKg does not change: do not touch availableKg at all.
  const filter = { _id: id, operatorEmail: authUser.email, status: "open" };
  let mongoUpdate;

  if (updates.totalKg !== undefined) {
    const newTotalKg = updates.totalKg;
    const { totalKg, ...rest } = updates;
    filter.$expr = { $gte: [newTotalKg, { $subtract: ["$totalKg", "$availableKg"] }] };
    mongoUpdate = [
      {
        $set: {
          ...rest,
          totalKg: newTotalKg,
          availableKg: { $add: ["$availableKg", { $subtract: [newTotalKg, "$totalKg"] }] },
        },
      },
    ];
  } else {
    mongoUpdate = { $set: { ...updates } };
  }

  const updated = await Batch.findOneAndUpdate(filter, mongoUpdate, {
    new: true,
    runValidators: true,
  });

  if (!updated) {
    // Re-read to return a clear, stable error after a concurrent change/race.
    const latest = await Batch.findById(id);
    if (!latest) throw new AppError(404, "Batch not found.");
    assertBatchOwner(latest, authUser);
    if (latest.status !== "open") {
      throw new AppError(409, "Only open batches can be updated.");
    }
    if (updates.totalKg !== undefined) {
      const latestSoldKg = Math.max(0, (latest.totalKg || 0) - (latest.availableKg || 0));
      if (updates.totalKg < latestSoldKg) {
        throw new AppError(400, "Validation failed.", {
          totalKg: `totalKg cannot be less than already sold quantity (${latestSoldKg} kg).`,
        });
      }
    }
    throw new AppError(409, "Batch could not be updated due to a concurrent change. Please retry.");
  }

  return updated;
}

export async function deleteBatch(id, authUser) {
  validateObjectId(id, "id");
  const batch = await Batch.findById(id).select("_id operatorEmail status");
  if (!batch) throw new AppError(404, "Batch not found.");
  assertBatchOwner(batch, authUser);

  const hasConfirmedOrders = await Order.exists({ batchId: batch._id, status: "confirmed" });
  if (hasConfirmedOrders) {
    throw new AppError(409, "Batch cannot be deleted because it has confirmed orders.");
  }

  await Batch.deleteOne({ _id: batch._id });
  return { _id: batch._id };
}

const ALLOWED_BATCH_TRANSITIONS = {
  open: new Set(["dispatched", "cancelled"]),
  dispatched: new Set(["delivered"]),
  delivered: new Set(),
  cancelled: new Set(),
};

export async function updateBatchStatus(batchId, authUser, nextStatus) {
  validateObjectId(batchId, "id");

  const session = await mongoose.startSession();
  try {
    let resultBatch = null;

    await session.withTransaction(async () => {
      const batch = await Batch.findById(batchId).session(session);
      if (!batch) throw new AppError(404, "Batch not found.");
      assertBatchOwner(batch, authUser);

      const currentStatus = batch.status;
      const allowed = ALLOWED_BATCH_TRANSITIONS[currentStatus] || new Set();
      if (!allowed.has(nextStatus)) {
        throw new AppError(400, `Invalid batch status transition: ${currentStatus} -> ${nextStatus}.`);
      }

      if (nextStatus === "dispatched") {
        batch.status = "dispatched";
        await batch.save({ session });
        await Order.updateMany(
          { batchId: batch._id, status: "confirmed" },
          { $set: { status: "dispatched" } },
          { session }
        );
      } else if (nextStatus === "delivered") {
        batch.status = "delivered";
        await batch.save({ session });
        await Order.updateMany(
          { batchId: batch._id, status: "dispatched" },
          { $set: { status: "delivered" } },
          { session }
        );
      } else if (nextStatus === "cancelled") {
        // Only open batches can be cancelled (also enforced by transition map).
        batch.status = "cancelled";
        await batch.save({ session });
        await Order.updateMany(
          { batchId: batch._id, status: "confirmed" },
          { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
          { session }
        );
      } else {
        throw new AppError(400, "Invalid batch status transition.");
      }

      resultBatch = batch;
    });

    return resultBatch;
  } finally {
    await session.endSession();
  }
}
