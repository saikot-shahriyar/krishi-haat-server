import { AppError } from "../../utils/AppError.js";
import { isPlainObject, isValidHttpUrl } from "../../utils/validation.js";

const ALLOWED_PROFILE_FIELDS = new Set([
  "name",
  "image",
  "phone",
  "district",
  "address",
  "farmName",
]);

const READ_ONLY_FIELDS = new Set(["email", "role", "isVerified", "_id", "id", "createdAt"]);

const FIELD_LIMITS = {
  name: 100,
  image: 500,
  phone: 30,
  district: 100,
  address: 300,
  farmName: 120,
};

const CLEARABLE_FIELDS = new Set(["image", "phone", "district", "address", "farmName"]);

function normalizeProfileField(value, field, errors) {
  if (value === undefined) return { present: false };
  if (value === null) {
    if (field === "name") {
      errors[field] = `${field} cannot be empty.`;
      return { present: true, value: undefined };
    }
    return { present: true, value: null, clear: true };
  }
  if (typeof value !== "string") {
    errors[field] = `${field} must be a string.`;
    return { present: true, value: undefined };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    if (CLEARABLE_FIELDS.has(field)) {
      return { present: true, value: null, clear: true };
    }
    errors[field] = `${field} cannot be empty.`;
    return { present: true, value: undefined };
  }
  const max = FIELD_LIMITS[field];
  if (max && trimmed.length > max) {
    errors[field] = `${field} must be at most ${max} characters.`;
    return { present: true, value: undefined };
  }
  return { present: true, value: trimmed };
}

export function validateUpdateMe(req) {
  const body = req.body;
  if (!isPlainObject(body)) {
    throw new AppError(400, "Validation failed.", {
      body: "Request body must be a JSON object.",
    });
  }

  const errors = {};
  const updates = {};

  for (const key of Object.keys(body)) {
    if (READ_ONLY_FIELDS.has(key)) {
      errors[key] = `${key} cannot be updated.`;
      continue;
    }
    if (!ALLOWED_PROFILE_FIELDS.has(key)) {
      errors[key] = `${key} is not an allowed profile field.`;
    }
  }

  for (const field of ["name", "image", "phone", "district", "address", "farmName"]) {
    if (Object.prototype.hasOwnProperty.call(body, field) && !errors[field]) {
      const normalized = normalizeProfileField(body[field], field, errors);
      if (!normalized.present || normalized.value === undefined) continue;
      if (field === "image" && normalized.value !== null && !isValidHttpUrl(normalized.value)) {
        errors.image = "image must be a valid http(s) URL.";
      } else {
        updates[field] = normalized.value;
      }
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, "farmName")) {
    if (req.user?.role !== "operator") {
      errors.farmName = "Only operators can update farmName.";
      delete updates.farmName;
    }
  }

  if (Object.keys(errors).length > 0) {
    throw new AppError(400, "Validation failed.", errors);
  }

  if (Object.keys(updates).length === 0) {
    throw new AppError(400, "Validation failed.", {
      body: "At least one allowed profile field must be provided.",
    });
  }

  return { body: updates };
}
