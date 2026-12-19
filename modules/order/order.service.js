import crypto from "node:crypto";
import { Order } from "./order.model.js";
import { Batch } from "../batch/batch.model.js";
import { Payment } from "../payment/payment.model.js";
import { AppError } from "../../utils/AppError.js";
import { validateObjectId } from "../../utils/validation.js";
import { initiateSslPaymentForOrder } from "../payment/payment.service.js";

function generateTranId() {
  return `KH-${Date.now()}-${crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
}

function getBuyerIdentity(authUser) {
  const name = authUser?.name;
  const email = authUser?.email;
  if (!name || !email) {
    throw new AppError(403, "Forbidden: buyer profile is incomplete.");
  }
  return { buyerName: name, buyerEmail: email };
}

function isHarvestDatePassed(harvestDate) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const harvest = new Date(harvestDate);
  harvest.setHours(0, 0, 0, 0);
  return harvest < today;
}

export async function createOrder(authUser, payload) {
  validateObjectId(payload.batchId, "batchId");
  const buyer = getBuyerIdentity(authUser);

  const batch = await Batch.findById(payload.batchId);
  if (!batch) throw new AppError(404, "Batch not found.");

  if (batch.status !== "open") {
    throw new AppError(400, "Orders can only be placed for open batches.");
  }

  if (isHarvestDatePassed(batch.harvestDate)) {
    throw new AppError(400, "This batch harvest date has passed and cannot accept orders.");
  }

  if (payload.quantityKg < batch.minOrderKg) {
    throw new AppError(400, "Validation failed.", {
      quantityKg: `quantityKg must be at least ${batch.minOrderKg} kg.`,
    });
  }

  if (payload.quantityKg > batch.availableKg) {
    throw new AppError(400, "Validation failed.", {
      quantityKg: `quantityKg cannot exceed available stock (${batch.availableKg} kg).`,
    });
  }

  const totalAmount = payload.quantityKg * batch.pricePerKg + batch.deliveryCharge;

  // Generate a unique tranId; retry once on rare collision.
  let order;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      order = await Order.create({
        batchId: batch._id,
        batchTitle: batch.title,
        cropName: batch.cropName,
        image: batch.image,
        harvestDate: batch.harvestDate,
        operatorEmail: batch.operatorEmail,
        farmName: batch.farmName,
        buyerName: buyer.buyerName,
        buyerEmail: buyer.buyerEmail,
        buyerPhone: payload.buyerPhone,
        deliveryAddress: payload.deliveryAddress,
        deliveryDistrict: payload.deliveryDistrict,
        quantityKg: payload.quantityKg,
        pricePerKg: batch.pricePerKg,
        deliveryCharge: batch.deliveryCharge,
        totalAmount,
        status: "pending",
        paymentStatus: "unpaid",
        tranId: generateTranId(),
      });
      break;
    } catch (error) {
      if (error?.code === 11000 && error?.keyPattern?.tranId && attempt === 0) {
        continue;
      }
      throw error;
    }
  }

  // Initialize SSLCommerz payment for the newly created pending order.
  // If gateway initialization fails, the pending unpaid order remains for retry via /api/payment/init.
  const payment = await initiateSslPaymentForOrder(order, authUser);

  return { order, payment };
}

function buildStatusFilter(query, allowed) {
  const status = query?.status;
  if (status === undefined || status === '') return {};
  if (typeof status !== 'string' || !allowed.includes(status)) {
    throw new AppError(400, 'Validation failed.', { status: "status must be one of: " + allowed.join(', ') + "." });
  }
  return { status };
}

export async function getMyOrders(authUser, query = {}) {
  const email = authUser?.email;
  if (!email) throw new AppError(401, "Unauthorized: invalid or missing token.");
  const filter = { buyerEmail: email, ...buildStatusFilter(query, ['pending','confirmed','dispatched','delivered','failed','cancelled']) };
  return Order.find(filter).sort({ createdAt: -1, _id: -1 });
}

export async function getOperatorOrders(authUser, query = {}) {
  const email = authUser?.email;
  if (!email) throw new AppError(401, "Unauthorized: invalid or missing token.");
  const filter = { operatorEmail: email, ...buildStatusFilter(query, ['pending','confirmed','dispatched','delivered','failed','cancelled']) };
  return Order.find(filter).sort({ createdAt: -1, _id: -1 });
}

export async function getOrdersForBatch(batchId, authUser, query = {}) {
  validateObjectId(batchId, "id");
  const batch = await Batch.findById(batchId).select("_id operatorEmail totalKg availableKg");
  if (!batch) throw new AppError(404, "Batch not found.");
  if (!authUser?.email || batch.operatorEmail !== authUser.email) {
    throw new AppError(403, "Forbidden: you do not own this batch.");
  }
  const filter = { batchId: batch._id, ...buildStatusFilter(query, ['pending','confirmed','dispatched','delivered','failed','cancelled']) };
  const [orders, totalOrders, revenueAgg] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1, _id: -1 }),
    Order.countDocuments({ batchId: batch._id }),
    Payment.aggregate([
      { $match: { batchId: batch._id, status: "VALID" } },
      { $group: { _id: null, revenue: { $sum: "$amount" } } },
    ]),
  ]);

  const totalKgSold = Math.max(0, (batch.totalKg || 0) - (batch.availableKg || 0));
  return {
    orders,
    summary: {
      totalOrders,
      totalKgSold,
      kgLeft: batch.availableKg || 0,
      revenue: revenueAgg?.[0]?.revenue || 0,
    },
  };
}
