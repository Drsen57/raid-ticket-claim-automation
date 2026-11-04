const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const {
  getClaimCheckScript,
  getPageStateScript,
  parseAvailableCountdown,
} = require("../claim-check.cjs");

function mockElement(label, options = {}) {
  let clicked = false;
  const attributes = new Set(options.disabled ? ["disabled"] : []);
  const element = {
    innerText: label,
    isControl: Boolean(options.isControl),
    disabled: Boolean(options.disabled),
    style: { display: options.hidden ? "none" : "block", visibility: "visible", opacity: "1" },
    getAttribute(name) {
      if (name === "aria-label") {
        return options.ariaLabel || null;
      }
      if (name === "aria-disabled") {
        return options.ariaDisabled ? "true" : null;
      }
      return null;
    },
    hasAttribute(name) {
      return attributes.has(name);
    },
    getClientRects() {
      return options.hidden ? [] : [{}];
    },
    getBoundingClientRect() {
      return { width: options.hidden ? 0 : 100, height: options.hidden ? 0 : 30 };
    },
    click() {
      clicked = true;
    },
    wasClicked() {
      return clicked;
    },
  };
  return element;
}

function runClaimCheck(elements) {
  const context = {
    document: { querySelectorAll: () => elements },
    window: { getComputedStyle: (element) => element.style },
  };
  return vm.runInNewContext(getClaimCheckScript(), context);
}

function runPageProbe(elements) {
  const context = {
    document: {
      readyState: "complete",
      querySelectorAll: (selector) =>
        selector === "body *" ? elements : elements.filter((element) => element.isControl),
    },
    window: { getComputedStyle: (element) => element.style },
  };
  return vm.runInNewContext(getPageStateScript(), context);
}

test("parses the store countdown in hours and minutes", () => {
  assert.deepEqual(parseAvailableCountdown("Available in: 23h 56m"), {
    seconds: 23 * 60 * 60 + 56 * 60,
    text: "23h 56m",
  });
});

test("parses minute-only and zero countdowns", () => {
  assert.deepEqual(parseAvailableCountdown("Available in: 9m"), {
    seconds: 9 * 60,
    text: "9m",
  });
  assert.deepEqual(parseAvailableCountdown("Available in: 0m"), {
    seconds: 0,
    text: "0m",
  });
});

test("parses longer and second-level countdowns", () => {
  assert.deepEqual(parseAvailableCountdown("Available in: 1 day 2 hours 3 minutes 4 seconds"), {
    seconds: 93784,
    text: "1 day 2 hours 3 minutes 4 seconds",
  });
});

test("does not mistake unrelated text for a countdown", () => {
  assert.equal(parseAvailableCountdown("The gift is available now"), null);
});

test("page probe reports a visible countdown and ignores a hidden one", () => {
  const hidden = mockElement("Available in: 99h 99m", { hidden: true });
  const visible = mockElement("Available in: 23h 56m");
  const claim = mockElement("Claim free gift", { isControl: true });
  const state = runPageProbe([hidden, visible, claim]);

  assert.equal(state.countdown.seconds, 23 * 60 * 60 + 56 * 60);
  assert.equal(state.claimLabel, "Claim free gift");
  assert.equal(state.ready, true);
});

test("clicks an enabled, visible claim button", () => {
  const claim = mockElement("Claim your reward");
  const result = runClaimCheck([mockElement("Buy now"), claim]);

  assert.equal(result.clicked, true);
  assert.equal(claim.wasClicked(), true);
});

test("clicks the exact Claim free gift label", () => {
  const claim = mockElement("Claim free gift");
  const result = runClaimCheck([claim]);

  assert.equal(result.clicked, true);
  assert.equal(claim.wasClicked(), true);
});

test("does not click disabled, hidden, or non-claim buttons", () => {
  const disabled = mockElement("Claim", { disabled: true });
  const hidden = mockElement("Claim now", { hidden: true });
  const buy = mockElement("Buy now");
  const result = runClaimCheck([disabled, hidden, buy]);

  assert.equal(result.clicked, false);
  assert.equal(disabled.wasClicked(), false);
  assert.equal(hidden.wasClicked(), false);
  assert.equal(buy.wasClicked(), false);
});
