import { AppError } from "../../utils/AppError.js";
import { isPlainObject, isValidHttpUrl } from "../../utils/validation.js";
import { isHarvestDateTodayOrPast } from "../../utils/harvestDate.js";

const CROP_CATEGORIES = ["Fruit", "Vegetable", "Rice & Grain", "Fish", "Honey & Dairy", "Spice"];

function asTrimmedString(value, field, errors, { required = false, max = 200 } = {}) {
  if (value === undefined) {
    if (required) errors[field] = `${field} is required.`;
    return undefined;
  }
  if (typeof value !== "string") {
    errors[field] = `${field} must be a string.`;
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    errors[field] = `${field} cannot be empty.`;
    return undefined;
  }
  if (trimmed.length > max) {
    errors[field] = `${field} must be at most ${max} characters.`;
    return undefined;
  }
  return trimmed;
}

function asPositiveNumber(value, field, errors, { required = false, min = 0, integer = false } = {}) {
  if (value === undefined) {
    if (required) errors[field] = `${field} is required.`;
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    errors[field] = `${field} must be a valid number.`;
    return undefined;
  }
  if (integer && !Number.isInteger(value)) {
    errors[field] = `${field} must be a whole number.`;
    return undefined;
  }
  if (value < min) {
    errors[field] = `${field} must be ${integer ? "at least" : "greater than or equal to"} ${min}.`;
    return undefined;
  }
  return value;
}

function asDate(value, field, errors, { required = false } = {}) {
  if (value === undefined) {
    if (required) errors[field] = `${field} is required.`;
    return undefined;
  }
  if (typeof value !== "string" || !value.trim()) {
    errors[field] = `${field} must be a valid ISO date string.`;
    return undefined;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    errors[field] = `${field} must be a valid date.`;
    return undefined;
  }
  return date;
}

export function validateCreateBatch(req) {
  const body = req.body;
  if (!isPlainObject(body)) throw new AppError(400, "Validation failed.", { body: "Request body must be a JSON object." });

  const allowed = new Set(["cropId", "title", "description", "image", "district", "harvestDate", "totalKg", "pricePerKg", "minOrderKg", "deliveryCharge"]);
  const errors = {};
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) errors[key] = `${key} is not an allowed field.`;
  }

  const data = {};
  const cropId = asTrimmedString(body.cropId, "cropId", errors, { required: true, max: 50 });
  const title = asTrimmedString(body.title, "title", errors, { required: true, max: 150 });
  const description = asTrimmedString(body.description, "description", errors, { required: true, max: 2000 });
  const image = asTrimmedString(body.image, "image", errors, { required: true, max: 500 });
  if (image !== undefined && !isValidHttpUrl(image)) errors.image = "image must be a valid http(s) URL.";
  const district = asTrimmedString(body.district, "district", errors, { required: true, max: 100 });
  const harvestDate = asDate(body.harvestDate, "harvestDate", errors, { required: true });
  if (harvestDate !== undefined && isHarvestDateTodayOrPast(harvestDate)) {
    errors.harvestDate = "harvestDate must be a future date (Bangladesh calendar).";
  }
  const totalKg = asPositiveNumber(body.totalKg, "totalKg", errors, { required: true, min: 1 });
  const pricePerKg = asPositiveNumber(body.pricePerKg, "pricePerKg", errors, { required: true, min: 1 });
  const minOrderKg = asPositiveNumber(body.minOrderKg, "minOrderKg", errors, { required: true, min: 1, integer: true });
  const deliveryCharge = asPositiveNumber(body.deliveryCharge, "deliveryCharge", errors, { required: true, min: 0 });

  if (minOrderKg !== undefined && totalKg !== undefined && minOrderKg > totalKg) {
    errors.minOrderKg = "minOrderKg cannot be greater than totalKg.";
  }

  if (Object.keys(errors).length > 0) throw new AppError(400, "Validation failed.", errors);

  Object.assign(data, { cropId, title, description, image, district, harvestDate, totalKg, pricePerKg, minOrderKg, deliveryCharge });
  return { body: data };
}

export function validateUpdateBatch(req) {
  const body = req.body;
  if (!isPlainObject(body)) throw new AppError(400, "Validation failed.", { body: "Request body must be a JSON object." });

  const allowed = new Set(["title", "description", "image", "district", "harvestDate", "totalKg", "pricePerKg", "minOrderKg", "deliveryCharge"]);
  const errors = {};
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) errors[key] = `${key} is not an allowed field.`;
  }

  const updates = {};
  if (Object.prototype.hasOwnProperty.call(body, "title") && !errors.title) {
    const v = asTrimmedString(body.title, "title", errors, { max: 150 }); if (v !== undefined) updates.title = v;
  }
  if (Object.prototype.hasOwnProperty.call(body, "description") && !errors.description) {
    const v = asTrimmedString(body.description, "description", errors, { max: 2000 }); if (v !== undefined) updates.description = v;
  }
  if (Object.prototype.hasOwnProperty.call(body, "image") && !errors.image) {
    const v = asTrimmedString(body.image, "image", errors, { max: 500 });
    if (v !== undefined && !isValidHttpUrl(v)) errors.image = "image must be a valid http(s) URL.";
    if (v !== undefined && !errors.image) updates.image = v;
  }
  if (Object.prototype.hasOwnProperty.call(body, "district") && !errors.district) {
    const v = asTrimmedString(body.district, "district", errors, { max: 100 }); if (v !== undefined) updates.district = v;
  }
  if (Object.prototype.hasOwnProperty.call(body, "harvestDate") && !errors.harvestDate) {
    const v = asDate(body.harvestDate, "harvestDate", errors);
    if (v !== undefined && isHarvestDateTodayOrPast(v)) {
      errors.harvestDate = "harvestDate must be a future date (Bangladesh calendar).";
    } else if (v !== undefined) {
      updates.harvestDate = v;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, "totalKg") && !errors.totalKg) {
    const v = asPositiveNumber(body.totalKg, "totalKg", errors, { min: 1 }); if (v !== undefined) updates.totalKg = v;
  }
  if (Object.prototype.hasOwnProperty.call(body, "pricePerKg") && !errors.pricePerKg) {
    const v = asPositiveNumber(body.pricePerKg, "pricePerKg", errors, { min: 1 }); if (v !== undefined) updates.pricePerKg = v;
  }
  if (Object.prototype.hasOwnProperty.call(body, "minOrderKg") && !errors.minOrderKg) {
    const v = asPositiveNumber(body.minOrderKg, "minOrderKg", errors, { min: 1, integer: true }); if (v !== undefined) updates.minOrderKg = v;
  }
  if (Object.prototype.hasOwnProperty.call(body, "deliveryCharge") && !errors.deliveryCharge) {
    const v = asPositiveNumber(body.deliveryCharge, "deliveryCharge", errors, { min: 0 }); if (v !== undefined) updates.deliveryCharge = v;
  }

  if (updates.minOrderKg !== undefined && updates.totalKg !== undefined && updates.minOrderKg > updates.totalKg) {
    errors.minOrderKg = "minOrderKg cannot be greater than totalKg.";
  }

  if (Object.keys(errors).length > 0) throw new AppError(400, "Validation failed.", errors);
  if (Object.keys(updates).length === 0) throw new AppError(400, "Validation failed.", { body: "At least one allowed field must be provided." });

  return { body: updates };
}

export function validateBatchListQuery(req) {
  const q = req.query || {};
  const errors = {};
  const out = {};

  if (q.search !== undefined) {
    if (typeof q.search !== "string") errors.search = "search must be a string.";
    else out.search = q.search.trim().slice(0, 100);
  }
  if (q.category !== undefined) {
    if (typeof q.category !== "string") errors.category = "category must be a string.";
    else if (!CROP_CATEGORIES.includes(q.category)) errors.category = `category must be one of: ${CROP_CATEGORIES.join(", ")}.`;
    else out.category = q.category;
  }
  if (q.district !== undefined) {
    if (typeof q.district !== "string") errors.district = "district must be a string.";
    else out.district = q.district.trim().slice(0, 100);
  }

  if (q.availableOnly !== undefined) {
    if (q.availableOnly === "true") out.availableOnly = true;
    else if (q.availableOnly === "false") out.availableOnly = false;
    else errors.availableOnly = "availableOnly must be true or false.";
  }

  const sortAliases = {
    "price-asc": "price_asc",
    "price-desc": "price_desc",
    "harvest-asc": "harvest_asc",
    "harvest-desc": "harvest_desc",
    price_asc: "price_asc",
    price_desc: "price_desc",
    harvest_asc: "harvest_asc",
    harvest_desc: "harvest_desc",
    newest: "newest",
  };
  if (q.sort !== undefined) {
    if (typeof q.sort !== "string" || !sortAliases[q.sort]) {
      errors.sort = "sort must be one of: price-asc, price-desc, harvest-asc, price_asc, price_desc, harvest_asc, harvest_desc, newest.";
    } else {
      out.sort = sortAliases[q.sort];
    }
  } else {
    out.sort = "newest";
  }

  const pageRaw = q.page === undefined ? "1" : q.page;
  const pageStr = String(pageRaw).trim();
  const page = Number(pageStr);
  if (!/^\d+$/.test(pageStr) || !Number.isInteger(page) || page < 1) {
    errors.page = "page must be a positive integer.";
  } else {
    out.page = page;
  }

  // Challenge requirement: public batches listing returns exactly 9 items per page.
  if (q.limit !== undefined) {
    const limit = Number.parseInt(String(q.limit), 10);
    if (!Number.isInteger(limit) || limit !== 9) {
      errors.limit = "limit must be 9.";
    } else {
      out.limit = 9;
    }
  } else {
    out.limit = 9;
  }

  if (Object.keys(errors).length > 0) throw new AppError(400, "Validation failed.", errors);
  return { query: out };
}

export function validateBatchStatusUpdate(req) {
  const body = req.body;
  if (!isPlainObject(body)) {
    throw new AppError(400, "Validation failed.", { body: "Request body must be a JSON object." });
  }

  const allowed = new Set(["status"]);
  const errors = {};
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) errors[key] = `${key} is not an allowed field.`;
  }

  const allowedStatuses = ["dispatched", "delivered", "cancelled"];
  if (body.status === undefined) errors.status = "status is required.";
  else if (typeof body.status !== "string" || !allowedStatuses.includes(body.status)) {
    errors.status = `status must be one of: ${allowedStatuses.join(", ")}.`;
  }

  if (Object.keys(errors).length > 0) {
    throw new AppError(400, "Validation failed.", errors);
  }

  return { body: { status: body.status } };
}
