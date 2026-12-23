import { AppError } from "../utils/AppError.js";
import { isPlainObject } from "../utils/validation.js";

/**
 * Reusable request validation middleware.
 * @param {(req) => ({ body?, params?, query? } | void)} validator
 * Returns sanitized values to merge into req.
 */
export function validateRequest(validator) {
  return (req, _res, next) => {
    try {
      if (req.body !== undefined && !isPlainObject(req.body)) {
        throw new AppError(400, "Validation failed.", {
          body: "Request body must be a JSON object.",
        });
      }

      const result = validator(req) || {};

      if (result.body && isPlainObject(result.body)) req.body = result.body;
      if (result.params && isPlainObject(result.params)) req.params = result.params;
      if (result.query && isPlainObject(result.query)) {
        req.validatedQuery = result.query;
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}
