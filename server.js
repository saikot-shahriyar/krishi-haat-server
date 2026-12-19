import "dotenv/config";
import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import { toNodeHandler } from "better-auth/node";
import { connectDB } from "./config/db.js";
import { getAuth, initAuth } from "./config/auth.js";
import userRouter from "./modules/user/user.route.js";
import cropRouter from "./modules/crop/crop.route.js";
import batchRouter from "./modules/batch/batch.route.js";
import orderRouter from "./modules/order/order.route.js";
import operatorRouter from "./modules/order/operator.route.js";
import adminRouter from "./modules/admin/admin.route.js";
import paymentRouter from "./modules/payment/payment.route.js";
import aiRouter from "./modules/ai/ai.route.js";
import { notFound } from "./middlewares/notFound.js";
import { errorHandler } from "./middlewares/errorHandler.js";

const app = express();
const PORT = process.env.PORT || 5000;

function validateEnv() {
  const required = ["MONGODB_URI", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "CLIENT_URL"];
  const phase4 = [
    "SSLCOMMERZ_STORE_ID",
    "SSLCOMMERZ_STORE_PASSWORD",
    "GEMINI_API_KEY",
  ];
  const recommended = [
    "SSLCOMMERZ_IS_SANDBOX",
    "SSLCOMMERZ_SUCCESS_URL",
    "SSLCOMMERZ_FAIL_URL",
    "SSLCOMMERZ_CANCEL_URL",
    "CLIENT_PAYMENT_SUCCESS_URL",
    "CLIENT_PAYMENT_FAIL_URL",
    "CLIENT_PAYMENT_CANCEL_URL",
    "GEMINI_MODEL",
  ];

  const missingRequired = required.filter((key) => !process.env[key]?.trim());
  const missingPhase4 = phase4.filter((key) => !process.env[key]?.trim());
  const missingRecommended = recommended.filter((key) => !process.env[key]?.trim());

  if (missingRequired.length > 0) {
    console.error(`Missing required environment variables: ${missingRequired.join(", ")}`);
  }
  if (missingPhase4.length > 0) {
    console.warn(
      `Phase 4 credentials not configured (features will fail until set): ${missingPhase4.join(", ")}`
    );
  }
  if (missingRecommended.length > 0) {
    console.warn(`Missing recommended environment variables: ${missingRecommended.join(", ")}`);
  }
  if (process.env.SSLCOMMERZ_IS_SANDBOX?.trim() === "false") {
    console.warn("SSLCOMMERZ_IS_SANDBOX is false. Use Sandbox mode unless you intentionally configured production.");
  }
}

function getTrustedOrigins() {
  const origins = [
    process.env.CLIENT_URL,
    process.env.FRONTEND_URL,
    process.env.BETTER_AUTH_URL,
    process.env.TRUSTED_ORIGINS,
  ]
    .filter(Boolean)
    .flatMap((value) => value.split(","))
    .map((origin) => origin.trim())
    .filter(Boolean);

  return [...new Set(origins)];
}

const trustedOrigins = getTrustedOrigins();

app.use(
  cors({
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
  }),
);

// Better Auth handler must be mounted before express.json().
app.all("/api/auth/*splat", (req, res, next) => {
  try {
    return toNodeHandler(getAuth())(req, res, next);
  } catch (error) {
    return next(error);
  }
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "KrishiHaat API is running!",
  });
});

app.get("/health", (req, res) => {
  const mongoConnected = mongoose.connection.readyState === 1;
  const statusCode = mongoConnected ? 200 : 503;

  res.status(statusCode).json({
    server: "ok",
    database: {
      connected: mongoConnected,
      status: mongoConnected ? "connected" : "disconnected",
    },
  });
});

app.use("/api/users", userRouter);
app.use("/api/crops", cropRouter);
app.use("/api/batches", batchRouter);
app.use("/api/orders", orderRouter);
app.use("/api/operator", operatorRouter);
app.use("/api/admin", adminRouter);
app.use("/api/payment", paymentRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/ai", aiRouter);

app.use(notFound);
app.use(errorHandler);

async function startServer() {
  validateEnv();
  await connectDB();
  initAuth();

  const server = app.listen(PORT, () => {
    console.log(`KrishiHaat server is running on port ${PORT}`);
    console.log(`Health check: http://localhost:${PORT}/`);
  });

  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(`Failed to start server: port ${PORT} is already in use.`);
    } else {
      console.error("Failed to start server:", error.message);
    }
    process.exit(1);
  });
}

startServer();
