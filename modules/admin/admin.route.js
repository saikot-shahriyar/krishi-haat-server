import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middlewares/auth.js";
import { getAdminAnalyticsController, getAdminStatsController, listAdminBatchesController, listAdminPaymentsController, listAdminUsersController, verifyOperatorController } from "./admin.controller.js";

const router = Router();

router.get("/stats", verifyToken, verifyAdmin, getAdminStatsController);
router.get("/analytics", verifyToken, verifyAdmin, getAdminAnalyticsController);
router.get("/batches", verifyToken, verifyAdmin, listAdminBatchesController);
router.get("/payments", verifyToken, verifyAdmin, listAdminPaymentsController);
router.get("/users", verifyToken, verifyAdmin, listAdminUsersController);
router.patch("/users/:id/verify", verifyToken, verifyAdmin, verifyOperatorController);

export default router;
