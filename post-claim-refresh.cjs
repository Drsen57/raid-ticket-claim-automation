const POST_CLAIM_REFRESH_DELAY_MS = 2000;
const CLAIM_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const MAX_MANUAL_REFRESH_MINUTES = 24 * 60 + 59;
const LEAD_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const LEAD_OFFER_URL = "https://store.raidshadowlegends.com/en/details/7-1000029/";

function schedulePostClaimRefresh({ claimedUrl, getCurrentUrl, refresh, setTimeoutFn = setTimeout }) {
  return setTimeoutFn(() => {
    if (getCurrentUrl() === claimedUrl) {
      refresh();
    }
  }, POST_CLAIM_REFRESH_DELAY_MS);
}

function parseManualRefreshTime(value) {
  if (typeof value !== "string") {
    throw new RangeError("Enter a refresh time in HH:MM format.");
  }
  const match = /^(\d{1,3}):([0-5]\d)$/.exec(value);
  if (!match) {
    throw new RangeError("Enter a refresh time in HH:MM format.");
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const totalMinutes = hours * 60 + minutes;
  if (totalMinutes > MAX_MANUAL_REFRESH_MINUTES) {
    throw new RangeError("Refresh time must be between 00:00 and 24:59.");
  }
  return totalMinutes;
}

function stepManualRefreshTime(hours, minutes, unit, step) {
  if (
    !Number.isInteger(hours) ||
    hours < 0 ||
    hours > 24 ||
    !Number.isInteger(minutes) ||
    minutes < 0 ||
    minutes > 59 ||
    !Number.isInteger(step) ||
    ![-1, 1].includes(step)
  ) {
    throw new RangeError("Invalid refresh time step.");
  }
  if (unit === "hours") {
    return { hours: (hours + step + 25) % 25, minutes };
  }
  if (unit === "minutes") {
    return { hours, minutes: (minutes + step + 60) % 60 };
  }
  throw new RangeError("Refresh time unit must be hours or minutes.");
}

function getManualRefreshDeadline(value, now = Date.now()) {
  return now + parseManualRefreshTime(value) * 60 * 1000;
}

function formatRefreshRemaining(deadline, now = Date.now()) {
  const remainingMinutes = Math.max(0, Math.ceil((deadline - now) / 60000));
  const hours = Math.floor(remainingMinutes / 60);
  const minutes = remainingMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function formatCountdown(deadline, now = Date.now()) {
  const remainingMinutes = Math.max(0, Math.ceil((deadline - now) / 60000));
  const days = Math.floor(remainingMinutes / (24 * 60));
  const hours = Math.floor((remainingMinutes % (24 * 60)) / 60);
  const minutes = remainingMinutes % 60;
  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

function isLeadMonitorUrl(value) {
  try {
    const url = new URL(value);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    return (
      url.origin === "https://store.raidshadowlegends.com" &&
      (path === "/en" || path === "/en/details/7-1000029")
    );
  } catch {
    return false;
  }
}

module.exports = {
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
};
