import { Router } from "express";
import { verifyOperator, verifyToken } from "../../middlewares/auth.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { createBatchController, deleteBatchController, getBatchByIdController, getBatchOrdersController, listBatchesController, updateBatchController, updateBatchStatusController } from "./batch.controller.js";
import { validateBatchListQuery, validateBatchStatusUpdate, validateCreateBatch, validateUpdateBatch } from "./batch.validation.js";

const router = Router();

router.get("/", validateRequest(validateBatchListQuery), listBatchesController);
router.get("/:id/orders", verifyToken, verifyOperator, getBatchOrdersController);
router.get("/:id", getBatchByIdController);
router.post("/", verifyToken, verifyOperator, validateRequest(validateCreateBatch), createBatchController);
router.patch("/:id/status", verifyToken, verifyOperator, validateRequest(validateBatchStatusUpdate), updateBatchStatusController);
router.patch("/:id", verifyToken, verifyOperator, validateRequest(validateUpdateBatch), updateBatchController);
router.delete("/:id", verifyToken, verifyOperator, deleteBatchController);

export default router;
