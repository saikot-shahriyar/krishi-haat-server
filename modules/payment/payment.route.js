import { Router } from "express";
import { verifyToken, verifyUser } from "../../middlewares/auth.js";
import {
  getMyPaymentsController,
  initPaymentController,
  paymentCancelController,
  paymentFailController,
  paymentSuccessController,
} from "./payment.controller.js";

const router = Router();

// Payment initialization for an existing pending order (buyer only).
router.post("/init", verifyToken, verifyUser, initPaymentController);

// SSLCommerz callback endpoints (called by gateway; no auth).
router.post("/success", paymentSuccessController);
router.post("/fail", paymentFailController);
router.post("/cancel", paymentCancelController);

// Buyer payment history.
router.get("/my", verifyToken, verifyUser, getMyPaymentsController);

export default router;
