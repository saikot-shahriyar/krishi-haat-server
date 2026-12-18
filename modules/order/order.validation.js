import { AppError } from "../../utils/AppError.js";
import { isPlainObject } from "../../utils/validation.js";

export function validateCreateOrder(req) {
  const body = req.body;
  if (!isPlainObject(body)) {
    throw new AppError(400, "Validation failed.", { body: "Request body must be a JSON object." });
  }

  const allowed = new Set(["batchId", "quantityKg", "buyerPhone", "deliveryAddress", "deliveryDistrict"]);
  const errors = {};
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) errors[key] = `${key} is not an allowed field.`;
  }

  const data = {};

  if (body.batchId === undefined) errors.batchId = "batchId is required.";
  else if (typeof body.batchId !== "string" || !body.batchId.trim()) errors.batchId = "batchId must be a non-empty string.";
  else data.batchId = body.batchId.trim();

  if (body.quantityKg === undefined) errors.quantityKg = "quantityKg is required.";
  else if (typeof body.quantityKg !== "number" || !Number.isFinite(body.quantityKg) || !Number.isInteger(body.quantityKg)) {
    errors.quantityKg = "quantityKg must be a whole number.";
  } else if (body.quantityKg < 1) {
    errors.quantityKg = "quantityKg must be at least 1.";
  } else {
    data.quantityKg = body.quantityKg;
  }

  if (body.buyerPhone === undefined) errors.buyerPhone = "buyerPhone is required.";
  else if (typeof body.buyerPhone !== "string" || !body.buyerPhone.trim()) errors.buyerPhone = "buyerPhone must be a non-empty string.";
  else if (body.buyerPhone.trim().length > 30) errors.buyerPhone = "buyerPhone must be at most 30 characters.";
  else data.buyerPhone = body.buyerPhone.trim();

  if (body.deliveryAddress === undefined) errors.deliveryAddress = "deliveryAddress is required.";
  else if (typeof body.deliveryAddress !== "string" || !body.deliveryAddress.trim()) errors.deliveryAddress = "deliveryAddress must be a non-empty string.";
  else if (body.deliveryAddress.trim().length > 300) errors.deliveryAddress = "deliveryAddress must be at most 300 characters.";
  else data.deliveryAddress = body.deliveryAddress.trim();

  if (body.deliveryDistrict === undefined) errors.deliveryDistrict = "deliveryDistrict is required.";
  else if (typeof body.deliveryDistrict !== "string" || !body.deliveryDistrict.trim()) errors.deliveryDistrict = "deliveryDistrict must be a non-empty string.";
  else if (body.deliveryDistrict.trim().length > 100) errors.deliveryDistrict = "deliveryDistrict must be at most 100 characters.";
  else data.deliveryDistrict = body.deliveryDistrict.trim();

  if (Object.keys(errors).length > 0) {
    throw new AppError(400, "Validation failed.", errors);
  }

  return { body: data };
}
