export function sendResponse(res, { statusCode = 200, message, data, meta }) {
  const payload = {
    success: statusCode < 400,
    message,
  };

  if (data !== undefined) payload.data = data;
  if (meta !== undefined) payload.meta = meta;

  return res.status(statusCode).json(payload);
}
