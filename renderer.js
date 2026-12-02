const tabsElement = document.getElementById("tabs");
const addressInput = document.getElementById("address");
const addressForm = document.getElementById("address-form");
const statusElement = document.getElementById("status");
const autoClaimButton = document.getElementById("auto-claim");
const globalAutoClaimButton = document.getElementById("global-auto-claim");
const deleteProfileButton = document.getElementById("delete-profile");
const debugModeInput = document.getElementById("debug-mode");
const debugSettings = document.getElementById("debug-settings");
const autoClaimOnLaunchInput = document.getElementById("auto-claim-on-launch");
const globalRefreshForm = document.getElementById("global-refresh-form");
const globalRefreshHoursOutput = document.getElementById("global-refresh-hours");
const globalRefreshMinutesOutput = document.getElementById("global-refresh-minutes");
const globalRefreshToggle = document.getElementById("global-refresh-toggle");
const globalRefreshActivity = document.getElementById("global-refresh-activity");
const leadTimerPrompt = document.getElementById("lead-timer-prompt");
const leadTimerPromptMessage = document.getElementById("lead-timer-prompt-message");
const leadTimerPromptCountdown = document.getElementById("lead-timer-prompt-countdown");
const viewport = document.getElementById("browser-viewport");
const errorElement = document.getElementById("error");

let tabs = [];
let activeTabId = null;
let renderedTabKey = "";
let globalRefreshState = { at: null, kind: null };
let manualRefreshHours = 0;
let manualRefreshMinutes = 0;

function activeTab() {
  return tabs.find((tab) => tab.id === activeTabId);
}

function showError(message) {
  errorElement.textContent = message;
  errorElement.hidden = false;
}

function clearError() {
  errorElement.textContent = "";
  errorElement.hidden = true;
}

function renderGlobalRefreshStatus() {
  if (!Number.isFinite(globalRefreshState.at)) {
    globalRefreshForm.classList.remove("timer-active");
    globalRefreshToggle.textContent = "Set";
    globalRefreshToggle.classList.toggle("off", true);
    globalRefreshToggle.classList.toggle("on", false);
    globalRefreshToggle.disabled = Boolean(globalRefreshState.refreshing);
    renderManualRefreshTime();
    return;
  }
  globalRefreshForm.classList.add("timer-active");
  globalRefreshToggle.textContent = "Stop";
  globalRefreshToggle.classList.toggle("off", false);
  globalRefreshToggle.classList.toggle("on", true);
  globalRefreshToggle.disabled = Boolean(globalRefreshState.refreshing);
  renderManualRefreshTime();
}

function renderGlobalRefreshActivity() {
  const refreshing = Boolean(globalRefreshState.refreshing);
  const failed = Boolean(globalRefreshState.refreshFailed);
  globalRefreshActivity.hidden = !refreshing && !failed;
  globalRefreshActivity.classList.toggle("failed", failed);
  globalRefreshActivity.textContent = failed
    ? "Refresh incomplete. Retrying shortly."
    : "Refreshing all profiles…";
}

function renderLeadTimerPrompt() {
  const visible = Boolean(globalRefreshState.leadTimerPrompt);
  leadTimerPrompt.hidden = !visible;
  if (visible) {
    const leadName = globalRefreshState.leadName || "Lead profile";
    const refreshAt = globalRefreshState.leadRefreshAt;
    const refreshStatus = Number.isFinite(refreshAt)
      ? `Refreshing in ${formatLeadRefreshRemaining(refreshAt)}.`
      : "Refreshing now.";
    leadTimerPromptMessage.textContent =
      `${leadName} is on the RAID ticket page but is not claimable. Set a timer to avoid unnecessary refreshes.`;
    leadTimerPromptCountdown.textContent = refreshStatus;
  }
}

function formatLeadRefreshRemaining(deadline) {
  const remainingSeconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function renderManualRefreshTime() {
  if (Number.isFinite(globalRefreshState.at)) {
    const remainingMinutes = Math.max(
      0,
      Math.ceil((globalRefreshState.at - Date.now()) / 60000),
    );
    manualRefreshHours = Math.floor(remainingMinutes / 60);
    manualRefreshMinutes = remainingMinutes % 60;
  }
  globalRefreshHoursOutput.value = String(manualRefreshHours).padStart(2, "0");
  globalRefreshMinutesOutput.value = String(manualRefreshMinutes).padStart(2, "0");
  for (const button of globalRefreshForm.querySelectorAll(".refresh-time-step")) {
    button.disabled =
      Number.isFinite(globalRefreshState.at) || Boolean(globalRefreshState.refreshing);
  }
}

function renderDebugMode() {
  const debugEnabled = debugModeInput.checked;
  debugSettings.hidden = !debugEnabled;
  autoClaimButton.hidden = !debugEnabled;
  globalRefreshForm.classList.toggle("in-topbar", debugEnabled);
  const destination = debugEnabled
    ? document.querySelector(".topbar")
    : document.querySelector(".claim-controls");
  destination.insertBefore(
    globalRefreshForm,
    debugEnabled ? document.querySelector(".topbar-actions") : autoClaimButton,
  );
}

debugModeInput.addEventListener("change", async () => {
  const debugEnabled = debugModeInput.checked;
  try {
    const updated = await window.browserAPI.setDebugMode(debugEnabled);
    if (!updated) {
      throw new Error("The debug menu setting was rejected.");
    }
    renderDebugMode();
  } catch (error) {
    debugModeInput.checked = !debugEnabled;
    showError(`Could not update debug mode: ${error.message}`);
  }
});
window.browserAPI.setDebugMode(false).catch((error) => {
  showError(`Could not set the menu bar visibility: ${error.message}`);
});
renderDebugMode();

async function startInlineRename(tab, button) {
  const input = document.createElement("input");
  input.className = "tab-rename-input";
  input.type = "text";
  input.maxLength = 40;
  input.value = tab.name;
  input.setAttribute("aria-label", `Rename profile ${tab.name}`);

  let completed = false;
  const finish = async (save) => {
    if (completed) {
      return;
    }
    completed = true;

    if (!save) {
      input.replaceWith(button);
      return;
    }

    const result = await window.browserAPI.renameTab(tab.id, input.value);
    if (!result.success) {
      showError(result.error);
      input.replaceWith(button);
      return;
    }
    updateTabs(await window.browserAPI.listTabs());
  };

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      void finish(false);
    }
  });
  input.addEventListener("blur", () => void finish(true));
  button.replaceWith(input);
  input.focus();
  input.select();
}

function showRenameError(error) {
  showError(`Could not rename profile: ${error.message}`);
}

async function renameProfile(tab, button) {
  try {
    startInlineRename(tab, button);
  } catch (error) {
    showRenameError(error);
  }
}

function layoutTabs() {
  const rect = viewport.getBoundingClientRect();
  if (activeTabId) {
    window.browserAPI.layoutTabs(activeTabId, {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    });
  }
}

function render() {
  const displayTabs = [...tabs].sort((a, b) => Number(b.isLead) - Number(a.isLead));
  const hasLeadTab = displayTabs.some((tab) => tab.isLead);
  tabsElement.classList.toggle("has-lead", hasLeadTab);
  const nextTabKey = JSON.stringify(displayTabs.map((tab) => [tab.id, tab.name, tab.isLead]));
  if (nextTabKey !== renderedTabKey) {
    tabsElement.replaceChildren();
    for (const [index, tab] of displayTabs.entries()) {
      const tabItem = document.createElement("div");
      tabItem.className = "tab-item";
      tabItem.dataset.profileId = tab.id;
      tabItem.style.setProperty("--cascade-index", String(index));

      const leadButton = document.createElement("button");
      leadButton.className = "tab-lead";
      leadButton.type = "button";
      leadButton.addEventListener("click", async (event) => {
        event.stopPropagation();
        try {
          const changed = await window.browserAPI.setLeadTab(tab.id);
          if (!changed) {
            showError("Could not change the lead profile.");
          }
        } catch (error) {
          showError(`Could not change the lead profile: ${error.message}`);
        }
      });

      const button = document.createElement("button");
      button.className = "tab";
      button.type = "button";
      button.title = `${tab.name} — separate saved login`;
      const name = document.createElement("span");
      name.className = "tab-name";
      name.textContent = tab.name;
      const autoClaimStatus = document.createElement("span");
      autoClaimStatus.className = "tab-auto-claim-status";
      button.append(name, autoClaimStatus);
      button.addEventListener("click", () => {
        if (activeTabId === tab.id) {
          return;
        }
        activeTabId = tab.id;
        render();
      });
      button.addEventListener("dblclick", (event) => {
        event.preventDefault();
        renameProfile(tab, button);
      });

      tabItem.append(button, leadButton);
      tabsElement.append(tabItem);
    }
    renderedTabKey = nextTabKey;
  }
  for (const [index, tabItem] of Array.from(tabsElement.children).entries()) {
    const tab = displayTabs[index];
    const isActive = tabItem.dataset.profileId === activeTabId;
    tabItem.classList.toggle("active", isActive);
    tabItem.classList.toggle("lead", Boolean(tab?.isLead));
    const profileButton = tabItem.querySelector(".tab");
    profileButton?.classList.toggle("active", isActive);
    const leadButton = tabItem.querySelector(".tab-lead");
    if (leadButton && tab) {
      leadButton.hidden = hasLeadTab && !tab.isLead;
      leadButton.textContent = tab.isLead ? "★" : "☆";
      leadButton.title = tab.isLead ? "Remove lead-tab status" : "Set as lead tab";
      leadButton.setAttribute(
        "aria-label",
        tab.isLead ? "Remove lead-tab status" : `Set ${tab.name} as lead tab`,
      );
      leadButton.setAttribute("aria-pressed", String(Boolean(tab.isLead)));
      leadButton.classList.toggle("selected", Boolean(tab.isLead));
    }
    const autoClaimStatus = tabItem.querySelector(".tab-auto-claim-status");
    if (autoClaimStatus && tab) {
      autoClaimStatus.textContent = tab.autoClaim
        ? tab.countdownText || "Checking countdown…"
        : "Auto-claim off";
      autoClaimStatus.classList.toggle("enabled", Boolean(tab.autoClaim));
    }
  }

  const selected = activeTab();
  const hasSelection = Boolean(selected);
  if (document.activeElement !== addressInput) {
    addressInput.value = selected ? selected.url : "";
  }
  addressInput.disabled = !hasSelection;
  for (const id of ["back", "forward", "reload"]) {
    document.getElementById(id).disabled = !hasSelection;
  }
  autoClaimButton.disabled = !hasSelection;
  autoClaimButton.textContent = selected?.autoClaim ? "Disable auto-claim" : "Enable auto-claim";
  autoClaimButton.classList.toggle("enabled", Boolean(selected?.autoClaim));
  const anyAutoClaimEnabled = tabs.some((tab) => tab.autoClaim);
  globalAutoClaimButton.disabled = tabs.length === 0;
  globalAutoClaimButton.textContent = anyAutoClaimEnabled
    ? "Disable all auto-claim"
    : "Enable all auto-claim";
  globalAutoClaimButton.classList.toggle("enabled", anyAutoClaimEnabled);
  deleteProfileButton.disabled = !hasSelection;
  statusElement.textContent = selected ? selected.status : "Create a profile to get started.";

  requestAnimationFrame(layoutTabs);
}

function updateTabs(updatedTabs) {
  tabs = updatedTabs;
  if (!tabs.some((tab) => tab.id === activeTabId)) {
    activeTabId = tabs.find((tab) => tab.isLead)?.id || tabs[0]?.id || null;
  }
  render();
}

addressForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearError();
  const selected = activeTab();
  if (!selected) {
    return;
  }
  const navigated = await window.browserAPI.navigate(selected.id, addressInput.value.trim());
  if (!navigated) {
    showError("That address could not be opened. Use a valid HTTPS web address.");
  }
});

document.getElementById("new-profile").addEventListener("click", async () => {
  clearError();
  try {
    const tab = await window.browserAPI.createTab();
    activeTabId = tab.id;
    updateTabs(await window.browserAPI.listTabs());
  } catch (error) {
    showError(`Could not create profile: ${error.message}`);
  }
});

for (const [buttonId, action] of [
  ["back", "back"],
  ["forward", "forward"],
  ["reload", "reload"],
]) {
  document.getElementById(buttonId).addEventListener("click", async () => {
    const selected = activeTab();
    if (selected) {
      await window.browserAPI.history(selected.id, action);
    }
  });
}

autoClaimButton.addEventListener("click", async () => {
  const selected = activeTab();
  if (!selected) {
    return;
  }
  clearError();
  try {
    const changed = await window.browserAPI.setAutoClaim(selected.id, !selected.autoClaim);
    if (!changed) {
      showError("Could not change auto-claim for this profile.");
    }
  } catch (error) {
    showError(`Could not change auto-claim: ${error.message}`);
  }
});

globalAutoClaimButton.addEventListener("click", async () => {
  const enableAll = !tabs.some((tab) => tab.autoClaim);
  clearError();
  try {
    const changed = await window.browserAPI.setAllAutoClaim(enableAll);
    if (!changed) {
      showError("Could not change auto-claim for all profiles.");
    }
  } catch (error) {
    showError(`Could not change auto-claim for all profiles: ${error.message}`);
  }
});

deleteProfileButton.addEventListener("click", async () => {
  const selected = activeTab();
  if (!selected) {
    return;
  }
  clearError();
  try {
    const result = await window.browserAPI.removeTab(selected.id);
    if (result.warning) {
      showError(result.warning);
    } else if (result.error) {
      showError(result.error);
    }
  } catch (error) {
    showError(`Could not remove profile: ${error.message}`);
  }
});

autoClaimOnLaunchInput.addEventListener("change", async () => {
  clearError();
  try {
    const saved = await window.browserAPI.setAutoClaimOnLaunch(autoClaimOnLaunchInput.checked);
    if (!saved) {
      throw new Error("The launch setting was rejected.");
    }
  } catch (error) {
    autoClaimOnLaunchInput.checked = !autoClaimOnLaunchInput.checked;
    showError(`Could not save auto-claim launch setting: ${error.message}`);
  }
});

globalRefreshForm.addEventListener("click", async (event) => {
  const button = event.target.closest(".refresh-time-step");
  if (!button || button.disabled) {
    return;
  }

  const step = Number(button.dataset.step);
  try {
    const updatedTime = await window.browserAPI.stepManualRefreshTime(
      manualRefreshHours,
      manualRefreshMinutes,
      button.dataset.unit,
      step,
    );
    manualRefreshHours = updatedTime.hours;
    manualRefreshMinutes = updatedTime.minutes;
    renderManualRefreshTime();
  } catch (error) {
    showError(`Could not adjust the global refresh time: ${error.message}`);
  }
});

globalRefreshForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearError();
  try {
    if (Number.isFinite(globalRefreshState.at)) {
      const cleared = await window.browserAPI.clearGlobalRefresh();
      if (!cleared) {
        showError("Could not stop the global refresh timer.");
      }
      return;
    }
    const result = await window.browserAPI.setGlobalRefresh(
      `${String(manualRefreshHours).padStart(2, "0")}:${String(manualRefreshMinutes).padStart(2, "0")}`,
    );
    if (!result.success) {
      showError(result.error || "Could not set the global refresh timer.");
      return;
    }
    globalRefreshState = {
      ...globalRefreshState,
      at: result.at,
      kind: result.kind,
    };
    renderGlobalRefreshStatus();
    renderGlobalRefreshActivity();
  } catch (error) {
    showError(`Could not set the global refresh timer: ${error.message}`);
  }
});

window.browserAPI.onTabsUpdated(updateTabs);
window.browserAPI.onGlobalRefreshUpdated((state) => {
  globalRefreshState = state;
  renderGlobalRefreshStatus();
  renderGlobalRefreshActivity();
  renderLeadTimerPrompt();
});
window.browserAPI.onAppError(showError);
window.addEventListener("resize", layoutTabs);
window.setInterval(() => {
  renderGlobalRefreshStatus();
  renderLeadTimerPrompt();
}, 1000);
renderManualRefreshTime();
Promise.all([
  window.browserAPI.listTabs(),
  window.browserAPI.getAutoClaimOnLaunch(),
  window.browserAPI.getGlobalRefresh(),
])
  .then(([loadedTabs, enabledOnLaunch, refreshState]) => {
    autoClaimOnLaunchInput.checked = enabledOnLaunch;
    globalRefreshState = refreshState;
    renderGlobalRefreshStatus();
    renderGlobalRefreshActivity();
    renderLeadTimerPrompt();
    updateTabs(loadedTabs);
  })
  .catch((error) => {
    showError(`Could not load browser settings or profiles: ${error.message}`);
  });
