import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middlewares/auth.js";
import { getAdminStatsController, listAdminBatchesController, listAdminPaymentsController } from "./admin.controller.js";

const router = Router();

router.get("/stats", verifyToken, verifyAdmin, getAdminStatsController);
router.get("/batches", verifyToken, verifyAdmin, listAdminBatchesController);
router.get("/payments", verifyToken, verifyAdmin, listAdminPaymentsController);

export default router;
