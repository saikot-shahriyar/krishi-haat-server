import { Router } from "express";
import { verifyToken } from "../../middlewares/auth.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { getMe, patchMe } from "./user.controller.js";
import { validateUpdateMe } from "./user.validation.js";

const router = Router();

router.get("/me", verifyToken, getMe);
router.patch("/me", verifyToken, validateRequest(validateUpdateMe), patchMe);

export default router;
