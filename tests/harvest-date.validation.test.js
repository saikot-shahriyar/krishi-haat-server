import test from "node:test";
import assert from "node:assert/strict";

import {
  getDhakaTodayDateString,
  isHarvestDatePassed,
  normalizeHarvestDateString,
} from "../utils/harvestDate.js";

test("getDhakaTodayDateString uses Asia/Dhaka calendar date", () => {
  // 2026-12-23 10:00:00 in Dhaka (UTC+06:00)
  const now = new Date("2026-12-23T04:00:00.000Z");
  assert.equal(getDhakaTodayDateString(now), "2026-12-23");
});

test("harvest date yesterday/today/tomorrow relative to fixed Asia/Dhaka now", () => {
  // Fixed "now": 2026-12-23 10:15:00 Asia/Dhaka
  const now = new Date("2026-12-23T04:15:00.000Z");

  assert.equal(isHarvestDatePassed("2026-12-22", now), true, "yesterday should be rejected/passed");
  assert.equal(isHarvestDatePassed("2026-12-23", now), false, "today should be accepted");
  assert.equal(isHarvestDatePassed("2026-12-24", now), false, "tomorrow should be accepted");
});

test("date-only YYYY-MM-DD is handled consistently (no UTC/local conversion)", () => {
  const now = new Date("2026-12-23T04:15:00.000Z");
  assert.equal(normalizeHarvestDateString("2026-12-23"), "2026-12-23");
  assert.equal(isHarvestDatePassed("2026-12-23", now), false);
});

test("Date object stored as UTC midnight keeps its calendar day", () => {
  const now = new Date("2026-12-23T04:15:00.000Z");
  const harvestDate = new Date("2026-12-23T00:00:00.000Z"); // how mongoose stores date-only
  assert.equal(normalizeHarvestDateString(harvestDate), "2026-12-23");
  assert.equal(isHarvestDatePassed(harvestDate, now), false);
});

test("same calendar date near midnight gives consistent result across server/browser timezones", () => {
  const harvestDate = "2026-12-23";

  // Same real moment, different server/browser local timezones represented by the same Date instant.
  // Near Dhaka midnight: 2026-12-23 23:30:00 +06:00 (Dhaka is still 23rd)
  const dhakaLateNight = new Date("2026-12-23T17:30:00.000Z");
  // A server in UTC at that same instant would see UTC date 23rd 17:30; Dhaka is 23rd 23:30.
  assert.equal(getDhakaTodayDateString(dhakaLateNight), "2026-12-23");
  assert.equal(isHarvestDatePassed(harvestDate, dhakaLateNight), false);

  // Just after Dhaka midnight: 2026-12-24 00:30:00 +06:00 (Dhaka is 24th), UTC is still 23rd.
  const afterDhakaMidnight = new Date("2026-12-23T18:30:00.000Z");
  assert.equal(getDhakaTodayDateString(afterDhakaMidnight), "2026-12-24");
  assert.equal(isHarvestDatePassed(harvestDate, afterDhakaMidnight), true, "harvest 23rd is yesterday once Dhaka is on 24th");

  // Same harvest (24th) should be accepted at that same moment.
  assert.equal(isHarvestDatePassed("2026-12-24", afterDhakaMidnight), false);
});

test("ISO datetime strings use the literal calendar date prefix", () => {
  const now = new Date("2026-12-23T04:15:00.000Z");
  assert.equal(normalizeHarvestDateString("2026-12-23T00:00:00.000Z"), "2026-12-23");
  assert.equal(isHarvestDatePassed("2026-12-23T00:00:00.000Z", now), false);
});
