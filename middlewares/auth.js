import { createLocalJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { getAuth } from "../config/auth.js";

function getBearerToken(req) {
  const header = req.headers?.authorization;
  if (typeof header !== "string") return null;

  const [scheme, ...rest] = header.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== "bearer") return null;

  const token = rest.join(" ").trim();
  return token || null;
}

function normalizeId(value) {
  if (typeof value !== "string" || !value) return null;
  if (ObjectId.isValid(value) && String(new ObjectId(value)) === value) {
    return new ObjectId(value);
  }
  return value;
}

async function findUserById(userId) {
  const db = mongoose.connection?.db;
  if (!db) return null;

  const collection = db.collection("users");
  const normalized = normalizeId(userId);

  let user = null;
  if (normalized instanceof ObjectId) {
    user = await collection.findOne({ _id: normalized });
  }
  if (!user) {
    user = await collection.findOne({ _id: userId });
  }
  // Some setups may store string _id.
  if (!user && typeof normalized === "string") {
    user = await collection.findOne({ id: normalized });
  }

  return user;
}

function sanitizeUser(user) {
  if (!user) return null;
  const { password, ...safeUser } = user;
  return safeUser;
}

async function verifyJwtToken(token) {
  const auth = getAuth();
  const jwks = await auth.api.getJwks();
  const keySet = createLocalJWKSet(jwks);
  const baseURL = process.env.BETTER_AUTH_URL;

  const { payload } = await jwtVerify(token, keySet, {
    issuer: baseURL,
    audience: baseURL,
  });

  return payload;
}

function unauthorized(res, message = "Unauthorized: invalid or missing token.") {
  return res.status(401).json({
    success: false,
    message,
  });
}

function forbidden(res, message = "Forbidden: insufficient permissions.") {
  return res.status(403).json({
    success: false,
    message,
  });
}

export async function verifyToken(req, res, next) {
  try {
    const token = getBearerToken(req);
    if (!token) {
      return unauthorized(res, "Unauthorized: Bearer token is required.");
    }

    let payload;
    try {
      payload = await verifyJwtToken(token);
    } catch {
      return unauthorized(res, "Unauthorized: invalid or expired token.");
    }

    const userId = payload?.id || payload?.sub;
    if (!userId || typeof userId !== "string") {
      return unauthorized(res, "Unauthorized: invalid token payload.");
    }

    const user = await findUserById(userId);
    if (!user) {
      return unauthorized(res, "Unauthorized: user not found.");
    }

    req.user = sanitizeUser(user);
    req.auth = {
      tokenPayload: {
        sub: payload.sub,
        id: payload.id,
        email: payload.email,
        role: payload.role,
        isVerified: payload.isVerified,
      },
    };

    return next();
  } catch (error) {
    return next(error);
  }
}

export function verifyUser(req, res, next) {
  if (!req.user) {
    return unauthorized(res, "Unauthorized: authentication required.");
  }

  if (req.user.role !== "user") {
    return forbidden(res, "Forbidden: buyer access required.");
  }

  return next();
}

export function verifyOperator(req, res, next) {
  if (!req.user) {
    return unauthorized(res, "Unauthorized: authentication required.");
  }

  if (req.user.role !== "operator") {
    return forbidden(res, "Forbidden: operator access required.");
  }

  if (req.user.isVerified !== true) {
    return forbidden(res, "Forbidden: operator account is not verified.");
  }

  return next();
}

/**
 * Allows authenticated operator accounts to access read-only dashboard endpoints
 * even when verification is pending. Management actions must still use verifyOperator.
 */
export function verifyOperatorAccount(req, res, next) {
  if (!req.user) {
    return unauthorized(res, "Unauthorized: authentication required.");
  }

  if (req.user.role !== "operator") {
    return forbidden(res, "Forbidden: operator access required.");
  }

  return next();
}

export function verifyAdmin(req, res, next) {
  if (!req.user) {
    return unauthorized(res, "Unauthorized: authentication required.");
  }

  if (req.user.role !== "admin") {
    return forbidden(res, "Forbidden: admin access required.");
  }

  return next();
}
