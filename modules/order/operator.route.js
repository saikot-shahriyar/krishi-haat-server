import { Router } from "express";
import { verifyOperator, verifyToken } from "../../middlewares/auth.js";
import { getOperatorOrdersController } from "./order.controller.js";
import { getMyBatchesController, getOperatorStatsController } from "../operator/operator.controller.js";

const router = Router();

router.get("/orders", verifyToken, verifyOperator, getOperatorOrdersController);
router.get("/stats", verifyToken, verifyOperator, getOperatorStatsController);
router.get("/batches", verifyToken, verifyOperator, getMyBatchesController);

export default router;
