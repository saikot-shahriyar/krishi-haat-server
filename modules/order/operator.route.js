import { Router } from "express";
import { verifyOperator, verifyToken } from "../../middlewares/auth.js";
import { getOperatorOrdersController } from "./order.controller.js";
import { getOperatorStatsController } from "../operator/operator.controller.js";

const router = Router();

router.get("/orders", verifyToken, verifyOperator, getOperatorOrdersController);
router.get("/stats", verifyToken, verifyOperator, getOperatorStatsController);

export default router;
