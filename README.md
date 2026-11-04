# RAID Ticket Browser

A Windows desktop browser that keeps a separate, persistent login session for each profile tab. It does not store passwords; each tab's cookies and site storage are kept in its own Electron session.

## Requirements

- Node.js 22.12.0 or newer
- npm

## Run

```powershell
npm install
npm start
```

Use **New profile** to create another isolated login. Log in separately in each profile; closing and reopening the app restores the tabs and their saved sessions.
Double-click a profile tab to edit its name inline. Press Enter or click away to save, or Escape to cancel. Profile names are saved with the profile list.
Each profile shows its remaining auto-claim time beneath its name while active. Use **Enable all auto-claim** or **Disable all auto-claim** beside **New profile** to toggle every current profile at once. Select a profile and use **Delete profile** to remove it; removal asks for confirmation and deletes that profile's saved login data. Select **Enable auto-claim on launch** to have auto-claim start for all saved profiles whenever the app launches.

## Auto-claim

Auto-claim is off by default unless **Start auto-claim on launch** is selected. The profile-level toggle controls only the selected profile, while the global toggle controls every current profile. When enabled, it looks for the store's visible **Available in:** countdown and shows the remaining time beneath each active profile's name. The page is checked once per second; after an observed countdown is absent for two consecutive checks, the app refreshes the page and clicks a visible, enabled claim control such as **Claim free gift**, if present. After clicking the claim control, it waits two seconds and refreshes the same page, then resumes countdown tracking if auto-claim remains enabled. If auto-claim is enabled after the countdown has already disappeared, the app refreshes once before checking for the claim control. Leave the app running on the offer page while waiting.

The app does not bypass login, CAPTCHA, or other access controls. It only opens HTTPS pages. A page that requires login must be opened in its profile after signing in.

## Verify

```powershell
npm run check
```
