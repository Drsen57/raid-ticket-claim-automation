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
Click a profile's star to make it the lead tab; the selection persists across restarts. The lead tab controls when eligible profiles may claim. Each profile shows its remaining auto-claim time beneath its name while active. Use **Enable all auto-claim** or **Disable all auto-claim** beside **New profile** to toggle every current profile at once. Select a profile and use **Delete profile** to remove it; removal asks for confirmation and deletes that profile's saved login data. Select **Enable auto-claim on launch** to have auto-claim start for all saved profiles whenever the app launches.

## Auto-claim

Auto-claim is off by default unless **Start auto-claim on launch** is selected. The profile-level toggle controls only the selected profile, while the global toggle controls every current profile. When enabled, it looks for the store's visible **Available in:** countdown and shows the remaining time beneath each active profile's name. A lead tab must be starred for automated claims to proceed. The page is checked once per second; after an observed countdown is absent for two consecutive checks, the app refreshes the page before checking for an enabled claim control. A persistent notice asks you to set the global timer when the lead profile is on the RAID offer page but has no claim button. If no global timer is set, the app refreshes only the lead page every five minutes until a claim button appears after refresh. A user-set timer overrides that fallback loop. Once the lead is claimable, all auto-claim-enabled profiles with a visible claim button are claimed; profiles still on countdown are not waited on. After those eligible claims and their post-claim refreshes complete, a shared 24-hour timer starts unless a user-set timer is already active. When the global timer expires, every profile refreshes together, including profiles still on a countdown, then lead-first checks resume. Use **Refresh all in** to set a one-time all-profile refresh with an `HH:MM` delay (from `00:00` through `24:59`); the hour and minute controls wrap independently when stepped up or down. The remaining time counts down beside the controls. Leave the app running while auto-claim is enabled.

The app does not bypass login, CAPTCHA, or other access controls. It only opens HTTPS pages. A page that requires login must be opened in its profile after signing in.

## Verify

```powershell
npm run check
```
