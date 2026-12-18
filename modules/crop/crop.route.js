import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middlewares/auth.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { createCropController, deleteCropController, getCropByIdController, listCropsController, updateCropController } from "./crop.controller.js";
import { validateCreateCrop, validateUpdateCrop } from "./crop.validation.js";

const router = Router();

async function optionalAuth(req, res, next) {
  const header = req.headers?.authorization;
  if (typeof header !== "string" || !header.trim().toLowerCase().startsWith("bearer ")) {
    return next();
  }
  return verifyToken(req, res, next);
}

router.get("/", optionalAuth, listCropsController);
router.get("/:id", getCropByIdController);
router.post("/", verifyToken, verifyAdmin, validateRequest(validateCreateCrop), createCropController);
router.patch("/:id", verifyToken, verifyAdmin, validateRequest(validateUpdateCrop), updateCropController);
router.delete("/:id", verifyToken, verifyAdmin, deleteCropController);

export default router;
