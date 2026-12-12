const assert = require("node:assert/strict");
const test = require("node:test");
const {
  CLAIM_COOLDOWN_MS,
  LEAD_OFFER_URL,
  LEAD_REFRESH_INTERVAL_MS,
  MAX_MANUAL_REFRESH_MINUTES,
  POST_CLAIM_REFRESH_DELAY_MS,
  formatCountdown,
  formatRefreshRemaining,
  getManualRefreshDeadline,
  isLeadMonitorUrl,
  parseManualRefreshTime,
  schedulePostClaimRefresh,
  stepManualRefreshTime,
} = require("../post-claim-refresh.cjs");

test("schedules a page refresh after the claim response delay", () => {
  let scheduled;
  let refreshCount = 0;
  schedulePostClaimRefresh({
    claimedUrl: "https://store.example/offer",
    getCurrentUrl: () => "https://store.example/offer",
    refresh: () => {
      refreshCount += 1;
    },
    setTimeoutFn: (callback, delay) => {
      scheduled = { callback, delay };
      return 1;
    },
  });

  assert.equal(scheduled.delay, POST_CLAIM_REFRESH_DELAY_MS);
  assert.equal(refreshCount, 0);
  scheduled.callback();
  assert.equal(refreshCount, 1);
});

test("does not refresh a different page opened after claiming", () => {
  let refreshCount = 0;
  schedulePostClaimRefresh({
    claimedUrl: "https://store.example/offer",
    getCurrentUrl: () => "https://store.example/account",
    refresh: () => {
      refreshCount += 1;
    },
    setTimeoutFn: (callback) => {
      callback();
      return 1;
    },
  });

  assert.equal(refreshCount, 0);
});

test("uses a single 24-hour global cooldown", () => {
  assert.equal(CLAIM_COOLDOWN_MS, 24 * 60 * 60 * 1000);
});

test("recognizes the lead store homepage and offer page", () => {
  assert.equal(LEAD_REFRESH_INTERVAL_MS, 5 * 60 * 1000);
  assert.equal(isLeadMonitorUrl(LEAD_OFFER_URL), true);
  assert.equal(isLeadMonitorUrl("https://store.raidshadowlegends.com/en/details/7-1000029"), true);
  assert.equal(isLeadMonitorUrl("https://store.raidshadowlegends.com/en/"), true);
  assert.equal(isLeadMonitorUrl("https://store.raidshadowlegends.com/en"), true);
  assert.equal(isLeadMonitorUrl("https://store.raidshadowlegends.com/en/details/other"), false);
  assert.equal(isLeadMonitorUrl("https://example.com/en/details/7-1000029/"), false);
});

test("wraps lead timer hour and minute controls independently", () => {
  assert.deepEqual(stepManualRefreshTime(0, 0, "hours", -1), { hours: 24, minutes: 0 });
  assert.deepEqual(stepManualRefreshTime(24, 0, "hours", 1), { hours: 0, minutes: 0 });
  assert.deepEqual(stepManualRefreshTime(0, 0, "minutes", -1), { hours: 0, minutes: 59 });
  assert.deepEqual(stepManualRefreshTime(0, 59, "minutes", 1), { hours: 0, minutes: 0 });
  assert.throws(() => stepManualRefreshTime(25, 0, "hours", 1), RangeError);
  assert.throws(() => stepManualRefreshTime(0, 0, "minutes", 2), RangeError);
  assert.throws(() => stepManualRefreshTime(0, 0, "seconds", 1), RangeError);
});

test("parses a user-selected one-shot refresh time in HH:MM format", () => {
  assert.equal(getManualRefreshDeadline("00:00", 1000), 1000);
  assert.equal(getManualRefreshDeadline("00:45", 1000), 2_701_000);
  assert.equal(getManualRefreshDeadline("24:59", 1000), 89_941_000);
  assert.equal(MAX_MANUAL_REFRESH_MINUTES, 1499);
});

test("rejects manual refresh times outside the supported range or format", () => {
  for (const invalid of [0, "24:60", "25:00", "1:60", "1.5", "abc"]) {
    assert.throws(() => getManualRefreshDeadline(invalid, 1000), RangeError);
  }
});

test("formats the remaining global timer as a ticking HH:MM countdown", () => {
  assert.equal(formatRefreshRemaining(3_661_000, 1000), "01:01");
  assert.equal(formatRefreshRemaining(120_000, 1000), "00:02");
  assert.equal(formatRefreshRemaining(1000, 1000), "00:00");
});

test("formats countdown hours without displaying 60 minutes", () => {
  const hour = 60 * 60 * 1000;
  assert.equal(formatCountdown(24 * hour, 0), "1d 0h 0m");
  assert.equal(formatCountdown(24 * hour - 1, 0), "1d 0h 0m");
  assert.equal(formatCountdown(23 * hour + 59 * 60 * 1000, 0), "23h 59m");
  assert.equal(formatCountdown(23 * hour + 59 * 60 * 1000 + 59_000, 0), "1d 0h 0m");
});
