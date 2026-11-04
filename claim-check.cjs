function parseAvailableCountdown(text) {
  const match = text.match(
    /Available\s+in\s*:\s*((?:(\d+)\s*(?:days?|d)\s*)?(?:(\d+)\s*(?:hours?|h)\s*)?(?:(\d+)\s*(?:minutes?|mins?|m)\s*)?(?:(\d+)\s*(?:seconds?|secs?|s)\s*)?)/i,
  );
  if (!match || !/\d/.test(match[1])) {
    return null;
  }

  const days = Number(match[2] || 0);
  const hours = Number(match[3] || 0);
  const minutes = Number(match[4] || 0);
  const seconds = Number(match[5] || 0);
  return {
    seconds: days * 86400 + hours * 3600 + minutes * 60 + seconds,
    text: match[1].trim().replace(/\s+/g, " "),
  };
}

function readPageState(parseCountdown) {
  const isVisible = (element) => {
    const style = window.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      element.getClientRects().length > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) !== 0 &&
      rect.width > 0 &&
      rect.height > 0
    );
  };
  let countdown = null;
  const textCandidates = Array.from(document.querySelectorAll("body *"))
    .filter((element) => {
      const text = (element.innerText || "").trim();
      return text.length > 0 && text.length <= 160 && /Available\s+in\s*:/i.test(text);
    })
    .sort((left, right) => left.innerText.length - right.innerText.length);

  for (const element of textCandidates) {
    if (!isVisible(element)) {
      continue;
    }
    countdown = parseCountdown(element.innerText.replace(/\s+/g, " "));
    if (countdown) {
      break;
    }
  }

  const claimLabel = /^claim(?:\s+(?:now|free|your|the|reward|offer|ticket|bonus|gift))*[.!]?$/i;
  const claimButton = Array.from(
    document.querySelectorAll("button, [role='button'], a"),
  ).find((element) => {
    const label = (element.innerText || element.getAttribute("aria-label") || "")
      .trim()
      .replace(/\s+/g, " ");
    const enabled =
      !element.disabled &&
      element.getAttribute("aria-disabled") !== "true" &&
      !element.hasAttribute("disabled");
    return isVisible(element) && enabled && claimLabel.test(label);
  });

  return {
    countdown,
    claimLabel: claimButton
      ? (claimButton.innerText || claimButton.getAttribute("aria-label") || "")
          .trim()
          .replace(/\s+/g, " ")
      : null,
    ready: document.readyState === "complete",
  };
}

function clickAvailableClaimButton() {
  const claimLabel = /^claim(?:\s+(?:now|free|your|the|reward|offer|ticket|bonus|gift))*[.!]?$/i;
  const candidates = document.querySelectorAll("button, [role='button'], a");

  for (const element of candidates) {
    const label = (element.innerText || element.getAttribute("aria-label") || "")
      .trim()
      .replace(/\s+/g, " ");
    const style = window.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const visible =
      element.getClientRects().length > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) !== 0 &&
      rect.width > 0 &&
      rect.height > 0;
    const enabled =
      !element.disabled &&
      element.getAttribute("aria-disabled") !== "true" &&
      !element.hasAttribute("disabled");

    if (visible && enabled && claimLabel.test(label)) {
      element.click();
      return { clicked: true, label };
    }
  }

  return { clicked: false };
}

function getPageStateScript() {
  return `(${readPageState.toString()})(${parseAvailableCountdown.toString()})`;
}

function getClaimCheckScript() {
  return `(${clickAvailableClaimButton.toString()})()`;
}

module.exports = {
  getClaimCheckScript,
  getPageStateScript,
  parseAvailableCountdown,
};
