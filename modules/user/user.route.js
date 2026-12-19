import { Router } from "express";
import { verifyToken, verifyUser } from "../../middlewares/auth.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { getMe, getMyOverview, patchMe } from "./user.controller.js";
import { validateUpdateMe } from "./user.validation.js";

const router = Router();

router.get("/me", verifyToken, getMe);
router.get("/me/overview", verifyToken, verifyUser, getMyOverview);
router.patch("/me", verifyToken, validateRequest(validateUpdateMe), patchMe);

export default router;
