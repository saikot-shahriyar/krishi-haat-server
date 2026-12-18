import "dotenv/config";
import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import { connectDB } from "./config/db.js";

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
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

async function startServer() {
  await connectDB();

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
