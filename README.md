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

Use **New profile** to create another isolated login. Log in separately in each profile; closing and reopening the app restores the tabs and their saved sessions. The app window size is also remembered between launches.
Double-click a profile tab to edit its name inline. Press Enter or click away to save, or Escape to cancel. Profile names are saved with the profile list.
Click a profile's star to make it the lead tab; the selection persists across restarts. When a lead tab is set, it appears first as a separate prominent profile tab, with the remaining profiles arranged in a staggered rolodex-style stack. Hover or keyboard-focus a stacked profile to bring it forward and expand it. The lead tab controls when eligible profiles may claim. Each profile shows its remaining auto-claim time beneath its name while active. Use **Enable all auto-claim** or **Disable all auto-claim** beside **New profile** to toggle every current profile at once. Select a profile and use **Delete profile** to remove it; removal asks for confirmation and deletes that profile's saved login data. Select **Enable auto-claim on launch** to have auto-claim start for all saved profiles whenever the app launches.

## Auto-claim

Auto-claim is off by default unless **Start auto-claim on launch** is selected. The profile-level toggle controls only the selected profile, while the global toggle controls every current profile. The shared **Refresh all in** timer sits in the selected-profile toolbar instead of the per-profile auto-claim toggle. Turn on **Debug Mode** in the top bar to move the timer back to the top bar, restore the per-profile auto-claim toggle, reveal **Start auto-claim on launch**, and show the native File/Edit/View/Window menu bar. When Debug Mode is off, the native menu bar is hidden. When auto-claim is enabled, it looks for the store's visible **Available in:** countdown and shows the remaining time beneath each active profile's name. A starred lead profile is monitored on the RAID store homepage or offer page even while auto-claim is off. If it has no claim button and no global timer is set, a non-blocking in-app banner says it is not claimable, reminds you to set a timer to avoid unnecessary refreshes, and shows a live `MM:SS` countdown until the lead-only refresh. The banner has no buttons and does not prevent switching profiles or using the app. If no timer is set, only the lead profile refreshes every five minutes until a claim button appears after refresh, and the banner countdown restarts at five minutes. If auto-claim was off, the lead claims that first ticket automatically, then auto-claim turns on for every profile. A user-set timer overrides the lead-only fallback loop. Once the lead is claimable, all auto-claim-enabled profiles with a visible claim button are claimed; profiles still on countdown are not waited on. After those eligible claims and their post-claim refreshes complete, a shared 24-hour timer starts unless a user-set timer is already active. When the global timer expires, every profile navigates to the RAID offer page, including profiles that have navigated elsewhere or are still on a countdown, then lead-first checks resume. Use the **Refresh all in** hour and minute controls to set a one-time all-profile refresh (`00:00` through `24:59`). While a global timer is active, those controls display its live countdown and are disabled; the button turns red and reads **Stop** to cancel it. When no timer is active, the button is green and reads **Set**. The timer deadline persists across app restarts and continues counting down while the app is closed; if it expires while the app is closed, all profiles navigate to the RAID offer page when the app is next launched. Leave the app running while auto-claim is enabled for automatic checks between refreshes.

The app does not bypass login, CAPTCHA, or other access controls. It only opens HTTPS pages. A page that requires login must be opened in its profile after signing in.

## Verify

```powershell
npm run check
```
