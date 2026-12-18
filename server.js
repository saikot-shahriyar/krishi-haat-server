import "dotenv/config";
import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import { toNodeHandler } from "better-auth/node";
import { connectDB } from "./config/db.js";
import { getAuth, initAuth } from "./config/auth.js";

const app = express();
const PORT = process.env.PORT || 5000;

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

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found.",
  });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  const status = err?.statusCode || err?.status || 500;
  const isCorsError = err?.message === "CORS origin not allowed.";

  res.status(isCorsError ? 403 : status).json({
    success: false,
    message: isCorsError ? "Forbidden: origin not allowed." : "Internal server error.",
  });
});

async function startServer() {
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
