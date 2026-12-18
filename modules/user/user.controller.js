import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { getMyProfile, updateMyProfile } from "./user.service.js";

export const getMe = asyncHandler(async (req, res) => {
  const user = await getMyProfile(req.user);

  return sendResponse(res, {
    statusCode: 200,
    message: "Profile fetched successfully.",
    data: { user },
  });
});

export const patchMe = asyncHandler(async (req, res) => {
  const user = await updateMyProfile(req.user, req.body);

  return sendResponse(res, {
    statusCode: 200,
    message: "Profile updated successfully.",
    data: { user },
  });
});
