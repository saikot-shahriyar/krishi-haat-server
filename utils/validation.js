import mongoose from "mongoose";
import { AppError } from "./AppError.js";

export function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeString(value) {
  return typeof value === "string" ? value.trim() : value;
}

export function validateObjectId(value, fieldName = "id") {
  if (typeof value !== "string" || !mongoose.isValidObjectId(value)) {
    throw new AppError(400, "Validation failed.", {
      [fieldName]: `${fieldName} must be a valid ObjectId.`,
    });
  }
  return value;
}

export function assertPlainObjectBody(body) {
  if (body === undefined) return {};
  if (!isPlainObject(body)) {
    throw new AppError(400, "Validation failed.", {
      body: "Request body must be a JSON object.",
    });
  }
  return body;
}

export function collectErrors(errors) {
  const entries = Object.entries(errors).filter(([, value]) => Boolean(value));
  if (entries.length === 0) return null;
  return Object.fromEntries(entries);
}

export function throwValidationErrors(errors, message = "Validation failed.") {
  const cleaned = collectErrors(errors);
  if (cleaned) {
    throw new AppError(400, message, cleaned);
  }
}

export function isValidHttpUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

