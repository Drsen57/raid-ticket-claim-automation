const { app, BrowserWindow, WebContentsView, dialog, ipcMain, session } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { getClaimCheckScript, getPageStateScript } = require("./claim-check.cjs");
const { normalizeProfileName } = require("./profile-name.cjs");
const { updateActiveTabView } = require("./tab-view-layout.cjs");
const {
  CLAIM_COOLDOWN_MS,
  LEAD_REFRESH_INTERVAL_MS,
  LEAD_OFFER_URL,
  getManualRefreshDeadline,
  isLeadMonitorUrl,
  schedulePostClaimRefresh,
  stepManualRefreshTime,
} = require("./post-claim-refresh.cjs");

const START_URL = LEAD_OFFER_URL;
const COUNTDOWN_POLL_INTERVAL_MS = 1000;
const MISSING_COUNTDOWN_CONFIRMATIONS = 2;
const GLOBAL_REFRESH_RETRY_MS = 60 * 1000;
const tabs = new Map();
let mainWindow;
let activeViewId = null;
let activeViewBounds = null;
let autoClaimOnLaunch = false;
let globalRefreshAt = null;
let globalRefreshKind = null;
let globalRefreshTimer = null;
let windowSizeSaveTimer = null;
let windowSize = { width: 1280, height: 850 };
let settingsLoaded = false;
let globalRefreshInProgress = false;
let globalRefreshFailed = false;
let globalRefreshPendingIds = new Set();
let leadTabId = null;
let leadTimerPrompt = false;
let leadRefreshTimer = null;
let leadRefreshAt = null;
let leadClaimReady = false;
let enablingAutoClaimForAll = false;
let claimBatchPendingIds = new Set();
let claimBatchActive = false;
let claimBatchFailed = false;

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function getTabsFile() {
  return path.join(app.getPath("userData"), "tabs.json");
}

function getSettingsFile() {
  return path.join(app.getPath("userData"), "settings.json");
}

function loadSettings() {
  try {
    const settings = JSON.parse(fs.readFileSync(getSettingsFile(), "utf8"));
    if (typeof settings.autoClaimOnLaunch !== "boolean") {
      throw new Error("Auto-claim launch setting must be a boolean.");
    }
    return {
      autoClaimOnLaunch: settings.autoClaimOnLaunch,
      globalRefreshAt:
        typeof settings.globalRefreshAt === "number" &&
        Number.isFinite(settings.globalRefreshAt)
          ? settings.globalRefreshAt
          : null,
      globalRefreshKind:
        settings.globalRefreshKind === "manual" || settings.globalRefreshKind === "claim"
          ? settings.globalRefreshKind
          : null,
      windowSize:
        settings.windowSize &&
        Number.isFinite(settings.windowSize.width) &&
        settings.windowSize.width >= 800 &&
        Number.isFinite(settings.windowSize.height) &&
        settings.windowSize.height >= 600
          ? {
              width: Math.round(settings.windowSize.width),
              height: Math.round(settings.windowSize.height),
            }
          : { width: 1280, height: 850 },
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        autoClaimOnLaunch: false,
        globalRefreshAt: null,
        globalRefreshKind: null,
        windowSize: { width: 1280, height: 850 },
      };
    }
    throw error;
  }
}

function saveSettings() {
  fs.writeFileSync(
    getSettingsFile(),
    JSON.stringify({ autoClaimOnLaunch, globalRefreshAt, globalRefreshKind, windowSize }, null, 2),
    "utf8",
  );
}

function saveWindowSize() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  const [width, height] = mainWindow.getSize();
  windowSize = { width, height };
  if (!settingsLoaded) {
    return;
  }
  try {
    saveSettings();
  } catch (error) {
    console.error("Could not save app window size:", error);
  }
}

function saveAutoClaimOnLaunch(enabled) {
  autoClaimOnLaunch = enabled;
  saveSettings();
}

function saveTabs(profiles = tabs) {
  const saved = Array.from(
    profiles.values(),
    ({ id, name, url, isLead }) => ({
      id,
      name,
      url,
      ...(isLead ? { isLead: true } : {}),
    }),
  );
  fs.writeFileSync(getTabsFile(), JSON.stringify(saved, null, 2), "utf8");
}

function loadSavedTabs() {
  try {
    const saved = JSON.parse(fs.readFileSync(getTabsFile(), "utf8"));
    if (!Array.isArray(saved)) {
      throw new Error("Saved browser profiles are not a list.");
    }

    return saved.filter(
      (tab) =>
        tab &&
        typeof tab.id === "string" &&
        typeof tab.name === "string" &&
        typeof tab.url === "string" &&
        isHttpsUrl(tab.url),
    );
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

function publicTab(tab) {
  return {
    id: tab.id,
    name: tab.name,
    url: tab.url,
    autoClaim: tab.autoClaim,
    countdownText: tab.countdownText,
    status: tab.status,
    loading: tab.view.webContents.isLoading(),
    isLead: tab.id === leadTabId,
    globalRefreshAt,
    globalRefreshKind,
    leadTimerPrompt,
  };
}

function sendGlobalRefreshState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("global-refresh:updated", {
      at: globalRefreshAt,
      kind: globalRefreshKind,
      refreshing: globalRefreshInProgress,
      refreshFailed: globalRefreshFailed,
      leadTimerPrompt,
      leadRefreshAt,
      leadName: tabs.get(leadTabId)?.name || null,
    });
  }
}

function sendTabs() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("tabs:updated", Array.from(tabs.values(), publicTab));
    sendGlobalRefreshState();
  }
}

function updateTab(tab, status) {
  if (status && tab.status !== status) {
    tab.status = status;
    sendTabs();
  }
}

function updateCountdown(tab, countdownText) {
  if (tab.countdownText !== countdownText) {
    tab.countdownText = countdownText;
    sendTabs();
  }
}

function clearLeadRefreshLoop() {
  if (leadRefreshTimer) {
    clearTimeout(leadRefreshTimer);
    leadRefreshTimer = null;
  }
  if (leadRefreshAt !== null) {
    leadRefreshAt = null;
    sendGlobalRefreshState();
  }
}

function setLeadTimerPrompt(enabled) {
  if (leadTimerPrompt !== enabled) {
    leadTimerPrompt = enabled;
    sendGlobalRefreshState();
  }
}

function stopLeadFallback(tab) {
  if (tab?.id === leadTabId) {
    clearLeadRefreshLoop();
    setLeadTimerPrompt(false);
  }
}

function scheduleLeadFallback(tab) {
  if (
    !tab ||
    tab.id !== leadTabId ||
    !isLeadMonitorUrl(tab.url) ||
    Number.isFinite(globalRefreshAt) ||
    leadClaimReady ||
    leadRefreshTimer ||
    tab.view.webContents.isDestroyed()
  ) {
    return;
  }

  setLeadTimerPrompt(true);
  leadRefreshAt = Date.now() + LEAD_REFRESH_INTERVAL_MS;
  sendGlobalRefreshState();
  leadRefreshTimer = setTimeout(() => {
    leadRefreshTimer = null;
    leadRefreshAt = null;
    sendGlobalRefreshState();
    if (
      tab.id !== leadTabId ||
      !isLeadMonitorUrl(tab.url) ||
      Number.isFinite(globalRefreshAt) ||
      leadClaimReady ||
      tab.view.webContents.isDestroyed()
    ) {
      return;
    }

    tab.afterExpiryRefresh = true;
    tab.refreshingForClaim = true;
    updateCountdown(tab, "No claim button. Refreshing lead profile in 5 minutes…");
    updateTab(tab, "Lead profile still has no claim button. Refreshing it again.");
    try {
      tab.view.webContents.reload();
    } catch (error) {
      tab.refreshingForClaim = false;
      updateTab(tab, `Could not refresh the lead profile: ${error.message}`);
      scheduleLeadFallback(tab);
    }
  }, LEAD_REFRESH_INTERVAL_MS);
}

function shouldMonitorTab(tab) {
  return (
    tab.autoClaim ||
    (tab.id === leadTabId &&
      isLeadMonitorUrl(tab.url) &&
      !Number.isFinite(globalRefreshAt) &&
      !tab.claimedSinceGlobalRefresh)
  );
}

function enableAutoClaimForAll() {
  enablingAutoClaimForAll = true;
  try {
    for (const tab of tabs.values()) {
      setAutoClaim(tab, true);
    }
  } finally {
    enablingAutoClaimForAll = false;
  }
  maybeStartClaimBatch();
}

function finishLeadBootstrapClaim(tab) {
  if (tab.id !== leadTabId || !tab.leadBootstrapClaimPending) {
    return;
  }
  tab.leadBootstrapClaimPending = false;
  enableAutoClaimForAll();
}

function finishClaimBatch() {
  if (claimBatchPendingIds.size > 0) {
    return;
  }
  claimBatchActive = false;
  if (claimBatchFailed) {
    claimBatchFailed = false;
    for (const tab of tabs.values()) {
      if (tab.autoClaim && !tab.claimedSinceGlobalRefresh) {
        tab.claimProbeReady = false;
      }
    }
    return;
  }
  if (globalRefreshKind !== "manual") {
    setGlobalRefresh(Date.now() + CLAIM_COOLDOWN_MS, "claim");
  }
}

function completeClaimBatchTab(tab, succeeded) {
  if (!claimBatchPendingIds.delete(tab.id)) {
    return;
  }
  if (!succeeded) {
    claimBatchFailed = true;
    tab.claimCycleComplete = false;
    tab.claimEligible = false;
    updateTab(tab, "Claim cycle did not complete for this profile.");
  }
  finishClaimBatch();
}

function maybeStartClaimBatch() {
  if (
    enablingAutoClaimForAll ||
    !leadClaimReady ||
    claimBatchActive ||
    globalRefreshInProgress
  ) {
    return;
  }
  const activeTabs = Array.from(tabs.values()).filter(
    (tab) => tab.autoClaim && !tab.view.webContents.isDestroyed(),
  );
  if (activeTabs.some((tab) => tab.view.webContents.isLoading() || !tab.claimProbeReady)) {
    return;
  }
  const eligibleTabs = activeTabs.filter(
    (tab) => tab.claimEligible && !tab.claimedSinceGlobalRefresh,
  );
  if (eligibleTabs.length === 0) {
    return;
  }

  claimBatchActive = true;
  claimBatchPendingIds = new Set(eligibleTabs.map((tab) => tab.id));
  for (const tab of eligibleTabs) {
    void clickClaimButton(tab)
      .then((clicked) => {
        if (!clicked) {
          completeClaimBatchTab(tab, false);
        }
      })
      .catch((error) => {
        updateTab(tab, `Could not claim this profile: ${error.message}`);
        completeClaimBatchTab(tab, false);
      });
  }
}

function resetCountdownTracking(tab) {
  tab.countdownSeen = false;
  tab.missingCountdownChecks = 0;
  tab.lastObservedCountdownSeconds = null;
  tab.countdownEndsAt = null;
  tab.afterExpiryRefresh = false;
  tab.refreshingForClaim = false;
  tab.claimCycleComplete = false;
  tab.claimProbeReady = false;
  tab.claimEligible = false;
  updateCountdown(tab, tab.autoClaim ? "Detecting countdown…" : "");
}

function formatCountdown(endsAt) {
  const remainingSeconds = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  const days = Math.floor(remainingSeconds / 86400);
  const hours = Math.floor((remainingSeconds % 86400) / 3600);
  const minutes = Math.ceil((remainingSeconds % 3600) / 60);
  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

function scheduleGlobalRefreshTimer(delayOverride) {
  if (globalRefreshTimer) {
    clearTimeout(globalRefreshTimer);
    globalRefreshTimer = null;
  }
  if (!Number.isFinite(globalRefreshAt)) {
    return;
  }
  const delay = delayOverride === undefined
    ? Math.max(0, globalRefreshAt - Date.now())
    : delayOverride;
  globalRefreshTimer = setTimeout(() => {
    globalRefreshTimer = null;
    void startGlobalRefresh();
  }, delay);
}

function setGlobalRefresh(deadline, kind) {
  clearLeadRefreshLoop();
  setLeadTimerPrompt(false);
  globalRefreshAt = deadline;
  globalRefreshKind = kind;
  saveSettings();
  scheduleGlobalRefreshTimer();
  sendTabs();
}

function clearGlobalRefresh() {
  if (globalRefreshInProgress) {
    return false;
  }
  if (globalRefreshTimer) {
    clearTimeout(globalRefreshTimer);
    globalRefreshTimer = null;
  }
  globalRefreshAt = null;
  globalRefreshKind = null;
  saveSettings();
  sendTabs();
  const leadTab = tabs.get(leadTabId);
  if (leadTab && shouldMonitorTab(leadTab)) {
    scheduleLeadFallback(leadTab);
  }
  return true;
}

function finishGlobalRefreshIfComplete() {
  if (globalRefreshPendingIds.size > 0) {
    return;
  }
  globalRefreshInProgress = false;
  if (globalRefreshFailed) {
    scheduleGlobalRefreshTimer(GLOBAL_REFRESH_RETRY_MS);
    sendGlobalRefreshState();
    return;
  }

  globalRefreshAt = null;
  globalRefreshKind = null;
  leadClaimReady = false;
  claimBatchActive = false;
  claimBatchPendingIds.clear();
  for (const tab of tabs.values()) {
    tab.claimProbeReady = false;
    tab.claimEligible = false;
  }
  saveSettings();
  for (const tab of tabs.values()) {
    tab.globalRefreshPending = false;
    tab.claimedSinceGlobalRefresh = false;
    resetCountdownTracking(tab);
    tab.afterExpiryRefresh = true;
    updateTab(tab, "Global refresh complete. Resuming countdown and claim checks.");
    if (shouldMonitorTab(tab)) {
      void checkCountdown(tab);
      startCountdownPolling(tab);
    }
  }
  saveTabs();
  sendTabs();
  sendGlobalRefreshState();
}

function completeGlobalRefreshTab(tab, succeeded) {
  if (!globalRefreshPendingIds.delete(tab.id)) {
    return;
  }
  tab.globalRefreshPending = false;
  tab.refreshingForClaim = false;
  if (!succeeded) {
    globalRefreshFailed = true;
    updateTab(tab, "Global refresh failed; retrying all tabs shortly.");
  }
  finishGlobalRefreshIfComplete();
}

async function startGlobalRefresh() {
  if (globalRefreshInProgress || !Number.isFinite(globalRefreshAt)) {
    return;
  }
  if (
    tabs.size === 0 ||
    Array.from(tabs.values()).some((tab) => tab.view.webContents.isLoading())
  ) {
    scheduleGlobalRefreshTimer(1000);
    return;
  }

  globalRefreshInProgress = true;
  globalRefreshFailed = false;
  sendGlobalRefreshState();
  clearLeadRefreshLoop();
  setLeadTimerPrompt(false);
  globalRefreshPendingIds = new Set(tabs.keys());
  const tabsToRefresh = Array.from(tabs.values());
  for (const tab of tabsToRefresh) {
    if (tab.view.webContents.isDestroyed()) {
      globalRefreshPendingIds.delete(tab.id);
      continue;
    }
    tab.globalRefreshPending = true;
    tab.refreshingForClaim = true;
    updateCountdown(tab, "Refreshing all profiles…");
    updateTab(tab, "Global timer elapsed. Refreshing all profiles…");
    try {
      tab.view.webContents.reload();
    } catch (error) {
      globalRefreshFailed = true;
      globalRefreshPendingIds.delete(tab.id);
      tab.globalRefreshPending = false;
      tab.refreshingForClaim = false;
      updateTab(tab, `Could not refresh this profile: ${error.message}`);
    }
  }
  finishGlobalRefreshIfComplete();
}

function reportLoadFailure(tab, error) {
  updateTab(tab, `Page failed to load: ${error.message}`);
}

async function navigateTab(tab, value) {
  let url;
  try {
    url = new URL(value.includes("://") ? value : `https://${value}`);
  } catch {
    updateTab(tab, "Enter a valid HTTPS web address.");
    return false;
  }

  if (url.protocol !== "https:") {
    updateTab(tab, "Only HTTPS pages are allowed so login sessions stay encrypted.");
    return false;
  }

  cancelPostClaimRefresh(tab);
  if (tab.id === leadTabId) {
    stopLeadFallback(tab);
    leadClaimReady = false;
  }
  tab.url = url.href;
  resetCountdownTracking(tab);
  saveTabs();
  updateTab(tab, "Opening page…");
  try {
    await tab.view.webContents.loadURL(url.href);
    return true;
  } catch (error) {
    reportLoadFailure(tab, error);
    return false;
  }
}

function stopCountdownPolling(tab) {
  if (tab.claimTimer) {
    clearInterval(tab.claimTimer);
    tab.claimTimer = null;
  }
}

function cancelPostClaimRefresh(tab) {
  if (tab.postClaimRefreshTimer) {
    clearTimeout(tab.postClaimRefreshTimer);
    tab.postClaimRefreshTimer = null;
  }
}

function startCountdownPolling(tab) {
  stopCountdownPolling(tab);
  tab.claimTimer = setInterval(() => {
    if (tab.claimedSinceGlobalRefresh && Number.isFinite(globalRefreshAt)) {
      updateCountdown(tab, `Global refresh in ${formatCountdown(globalRefreshAt)}`);
    } else if (tab.countdownEndsAt !== null && !tab.claimCycleComplete) {
      updateCountdown(tab, `Autoclaiming in ${formatCountdown(tab.countdownEndsAt)}`);
    }
    void checkCountdown(tab);
  }, COUNTDOWN_POLL_INTERVAL_MS);
}

async function clickClaimButton(tab) {
  const result = await tab.view.webContents.executeJavaScript(getClaimCheckScript());
  if (result.clicked) {
    tab.claimCycleComplete = true;
    stopCountdownPolling(tab);
    const claimedUrl = tab.url;
    updateCountdown(tab, "Claimed. Refreshing page…");
    updateTab(tab, `Clicked “${result.label}”. Refreshing shortly…`);
    tab.postClaimRefreshTimer = schedulePostClaimRefresh({
      claimedUrl,
      getCurrentUrl: () => tab.url,
      refresh: () => {
        tab.postClaimRefreshTimer = null;
        if (tab.view.webContents.isDestroyed()) {
          return;
        }

        try {
          resetCountdownTracking(tab);
          tab.claimPostRefreshPending = true;
          tab.refreshingForClaim = true;
          tab.view.webContents.reload();
        } catch (error) {
          tab.claimPostRefreshPending = false;
          updateTab(tab, `Claimed, but the page could not be refreshed: ${error.message}`);
          completeClaimBatchTab(tab, true);
        }
      },
    });
    return true;
  }

  updateTab(tab, "The claim button was not available after the page refresh.");
  return false;
}

async function checkCountdown(tab) {
  if (
    !shouldMonitorTab(tab) ||
    tab.claimCycleComplete ||
    tab.claimedSinceGlobalRefresh ||
    globalRefreshInProgress ||
    globalRefreshFailed ||
    (Number.isFinite(globalRefreshAt) && globalRefreshAt <= Date.now()) ||
    tab.countdownCheckRunning ||
    tab.view.webContents.isDestroyed() ||
    tab.view.webContents.isLoading()
  ) {
    return;
  }

  tab.countdownCheckRunning = true;
  tab.claimProbeReady = false;
  try {
    const state = await tab.view.webContents.executeJavaScript(getPageStateScript());
    if (!shouldMonitorTab(tab) || tab.view.webContents.isDestroyed()) {
      return;
    }

    if (!state.ready) {
      tab.claimProbeReady = false;
      updateTab(tab, "Waiting for the store page to finish loading…");
      return;
    }

    if (state.claimLabel) {
      if (!tab.afterExpiryRefresh) {
        if (tab.id === leadTabId) {
          clearLeadRefreshLoop();
        }
        tab.afterExpiryRefresh = true;
        tab.refreshingForClaim = true;
        tab.claimProbeReady = false;
        updateCountdown(tab, "Refreshing to check the gift…");
        updateTab(tab, "Claim button found. Refreshing before the claim check…");
        tab.view.webContents.reload();
        return;
      }

      tab.claimProbeReady = true;
      tab.claimEligible = true;
      if (tab.id === leadTabId) {
        leadClaimReady = true;
        stopLeadFallback(tab);
      }
      updateCountdown(
        tab,
        tab.id === leadTabId ? "Lead claim ready." : "Ready; waiting for lead tab…",
      );
      updateTab(
        tab,
        tab.id === leadTabId
          ? "Lead profile has a claimable ticket after refresh."
          : "Claimable ticket detected; waiting for the lead profile.",
      );
      if (tab.id === leadTabId && !tab.autoClaim) {
        tab.leadBootstrapClaimPending = true;
        void clickClaimButton(tab)
          .then((clicked) => {
            if (!clicked) {
              tab.leadBootstrapClaimPending = false;
            }
          })
          .catch((error) => {
            tab.leadBootstrapClaimPending = false;
            updateTab(tab, `Could not claim the lead profile: ${error.message}`);
          });
        return;
      }
      maybeStartClaimBatch();
      return;
    }

    if (state.countdown) {
      tab.claimProbeReady = true;
      tab.claimEligible = false;
      if (tab.id === leadTabId) {
        leadClaimReady = false;
        scheduleLeadFallback(tab);
      }
      const { seconds } = state.countdown;
      const now = Date.now();
      if (tab.countdownEndsAt === null) {
        tab.countdownEndsAt = now + seconds * 1000;
      } else if (
        tab.lastObservedCountdownSeconds !== null &&
        seconds < tab.lastObservedCountdownSeconds
      ) {
        tab.countdownEndsAt = Math.min(tab.countdownEndsAt, now + seconds * 1000);
      }
      tab.countdownSeen = true;
      tab.missingCountdownChecks = 0;
      tab.lastObservedCountdownSeconds = seconds;
      tab.afterExpiryRefresh = false;
      updateCountdown(tab, `Autoclaiming in ${formatCountdown(tab.countdownEndsAt)}`);
      updateTab(tab, "Store countdown detected.");
      maybeStartClaimBatch();
      return;
    }

    if (tab.countdownSeen) {
      tab.missingCountdownChecks += 1;
      if (tab.missingCountdownChecks < MISSING_COUNTDOWN_CONFIRMATIONS) {
        return;
      }
      tab.countdownSeen = false;
      tab.countdownEndsAt = null;
      tab.lastObservedCountdownSeconds = null;
      tab.afterExpiryRefresh = true;
      tab.refreshingForClaim = true;
      tab.claimProbeReady = false;
      updateCountdown(tab, "Countdown ended. Refreshing page…");
      updateTab(tab, "Countdown ended. Refreshing before checking the gift…");
      tab.view.webContents.reload();
      return;
    }

    tab.claimProbeReady = true;
    tab.claimEligible = false;
    if (tab.id === leadTabId) {
      leadClaimReady = false;
      scheduleLeadFallback(tab);
    }
    updateCountdown(
      tab,
      tab.afterExpiryRefresh ? "Waiting for claim button…" : "Waiting for countdown…",
    );
    updateTab(
      tab,
      tab.afterExpiryRefresh
        ? "Page refreshed. Waiting for the claim button…"
        : "Waiting for the store countdown…",
    );
    maybeStartClaimBatch();
  } catch (error) {
    tab.claimProbeReady = true;
    tab.claimEligible = false;
    if (tab.id === leadTabId) {
      scheduleLeadFallback(tab);
    }
    updateTab(tab, `Could not check the store page: ${error.message}`);
    maybeStartClaimBatch();
  } finally {
    tab.countdownCheckRunning = false;
  }
}

function setAutoClaim(tab, enabled) {
  stopCountdownPolling(tab);
  tab.autoClaim = enabled;
  resetCountdownTracking(tab);

  if (enabled) {
    if (tab.claimedSinceGlobalRefresh) {
      tab.claimProbeReady = true;
      if (tab.id === leadTabId) {
        leadClaimReady = true;
      }
      updateTab(tab, "Claimed. Waiting for the shared global refresh.");
      startCountdownPolling(tab);
      maybeStartClaimBatch();
      return;
    }
    updateTab(tab, "Auto-claim enabled. Reading the store countdown…");
    void checkCountdown(tab);
    startCountdownPolling(tab);
  } else {
    if (tab.id === leadTabId) {
      leadClaimReady = false;
      void checkCountdown(tab);
      startCountdownPolling(tab);
      return;
    }
    updateTab(tab, "Auto-claim is off.");
  }
}

function setLeadTab(id) {
  if (claimBatchActive || (id !== null && !tabs.has(id))) {
    return false;
  }
  leadTabId = id === leadTabId ? null : id;
  clearLeadRefreshLoop();
  setLeadTimerPrompt(false);
  leadClaimReady = false;
  claimBatchActive = false;
  claimBatchPendingIds.clear();
  for (const tab of tabs.values()) {
    tab.isLead = tab.id === leadTabId;
    tab.claimProbeReady = false;
    tab.claimEligible = false;
    resetCountdownTracking(tab);
    if (shouldMonitorTab(tab)) {
      void checkCountdown(tab);
      startCountdownPolling(tab);
    }
  }
  saveTabs();
  sendTabs();
  return true;
}

function createTab({
  id = randomUUID(),
  name,
  url = START_URL,
  isLead = false,
}) {
  const tabName = name || `Profile ${tabs.size + 1}`;
  const view = new WebContentsView({
    webPreferences: {
      session: session.fromPartition(`persist:raid-profile-${id}`),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const tab = {
    id,
    name: tabName,
    url,
    view,
    autoClaim: false,
    claimTimer: null,
    postClaimRefreshTimer: null,
    claimPostRefreshPending: false,
    isLead: isLead === true && leadTabId === null,
    claimProbeReady: false,
    claimEligible: false,
    claimedSinceGlobalRefresh: false,
    globalRefreshPending: false,
    countdownText: "",
    countdownSeen: false,
    missingCountdownChecks: 0,
    lastObservedCountdownSeconds: null,
    countdownEndsAt: null,
    countdownCheckRunning: false,
    afterExpiryRefresh: false,
    refreshingForClaim: false,
    claimCycleComplete: false,
    leadBootstrapClaimPending: false,
    status: "Ready. Log in to this profile.",
  };

  tabs.set(id, tab);
  if (tab.isLead && leadTabId === null) {
    leadTabId = id;
  }
  mainWindow.contentView.addChildView(view);
  view.setVisible(false);

  view.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
    if (isHttpsUrl(popupUrl)) {
      void navigateTab(tab, popupUrl);
    } else {
      updateTab(tab, "Blocked a non-HTTPS pop-up.");
    }
    return { action: "deny" };
  });

  view.webContents.on("will-navigate", (event, navigationUrl) => {
    if (!isHttpsUrl(navigationUrl)) {
      event.preventDefault();
      updateTab(tab, "Blocked a non-HTTPS navigation.");
    }
  });

  view.webContents.on("did-navigate", (_event, navigationUrl) => {
    tab.url = navigationUrl;
    if (!tab.refreshingForClaim) {
      resetCountdownTracking(tab);
      if (tab.id === leadTabId && !isLeadMonitorUrl(tab.url)) {
        stopLeadFallback(tab);
        leadClaimReady = false;
      }
    }
    saveTabs();
    updateTab(tab, "Page ready.");
  });

  view.webContents.on("did-navigate-in-page", (_event, navigationUrl) => {
    if (navigationUrl !== tab.url && !tab.claimCycleComplete) {
      resetCountdownTracking(tab);
    }
    tab.url = navigationUrl;
    if (tab.id === leadTabId && !isLeadMonitorUrl(tab.url)) {
      stopLeadFallback(tab);
      leadClaimReady = false;
    }
    saveTabs();
    sendTabs();
  });

  view.webContents.on("did-start-loading", () => updateTab(tab, "Loading page…"));
  view.webContents.on("did-finish-load", () => {
    if (tab.claimPostRefreshPending) {
      tab.claimPostRefreshPending = false;
      tab.claimedSinceGlobalRefresh = true;
      saveTabs();
      updateCountdown(tab, Number.isFinite(globalRefreshAt)
        ? `Global refresh in ${formatCountdown(globalRefreshAt)}`
        : "Claimed. Waiting for the global refresh.");
      updateTab(tab, "Claimed. Waiting for the shared global refresh.");
      finishLeadBootstrapClaim(tab);
      completeClaimBatchTab(tab, true);
      if (tab.autoClaim) {
        startCountdownPolling(tab);
      }
      return;
    }

    if (tab.globalRefreshPending) {
      completeGlobalRefreshTab(tab, true);
    }
    if (tab.id === leadTabId && shouldMonitorTab(tab)) {
      void checkCountdown(tab);
      startCountdownPolling(tab);
    }
  });
  view.webContents.on("did-stop-loading", () => {
    tab.refreshingForClaim = false;
    if (globalRefreshFailed) {
      updateTab(tab, "Global refresh failed; retrying all tabs shortly.");
    } else if (tab.claimedSinceGlobalRefresh && Number.isFinite(globalRefreshAt)) {
      updateTab(tab, "Claimed. Waiting for the shared global refresh.");
    } else {
      updateTab(tab, "Page ready.");
    }
  });
  view.webContents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame && tab.globalRefreshPending) {
      completeGlobalRefreshTab(tab, false);
    }
    if (isMainFrame && tab.claimPostRefreshPending) {
      tab.claimPostRefreshPending = false;
      tab.refreshingForClaim = false;
      updateTab(tab, `Claimed, but the post-claim refresh failed: ${description} (${code}).`);
      tab.claimedSinceGlobalRefresh = true;
      saveTabs();
      finishLeadBootstrapClaim(tab);
      completeClaimBatchTab(tab, true);
    }
    if (isMainFrame && code !== -3) {
      updateTab(tab, `Page failed to load: ${description} (${code}).`);
    }
  });

  void navigateTab(tab, url);
  return tab;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: windowSize.width,
    height: windowSize.height,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: "#111827",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "index.html"));
  mainWindow.on("resize", () => {
    sendTabs();
    if (windowSizeSaveTimer) {
      clearTimeout(windowSizeSaveTimer);
    }
    windowSizeSaveTimer = setTimeout(() => {
      windowSizeSaveTimer = null;
      saveWindowSize();
    }, 300);
  });
  mainWindow.on("close", () => {
    if (windowSizeSaveTimer) {
      clearTimeout(windowSizeSaveTimer);
      windowSizeSaveTimer = null;
    }
    saveWindowSize();
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

ipcMain.handle("tabs:list", () => Array.from(tabs.values(), publicTab));

ipcMain.handle("tabs:create", () => {
  const tab = createTab({});
  saveTabs();
  sendTabs();
  return publicTab(tab);
});

ipcMain.handle("tabs:rename", (_event, id, name) => {
  const tab = tabs.get(id);
  if (!tab) {
    return { success: false, error: "Profile not found." };
  }

  const previousName = tab.name;
  try {
    tab.name = normalizeProfileName(name);
    saveTabs();
    sendTabs();
    return { success: true };
  } catch (error) {
    tab.name = previousName;
    return { success: false, error: error.message };
  }
});

ipcMain.handle("tabs:set-lead", (_event, id) => setLeadTab(id));

ipcMain.handle("tabs:remove", async (_event, id) => {
  const tab = tabs.get(id);
  if (!tab) {
    return { error: "Profile not found." };
  }

  const options = {
    type: "warning",
    title: "Remove browser profile",
    message: `Remove "${tab.name}"?`,
    detail: "This also deletes the profile's saved login data and cannot be undone.",
    buttons: ["Remove profile", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const confirmation = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);
  if (confirmation.response !== 0) {
    return { cancelled: true };
  }

  const profileSession = tab.view.webContents.session;
  const remainingTabs = new Map(tabs);
  remainingTabs.delete(id);
  try {
    saveTabs(remainingTabs);
  } catch (error) {
    console.error("Could not save removed browser profile:", error);
    return { error: `Could not remove profile because the profile list could not be saved: ${error.message}` };
  }

  stopCountdownPolling(tab);
  cancelPostClaimRefresh(tab);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.contentView.removeChildView(tab.view);
  }
  tab.view.webContents.destroy();
  tabs.delete(id);
  if (claimBatchPendingIds.has(id)) {
    completeClaimBatchTab(tab, true);
  }
  if (id === leadTabId) {
    leadTabId = null;
    leadClaimReady = false;
    clearLeadRefreshLoop();
    setLeadTimerPrompt(false);
  }
  if (tab.globalRefreshPending) {
    completeGlobalRefreshTab(tab, true);
  }

  if (activeViewId === id) {
    activeViewId = null;
    activeViewBounds = null;
  }

  sendTabs();
  try {
    await profileSession.clearStorageData();
    return { success: true };
  } catch (error) {
    console.error("Could not clear removed profile data:", error);
    return {
      warning: `Profile removed, but its saved login data could not be fully cleared: ${error.message}`,
    };
  }
});

ipcMain.handle("tabs:navigate", async (_event, id, url) => {
  const tab = tabs.get(id);
  return tab ? navigateTab(tab, url) : false;
});

ipcMain.handle("tabs:history", (_event, id, action) => {
  const tab = tabs.get(id);
  if (!tab) {
    return false;
  }

  const contents = tab.view.webContents;
  if (action === "back" && contents.navigationHistory.canGoBack()) {
    contents.navigationHistory.goBack();
  } else if (action === "forward" && contents.navigationHistory.canGoForward()) {
    contents.navigationHistory.goForward();
  } else if (action === "reload") {
    contents.reload();
  } else {
    return false;
  }
  return true;
});

ipcMain.handle("tabs:auto-claim", (_event, id, enabled) => {
  const tab = tabs.get(id);
  if (!tab || typeof enabled !== "boolean") {
    return false;
  }
  setAutoClaim(tab, enabled);
  return true;
});

ipcMain.handle("tabs:auto-claim-all", (_event, enabled) => {
  if (typeof enabled !== "boolean" || tabs.size === 0) {
    return false;
  }
  if (enabled) {
    enableAutoClaimForAll();
  } else {
    for (const tab of tabs.values()) {
      setAutoClaim(tab, false);
    }
  }
  return true;
});

ipcMain.handle("window:debug-mode:set", (_event, enabled) => {
  if (typeof enabled !== "boolean" || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  mainWindow.setMenuBarVisibility(enabled);
  return true;
});

ipcMain.handle("settings:auto-claim-on-launch:get", () => autoClaimOnLaunch);
ipcMain.handle("settings:global-refresh:get", () => ({
  at: globalRefreshAt,
  kind: globalRefreshKind,
  refreshing: globalRefreshInProgress,
  refreshFailed: globalRefreshFailed,
  leadTimerPrompt,
  leadRefreshAt,
  leadName: tabs.get(leadTabId)?.name || null,
}));

ipcMain.handle("settings:global-refresh:step", (_event, hours, minutes, unit, step) =>
  stepManualRefreshTime(hours, minutes, unit, step),
);

ipcMain.handle("settings:auto-claim-on-launch:set", (_event, enabled) => {
  if (typeof enabled !== "boolean") {
    return false;
  }
  saveAutoClaimOnLaunch(enabled);
  return true;
});

ipcMain.handle("settings:global-refresh:set", (_event, minutes) => {
  try {
    const deadline = getManualRefreshDeadline(minutes);
    setGlobalRefresh(deadline, "manual");
    return { success: true, at: globalRefreshAt, kind: globalRefreshKind };
  } catch (error) {
    if (error instanceof RangeError) {
      return { success: false, error: error.message };
    }
    throw error;
  }
});

ipcMain.handle("settings:global-refresh:clear", () => clearGlobalRefresh());

ipcMain.on("tabs:layout", (_event, activeId, bounds) => {
  if (
    !tabs.has(activeId) ||
    !bounds ||
    !["x", "y", "width", "height"].every((key) => Number.isFinite(bounds[key])) ||
    bounds.x < 0 ||
    bounds.y < 0 ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    return;
  }

  const viewBounds = {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  };

  const layout = updateActiveTabView(
    tabs,
    activeId,
    viewBounds,
    activeViewId,
    activeViewBounds,
  );
  activeViewId = layout.activeId;
  activeViewBounds = layout.bounds;
});

app.whenReady().then(() => {
  let settingsLoadError = null;
  try {
    const settings = loadSettings();
    autoClaimOnLaunch = settings.autoClaimOnLaunch;
    globalRefreshAt = settings.globalRefreshAt;
    globalRefreshKind = settings.globalRefreshKind;
    windowSize = settings.windowSize;
    settingsLoaded = true;
  } catch (error) {
    settingsLoadError = error;
    console.error("Could not load app settings:", error);
  }
  createWindow();

  try {
    const savedTabs = loadSavedTabs();
    if (savedTabs === null) {
      createTab({});
    } else {
      for (const savedTab of savedTabs) {
        createTab(savedTab);
      }
    }
    if (autoClaimOnLaunch) {
      for (const tab of tabs.values()) {
        setAutoClaim(tab, true);
      }
    }
    const leadTab = tabs.get(leadTabId);
    if (leadTab && shouldMonitorTab(leadTab)) {
      void checkCountdown(leadTab);
      startCountdownPolling(leadTab);
    }
    scheduleGlobalRefreshTimer();
    sendTabs();
  } catch (error) {
    console.error("Could not restore saved browser profiles:", error);
    createTab({});
    notifyStartupError(`Could not restore saved browser profiles: ${error.message}`);
  }
  if (settingsLoadError) {
    notifyStartupError(`Could not load app settings: ${settingsLoadError.message}`);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

function notifyStartupError(message) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    const contents = mainWindow.webContents;
    const sendError = () => {
      if (!contents.isDestroyed()) {
        contents.send("app:error", message);
      }
    };
    if (contents.isLoading()) {
      contents.once("did-finish-load", sendError);
    } else {
      sendError();
    }
  }
}

app.on("before-quit", () => {
  if (windowSizeSaveTimer) {
    clearTimeout(windowSizeSaveTimer);
    windowSizeSaveTimer = null;
  }
  saveWindowSize();
  if (globalRefreshTimer) {
    clearTimeout(globalRefreshTimer);
    globalRefreshTimer = null;
  }
  clearLeadRefreshLoop();
  for (const tab of tabs.values()) {
    stopCountdownPolling(tab);
    cancelPostClaimRefresh(tab);
  }
  saveTabs();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
