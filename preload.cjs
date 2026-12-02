const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("browserAPI", {
  listTabs: () => ipcRenderer.invoke("tabs:list"),
  createTab: () => ipcRenderer.invoke("tabs:create"),
  renameTab: (id, name) => ipcRenderer.invoke("tabs:rename", id, name),
  setLeadTab: (id) => ipcRenderer.invoke("tabs:set-lead", id),
  removeTab: (id) => ipcRenderer.invoke("tabs:remove", id),
  getAutoClaimOnLaunch: () => ipcRenderer.invoke("settings:auto-claim-on-launch:get"),
  setAutoClaimOnLaunch: (enabled) => ipcRenderer.invoke("settings:auto-claim-on-launch:set", enabled),
  getGlobalRefresh: () => ipcRenderer.invoke("settings:global-refresh:get"),
  stepManualRefreshTime: (hours, minutes, unit, step) =>
    ipcRenderer.invoke("settings:global-refresh:step", hours, minutes, unit, step),
  setGlobalRefresh: (minutes) => ipcRenderer.invoke("settings:global-refresh:set", minutes),
  clearGlobalRefresh: () => ipcRenderer.invoke("settings:global-refresh:clear"),
  navigate: (id, url) => ipcRenderer.invoke("tabs:navigate", id, url),
  history: (id, action) => ipcRenderer.invoke("tabs:history", id, action),
  setAutoClaim: (id, enabled) => ipcRenderer.invoke("tabs:auto-claim", id, enabled),
  setAllAutoClaim: (enabled) => ipcRenderer.invoke("tabs:auto-claim-all", enabled),
  setDebugMode: (enabled) => ipcRenderer.invoke("window:debug-mode:set", enabled),
  layoutTabs: (activeId, bounds) => ipcRenderer.send("tabs:layout", activeId, bounds),
  onTabsUpdated: (callback) => {
    ipcRenderer.on("tabs:updated", (_event, tabs) => callback(tabs));
  },
  onGlobalRefreshUpdated: (callback) => {
    ipcRenderer.on("global-refresh:updated", (_event, state) => callback(state));
  },
  onAppError: (callback) => {
    ipcRenderer.on("app:error", (_event, message) => callback(message));
  },
});
