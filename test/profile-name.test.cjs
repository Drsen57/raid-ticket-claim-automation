const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeProfileName } = require("../profile-name.cjs");

test("trims whitespace from a profile name", () => {
  assert.equal(normalizeProfileName("  Account 2  "), "Account 2");
});

test("rejects empty and overlong profile names", () => {
  assert.throws(() => normalizeProfileName("   "), /cannot be empty/);
  assert.throws(() => normalizeProfileName("a".repeat(41)), /40 characters or fewer/);
});

test("rejects non-text profile names", () => {
  assert.throws(() => normalizeProfileName(null), /must be text/);
});
