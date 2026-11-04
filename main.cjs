const { app, BrowserWindow, WebContentsView, dialog, ipcMain, session } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { getClaimCheckScript, getPageStateScript } = require("./claim-check.cjs");
const { normalizeProfileName } = require("./profile-name.cjs");
const { updateActiveTabView } = require("./tab-view-layout.cjs");
const { schedulePostClaimRefresh } = require("./post-claim-refresh.cjs");

const START_URL = "https://store.raidshadowlegends.com/en/details/7-1000029/";
const COUNTDOWN_POLL_INTERVAL_MS = 1000;
const MISSING_COUNTDOWN_CONFIRMATIONS = 2;
const tabs = new Map();
let mainWindow;
let activeViewId = null;
let activeViewBounds = null;
let autoClaimOnLaunch = false;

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

function loadAutoClaimOnLaunch() {
  try {
    const settings = JSON.parse(fs.readFileSync(getSettingsFile(), "utf8"));
    if (typeof settings.autoClaimOnLaunch !== "boolean") {
      throw new Error("Auto-claim launch setting must be a boolean.");
    }
    return settings.autoClaimOnLaunch;
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

function saveAutoClaimOnLaunch(enabled) {
  fs.writeFileSync(
    getSettingsFile(),
    JSON.stringify({ autoClaimOnLaunch: enabled }, null, 2),
    "utf8",
  );
}

function saveTabs(profiles = tabs) {
  const saved = Array.from(profiles.values(), ({ id, name, url }) => ({ id, name, url }));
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
  };
}

function sendTabs() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("tabs:updated", Array.from(tabs.values(), publicTab));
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

function resetCountdownTracking(tab) {
  tab.countdownSeen = false;
  tab.missingCountdownChecks = 0;
  tab.lastObservedCountdownSeconds = null;
  tab.countdownEndsAt = null;
  tab.afterExpiryRefresh = false;
  tab.refreshingForClaim = false;
  tab.claimCycleComplete = false;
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
    if (tab.countdownEndsAt !== null && !tab.claimCycleComplete) {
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
          tab.refreshingForClaim = true;
          tab.view.webContents.reload();
          updateTab(tab, "Claim completed. Page refreshed; checking the next countdown.");
          if (tab.autoClaim) {
            startCountdownPolling(tab);
          }
        } catch (error) {
          updateTab(tab, `Claimed, but the page could not be refreshed: ${error.message}`);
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
    !tab.autoClaim ||
    tab.claimCycleComplete ||
    tab.countdownCheckRunning ||
    tab.view.webContents.isDestroyed() ||
    tab.view.webContents.isLoading()
  ) {
    return;
  }

  tab.countdownCheckRunning = true;
  try {
    const state = await tab.view.webContents.executeJavaScript(getPageStateScript());
    if (!tab.autoClaim || tab.view.webContents.isDestroyed()) {
      return;
    }

    if (state.countdown) {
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
      return;
    }

    if (!state.ready) {
      updateTab(tab, "Waiting for the store page to finish loading…");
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
      updateCountdown(tab, "Countdown ended. Refreshing page…");
      updateTab(tab, "Countdown ended. Refreshing before checking the gift…");
      tab.view.webContents.reload();
      return;
    }

    if (state.claimLabel) {
      if (!tab.afterExpiryRefresh) {
        tab.afterExpiryRefresh = true;
        tab.refreshingForClaim = true;
        updateCountdown(tab, "Refreshing to check the gift…");
        updateTab(tab, "No countdown found. Refreshing before checking the gift…");
        tab.view.webContents.reload();
        return;
      }

      updateCountdown(tab, "Autoclaiming now…");
      await clickClaimButton(tab);
      return;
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
  } catch (error) {
    updateTab(tab, `Could not check the store page: ${error.message}`);
  } finally {
    tab.countdownCheckRunning = false;
  }
}

function setAutoClaim(tab, enabled) {
  stopCountdownPolling(tab);
  tab.autoClaim = enabled;
  resetCountdownTracking(tab);

  if (enabled) {
    updateTab(tab, "Auto-claim enabled. Reading the store countdown…");
    void checkCountdown(tab);
    startCountdownPolling(tab);
  } else {
    updateTab(tab, "Auto-claim is off.");
  }
}

function createTab({ id = randomUUID(), name, url = START_URL }) {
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
    countdownText: "",
    countdownSeen: false,
    missingCountdownChecks: 0,
    lastObservedCountdownSeconds: null,
    countdownEndsAt: null,
    countdownCheckRunning: false,
    afterExpiryRefresh: false,
    refreshingForClaim: false,
    claimCycleComplete: false,
    status: "Ready. Log in to this profile.",
  };

  tabs.set(id, tab);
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
    }
    saveTabs();
    updateTab(tab, "Page ready.");
  });

  view.webContents.on("did-navigate-in-page", (_event, navigationUrl) => {
    if (navigationUrl !== tab.url && !tab.claimCycleComplete) {
      resetCountdownTracking(tab);
    }
    tab.url = navigationUrl;
    saveTabs();
    sendTabs();
  });

  view.webContents.on("did-start-loading", () => updateTab(tab, "Loading page…"));
  view.webContents.on("did-stop-loading", () => {
    tab.refreshingForClaim = false;
    updateTab(tab, "Page ready.");
  });
  view.webContents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) {
      updateTab(tab, `Page failed to load: ${description} (${code}).`);
    }
  });

  void navigateTab(tab, url);
  return tab;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 850,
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
  mainWindow.on("resize", sendTabs);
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
  for (const tab of tabs.values()) {
    setAutoClaim(tab, enabled);
  }
  return true;
});

ipcMain.handle("settings:auto-claim-on-launch:get", () => autoClaimOnLaunch);

ipcMain.handle("settings:auto-claim-on-launch:set", (_event, enabled) => {
  if (typeof enabled !== "boolean") {
    return false;
  }
  saveAutoClaimOnLaunch(enabled);
  autoClaimOnLaunch = enabled;
  return true;
});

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
  createWindow();
  let settingsLoadError = null;
  try {
    autoClaimOnLaunch = loadAutoClaimOnLaunch();
  } catch (error) {
    settingsLoadError = error;
    console.error("Could not load auto-claim launch setting:", error);
  }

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
    sendTabs();
  } catch (error) {
    console.error("Could not restore saved browser profiles:", error);
    createTab({});
    notifyStartupError(`Could not restore saved browser profiles: ${error.message}`);
  }
  if (settingsLoadError) {
    notifyStartupError(`Could not load auto-claim launch setting: ${settingsLoadError.message}`);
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
