import { Router } from "express";
import { verifyToken, verifyUser } from "../../middlewares/auth.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { createOrderController, getMyOrdersController } from "./order.controller.js";
import { validateCreateOrder } from "./order.validation.js";

const router = Router();

router.post("/", verifyToken, verifyUser, validateRequest(validateCreateOrder), createOrderController);
router.get("/my", verifyToken, verifyUser, getMyOrdersController);

export default router;
