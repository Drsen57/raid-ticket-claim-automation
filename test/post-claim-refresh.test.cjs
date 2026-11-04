const assert = require("node:assert/strict");
const test = require("node:test");
const {
  POST_CLAIM_REFRESH_DELAY_MS,
  schedulePostClaimRefresh,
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
