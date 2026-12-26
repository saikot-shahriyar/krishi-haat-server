import cors from "cors";

const PAYMENT_CALLBACK_PATHS = new Set([
  "/api/payment/success",
  "/api/payment/fail",
  "/api/payment/cancel",
  "/api/payments/success",
  "/api/payments/fail",
  "/api/payments/cancel",
]);

export function isPaymentCallbackPath(path) {
  return PAYMENT_CALLBACK_PATHS.has(path);
}

export function createCorsMiddleware(trustedOrigins = []) {
  const baseCors = cors({
    origin: (origin, callback) => {
      // Allow non-browser clients (no Origin header) and configured trusted origins.
      if (!origin || trustedOrigins.length === 0 || trustedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("CORS origin not allowed."));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });

  return (req, res, next) => {
    // SSLCommerz gateway callbacks arrive via POST server-to-server requests or cross-site
    // gateway form POSTs whose Origin is absent or belongs to SSLCommerz, not the frontend.
    if (req.method === "POST" && isPaymentCallbackPath(req.path)) {
      return next();
    }
    return baseCors(req, res, next);
  };
}
