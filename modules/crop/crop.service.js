import { Crop } from "./crop.model.js";
import { Batch } from "../batch/batch.model.js";
import { AppError } from "../../utils/AppError.js";
import { validateObjectId } from "../../utils/validation.js";

export async function createCrop(payload) {
  const existing = await Crop.findOne({ name: payload.name }).select("_id");
  if (existing) {
    throw new AppError(409, "Duplicate value.", { name: "name already exists." });
  }
  return Crop.create(payload);
}

export async function listCrops({ all = false } = {}) {
  const filter = all ? {} : { isActive: true };
  return Crop.find(filter).sort({ createdAt: -1, _id: -1 });
}

export async function getCropById(id) {
  validateObjectId(id, "id");
  const crop = await Crop.findById(id);
  if (!crop) throw new AppError(404, "Crop not found.");
  return crop;
}

export async function updateCrop(id, updates) {
  validateObjectId(id, "id");

  if (updates.name) {
    const duplicate = await Crop.findOne({ name: updates.name, _id: { $ne: id } }).select("_id");
    if (duplicate) {
      throw new AppError(409, "Duplicate value.", { name: "name already exists." });
    }
  }

  const crop = await Crop.findByIdAndUpdate(
    id,
    { $set: updates },
    { new: true, runValidators: true, context: "query" }
  );

  if (!crop) throw new AppError(404, "Crop not found.");
  return crop;
}

export async function deleteCrop(id) {
  validateObjectId(id, "id");

  const crop = await Crop.findById(id).select("_id name");
  if (!crop) throw new AppError(404, "Crop not found.");

  const usedByBatch = await Batch.exists({ cropId: crop._id });
  if (usedByBatch) {
    throw new AppError(
      409,
      "Crop cannot be deleted because it is already used by batches. Deactivate it instead."
    );
  }

  await Crop.deleteOne({ _id: crop._id });
  return { _id: crop._id };
}
