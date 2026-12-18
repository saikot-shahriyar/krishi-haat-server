import { Router } from "express";
import { verifyToken, verifyUser } from "../../middlewares/auth.js";
import { harvestAssistantController } from "./ai.controller.js";

const router = Router();

router.post("/assistant", verifyToken, verifyUser, harvestAssistantController);

export default router;
