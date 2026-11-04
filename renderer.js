const tabsElement = document.getElementById("tabs");
const addressInput = document.getElementById("address");
const addressForm = document.getElementById("address-form");
const statusElement = document.getElementById("status");
const autoClaimButton = document.getElementById("auto-claim");
const globalAutoClaimButton = document.getElementById("global-auto-claim");
const deleteProfileButton = document.getElementById("delete-profile");
const autoClaimOnLaunchInput = document.getElementById("auto-claim-on-launch");
const viewport = document.getElementById("browser-viewport");
const errorElement = document.getElementById("error");

let tabs = [];
let activeTabId = null;
let renderedTabKey = "";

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
  const nextTabKey = JSON.stringify(tabs.map((tab) => [tab.id, tab.name]));
  if (nextTabKey !== renderedTabKey) {
    tabsElement.replaceChildren();
    for (const tab of tabs) {
      const tabItem = document.createElement("div");
      tabItem.className = "tab-item";
      tabItem.dataset.profileId = tab.id;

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

      tabItem.append(button);
      tabsElement.append(tabItem);
    }
    renderedTabKey = nextTabKey;
  }
  for (const [index, tabItem] of Array.from(tabsElement.children).entries()) {
    const tab = tabs[index];
    const isActive = tabItem.dataset.profileId === activeTabId;
    tabItem.classList.toggle("active", isActive);
    const profileButton = tabItem.querySelector(".tab");
    profileButton?.classList.toggle("active", isActive);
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
    activeTabId = tabs[0]?.id || null;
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

window.browserAPI.onTabsUpdated(updateTabs);
window.browserAPI.onAppError(showError);
window.addEventListener("resize", layoutTabs);
Promise.all([
  window.browserAPI.listTabs(),
  window.browserAPI.getAutoClaimOnLaunch(),
])
  .then(([loadedTabs, enabledOnLaunch]) => {
    autoClaimOnLaunchInput.checked = enabledOnLaunch;
    updateTabs(loadedTabs);
  })
  .catch((error) => {
    showError(`Could not load browser settings or profiles: ${error.message}`);
  });
