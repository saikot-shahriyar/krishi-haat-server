import { Router } from "express";
import { verifyOperatorAccount, verifyToken } from "../../middlewares/auth.js";
import { getOperatorOrdersController } from "./order.controller.js";
import { getMyBatchesController, getOperatorStatsController } from "../operator/operator.controller.js";

const router = Router();

router.get("/orders", verifyToken, verifyOperatorAccount, getOperatorOrdersController);
router.get("/stats", verifyToken, verifyOperatorAccount, getOperatorStatsController);
router.get("/batches", verifyToken, verifyOperatorAccount, getMyBatchesController);

export default router;
