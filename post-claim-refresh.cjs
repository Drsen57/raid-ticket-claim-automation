const POST_CLAIM_REFRESH_DELAY_MS = 2000;

function schedulePostClaimRefresh({ claimedUrl, getCurrentUrl, refresh, setTimeoutFn = setTimeout }) {
  return setTimeoutFn(() => {
    if (getCurrentUrl() === claimedUrl) {
      refresh();
    }
  }, POST_CLAIM_REFRESH_DELAY_MS);
}

module.exports = { POST_CLAIM_REFRESH_DELAY_MS, schedulePostClaimRefresh };
