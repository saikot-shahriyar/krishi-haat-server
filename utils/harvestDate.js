const DHAKA_TIME_ZONE = "Asia/Dhaka";

const DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;

function pad2(value) {
  return String(value).padStart(2, "0");
}

export function getDhakaTodayDateString(now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError("now must be a valid Date");
  }

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: DHAKA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  let year = "";
  let month = "";
  let day = "";
  for (const part of parts) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
  }

  if (!year || !month || !day) {
    throw new Error("Failed to resolve Asia/Dhaka calendar date parts");
  }

  return `${year}-${month}-${day}`;
}

export function normalizeHarvestDateString(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // Stored harvest dates come from date-only inputs (UTC midnight). Use UTC calendar
    // components so server/browser local timezones cannot shift the calendar day.
    return `${value.getUTCFullYear()}-${pad2(value.getUTCMonth() + 1)}-${pad2(value.getUTCDate())}`;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;

    // Prefer the literal calendar date for date-only / ISO date-time strings.
    const match = DATE_PREFIX_RE.exec(trimmed);
    if (match) return `${match[1]}-${match[2]}-${match[3]}`;

    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    return `${parsed.getUTCFullYear()}-${pad2(parsed.getUTCMonth() + 1)}-${pad2(parsed.getUTCDate())}`;
  }

  return null;
}

export function isHarvestDatePassed(harvestDate, now = new Date()) {
  const harvestDay = normalizeHarvestDateString(harvestDate);
  if (!harvestDay) return false;
  const todayDhaka = getDhakaTodayDateString(now);
  return harvestDay < todayDhaka;
}

export function isHarvestDateTodayOrPast(harvestDate, now = new Date()) {
  const harvestDay = normalizeHarvestDateString(harvestDate);
  if (!harvestDay) return false;
  const todayDhaka = getDhakaTodayDateString(now);
  return harvestDay <= todayDhaka;
}

export { DHAKA_TIME_ZONE };
