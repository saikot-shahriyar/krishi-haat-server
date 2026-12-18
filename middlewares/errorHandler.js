import mongoose from "mongoose";
import { AppError } from "../utils/AppError.js";

function isCorsError(error) {
  return error?.message === "CORS origin not allowed.";
}

function normalizeError(error) {
  if (isCorsError(error)) {
    return new AppError(403, "Forbidden: origin not allowed.");
  }

  if (error instanceof AppError) return error;

  // Mongoose invalid ObjectId / cast errors
  if (error instanceof mongoose.Error.CastError) {
    return new AppError(400, "Validation failed.", {
      [error.path || "id"]: `Invalid ${error.path || "value"}.`,
    });
  }

  // Mongoose schema validation errors
  if (error instanceof mongoose.Error.ValidationError) {
    const details = Object.fromEntries(
      Object.values(error.errors || {}).map((item) => [item.path, item.message])
    );
    return new AppError(400, "Validation failed.", details);
  }

  // Mongo duplicate key
  if (error?.code === 11000) {
    const fields = Object.keys(error.keyPattern || error.keyValue || {});
    const details = fields.length
      ? Object.fromEntries(fields.map((field) => [field, `${field} already exists.`]))
      : undefined;
    return new AppError(409, "Duplicate value.", details);
  }

  // Malformed JSON body from express.json()
  if (error?.type === "entity.parse.failed") {
    return new AppError(400, "Invalid JSON request body.");
  }

  const statusCode = error?.statusCode || error?.status;
  if (statusCode === 401) return new AppError(401, "Unauthorized: invalid or missing token.");
  if (statusCode === 403) return new AppError(403, "Forbidden: insufficient permissions.");
  if (statusCode === 404) return new AppError(404, "Resource not found.");

  return new AppError(500, "Internal server error.");
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  const normalized = normalizeError(err);
  const statusCode = normalized.statusCode || 500;

  // Log unexpected errors server-side without leaking internals to clients.
  if (statusCode >= 500 && !normalized.isOperational) {
    console.error("Unhandled server error:", err?.message || err);
  } else if (statusCode >= 500 && normalized.isOperational && !(err instanceof AppError)) {
    console.error("Server error:", err?.message || err);
  }

  const payload = {
    success: false,
    message: normalized.message,
  };

  if (normalized.details && typeof normalized.details === "object") {
    payload.errors = normalized.details;
  }

  return res.status(statusCode).json(payload);
}
