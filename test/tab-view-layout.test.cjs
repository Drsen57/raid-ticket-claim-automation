const assert = require("node:assert/strict");
const test = require("node:test");
const { updateActiveTabView } = require("../tab-view-layout.cjs");

function mockTab() {
  const calls = [];
  return {
    view: {
      setVisible(value) {
        calls.push(["visible", value]);
      },
      setBounds(value) {
        calls.push(["bounds", value]);
      },
    },
    calls,
  };
}

test("activates a profile view without detaching it", () => {
  const first = mockTab();
  const second = mockTab();
  const tabs = new Map([
    ["first", first],
    ["second", second],
  ]);
  const bounds = { x: 0, y: 120, width: 900, height: 600 };

  const layout = updateActiveTabView(tabs, "first", bounds, null, null);

  assert.deepEqual(first.calls, [["bounds", bounds], ["visible", true]]);
  assert.deepEqual(second.calls, []);
  assert.equal(layout.activeId, "first");
  assert.deepEqual(layout.bounds, bounds);
});

test("hides the previous view and shows only the newly selected profile", () => {
  const first = mockTab();
  const second = mockTab();
  const tabs = new Map([
    ["first", first],
    ["second", second],
  ]);
  const bounds = { x: 0, y: 120, width: 900, height: 600 };

  const layout = updateActiveTabView(tabs, "second", bounds, "first", bounds);

  assert.deepEqual(first.calls, [["visible", false]]);
  assert.deepEqual(second.calls, [["bounds", bounds], ["visible", true]]);
  assert.equal(layout.activeId, "second");
});

test("does not toggle or resize the already active view for unchanged layout", () => {
  const first = mockTab();
  const tabs = new Map([["first", first]]);
  const bounds = { x: 0, y: 120, width: 900, height: 600 };

  const layout = updateActiveTabView(tabs, "first", bounds, "first", bounds);

  assert.deepEqual(first.calls, []);
  assert.equal(layout.activeId, "first");
  assert.equal(layout.bounds, bounds);
});
