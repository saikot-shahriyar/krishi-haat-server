import dns from "node:dns";
import mongoose from "mongoose";

dns.setServers(["8.8.8.8", "8.8.4.4"]);

const DB_NAME = "krishi-haat-db";

export async function connectDB() {
  const mongoUri = process.env.MONGODB_URI;

  if (!mongoUri) {
    console.error("MongoDB connection failed: MONGODB_URI is not set in the environment.");
    process.exit(1);
  }

  if (mongoose.connection.readyState === 1) {
    console.log("MongoDB is already connected.");
    return mongoose.connection;
  }

  try {
    await mongoose.connect(mongoUri, {
      dbName: DB_NAME,
    });

    console.log(`MongoDB connected successfully (database: ${DB_NAME}).`);
    return mongoose.connection;
  } catch (error) {
    const safeMessage =
      typeof error?.message === "string"
        ? error.message.replace(/mongodb(\+srv)?:\/\/[^\s]+/gi, "[redacted-uri]")
        : "Unknown error";
    console.error("MongoDB connection failed:", safeMessage);
    process.exit(1);
  }
}
