import { AppError } from "../../utils/AppError.js";
import { isPlainObject, isValidHttpUrl } from "../../utils/validation.js";

export const CROP_CATEGORIES = [
  "Fruit",
  "Vegetable",
  "Rice & Grain",
  "Fish",
  "Honey & Dairy",
  "Spice",
];

const ALLOWED_CREATE_FIELDS = new Set(["name", "category", "image", "season", "description", "isActive"]);
const ALLOWED_UPDATE_FIELDS = new Set(["name", "category", "image", "season", "description", "isActive"]);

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

function parseBoolean(value, field, errors, { required = false } = {}) {
  if (value === undefined) {
    if (required) errors[field] = `${field} is required.`;
    return undefined;
  }
  if (typeof value !== "boolean") {
    errors[field] = `${field} must be a boolean.`;
    return undefined;
  }
  return value;
}

export function validateCreateCrop(req) {
  const body = req.body;
  if (!isPlainObject(body)) throw new AppError(400, "Validation failed.", { body: "Request body must be a JSON object." });

  const errors = {};
  for (const key of Object.keys(body)) {
    if (!ALLOWED_CREATE_FIELDS.has(key)) errors[key] = `${key} is not an allowed field.`;
  }

  const data = {};
  const name = asTrimmedString(body.name, "name", errors, { required: true, max: 100 });
  const category = asTrimmedString(body.category, "category", errors, { required: true, max: 50 });
  const image = asTrimmedString(body.image, "image", errors, { required: true, max: 500 });
  if (image !== undefined && !isValidHttpUrl(image)) errors.image = "image must be a valid http(s) URL.";
  const season = asTrimmedString(body.season, "season", errors, { required: true, max: 100 });
  const description = asTrimmedString(body.description, "description", errors, { required: true, max: 1000 });
  const isActive = parseBoolean(body.isActive, "isActive", errors);

  if (category !== undefined && !CROP_CATEGORIES.includes(category)) {
    errors.category = `category must be one of: ${CROP_CATEGORIES.join(", ")}.`;
  }

  if (Object.keys(errors).length > 0) throw new AppError(400, "Validation failed.", errors);

  data.name = name;
  data.category = category;
  data.image = image;
  data.season = season;
  data.description = description;
  if (isActive !== undefined) data.isActive = isActive;

  return { body: data };
}

export function validateUpdateCrop(req) {
  const body = req.body;
  if (!isPlainObject(body)) throw new AppError(400, "Validation failed.", { body: "Request body must be a JSON object." });

  const errors = {};
  for (const key of Object.keys(body)) {
    if (!ALLOWED_UPDATE_FIELDS.has(key)) errors[key] = `${key} is not an allowed field.`;
  }

  const updates = {};
  for (const field of ["name", "image", "season", "description"]) {
    if (Object.prototype.hasOwnProperty.call(body, field) && !errors[field]) {
      const val = asTrimmedString(body[field], field, errors, { max: field === "description" ? 1000 : field === "image" ? 500 : 100 });
      if (val !== undefined) {
        if (field === "image" && !isValidHttpUrl(val)) {
          errors.image = "image must be a valid http(s) URL.";
        } else {
          updates[field] = val;
        }
      }
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, "category") && !errors.category) {
    const category = asTrimmedString(body.category, "category", errors, { max: 50 });
    if (category !== undefined) {
      if (!CROP_CATEGORIES.includes(category)) errors.category = `category must be one of: ${CROP_CATEGORIES.join(", ")}.`;
      else updates.category = category;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, "isActive") && !errors.isActive) {
    const isActive = parseBoolean(body.isActive, "isActive", errors);
    if (isActive !== undefined) updates.isActive = isActive;
  }

  if (Object.keys(errors).length > 0) throw new AppError(400, "Validation failed.", errors);
  if (Object.keys(updates).length === 0) throw new AppError(400, "Validation failed.", { body: "At least one allowed field must be provided." });

  return { body: updates };
}
