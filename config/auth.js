import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { createAuthMiddleware, APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import mongoose from "mongoose";

const ALLOWED_PUBLIC_ROLES = new Set(["user", "operator"]);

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

function sanitizeOptionalString(value, maxLength) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function pickAllowedRole(requestedRole) {
  if (typeof requestedRole !== "string") return "user";
  const normalized = requestedRole.trim().toLowerCase();
  return ALLOWED_PUBLIC_ROLES.has(normalized) ? normalized : "user";
}

export function buildPublicRegistrationUser(user, body = {}) {
  // Public registration may only select user/operator; admin/invalid -> user.
  const requestedRole = body.role ?? user?.role;
  const role = pickAllowedRole(requestedRole);

  // Public registration must never create admins or verified operators.
  const data = {
    ...user,
    role,
    isVerified: false,
  };

  const phone = sanitizeOptionalString(body.phone, 30);
  const district = sanitizeOptionalString(body.district, 100);
  const address = sanitizeOptionalString(body.address, 300);
  const farmName = sanitizeOptionalString(body.farmName, 120);

  if (role === "operator" && farmName === undefined) {
    throw new APIError("BAD_REQUEST", {
      message: "Farm name is required and must be a non-empty string for operator registration.",
    });
  }

  if (phone !== undefined) data.phone = phone;
  if (district !== undefined) data.district = district;
  if (address !== undefined) data.address = address;
  if (farmName !== undefined) data.farmName = farmName;

  // Never accept admin/verified status from request payload.
  return data;
}

let authInstance;

export function initAuth() {
  if (authInstance) return authInstance;

  const db = mongoose.connection?.db;
  const client = mongoose.connection?.getClient?.();

  if (!db) {
    throw new Error("MongoDB connection is not ready. Initialize auth after connectDB().");
  }

  if (!process.env.BETTER_AUTH_SECRET) {
    throw new Error("BETTER_AUTH_SECRET is not set.");
  }

  if (!process.env.BETTER_AUTH_URL) {
    throw new Error("BETTER_AUTH_URL is not set.");
  }

  const socialProviders = {};
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = {
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      // Ensure Google sign-ins map to the default user role; server-owned fields remain protected.
      mapProfileToUser: () => ({ role: "user", isVerified: false }),
    };
  }

  authInstance = betterAuth({
    appName: "KrishiHaat",
    baseURL: process.env.BETTER_AUTH_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins: getTrustedOrigins(),
    database: mongodbAdapter(db, client ? { client } : {}),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      maxPasswordLength: 128,
      autoSignIn: true,
    },
    socialProviders,
    user: {
      modelName: "users",
      additionalFields: {
        // Public registration may select only user/operator; hook enforces whitelist.
        role: {
          type: "string",
          required: false,
          defaultValue: "user",
          input: true,
        },
        phone: {
          type: "string",
          required: false,
          input: true,
        },
        district: {
          type: "string",
          required: false,
          input: true,
        },
        address: {
          type: "string",
          required: false,
          input: true,
        },
        farmName: {
          type: "string",
          required: false,
          input: true,
        },
        isVerified: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return;
        const password = ctx.body?.password;
        if (typeof password !== "string") return;
        const hasMinLength = password.length >= 6;
        const hasUpper = /[A-Z]/.test(password);
        const hasLower = /[a-z]/.test(password);
        if (!hasMinLength || !hasUpper || !hasLower) {
          throw new APIError("BAD_REQUEST", {
            message:
              "Password must be at least 6 characters and include at least one uppercase and one lowercase letter.",
          });
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user, ctx) => {
            const body = ctx?.body ?? {};
            return { data: buildPublicRegistrationUser(user, body) };
          },
        },
        update: {
          before: async (data) => {
            // Server-owned fields cannot be changed through user-facing updates.
            const next = { ...(data ?? {}) };
            delete next.role;
            delete next.isVerified;

            if (next.phone !== undefined) next.phone = sanitizeOptionalString(next.phone, 30);
            if (next.district !== undefined) next.district = sanitizeOptionalString(next.district, 100);
            if (next.address !== undefined) next.address = sanitizeOptionalString(next.address, 300);
            if (next.farmName !== undefined) next.farmName = sanitizeOptionalString(next.farmName, 120);

            return { data: next };
          },
        },
      },
    },
    plugins: [
      jwt({
        jwt: {
          expirationTime: "1h",
          definePayload: ({ user }) => ({
            id: user.id,
            email: user.email,
            role: user.role,
            isVerified: user.isVerified ?? false,
          }),
        },
      }),
    ],
  });

  return authInstance;
}

export function getAuth() {
  if (!authInstance) {
    throw new Error("Auth is not initialized. Call initAuth() after connectDB().");
  }
  return authInstance;
}
