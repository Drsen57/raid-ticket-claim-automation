function normalizeProfileName(value) {
  if (typeof value !== "string") {
    throw new TypeError("Profile name must be text.");
  }

  const name = value.trim();
  if (name.length === 0) {
    throw new Error("Profile name cannot be empty.");
  }
  if (name.length > 40) {
    throw new Error("Profile name must be 40 characters or fewer.");
  }
  return name;
}

module.exports = { normalizeProfileName };
