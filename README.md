# Claude Usage Monitor

A Chrome extension that monitors Claude.ai usage and sends Slack notifications when usage exceeds a threshold.

[日本語版 README](README.ja.md)

## How It Works

A background alarm triggers a usage check at the configured interval. The extension fetches usage data from the Claude.ai API within an open Claude.ai tab.
It monitors the following two limits and sends a Slack notification when either exceeds the threshold:

- **5-hour limit** (`five_hour`) — short-term usage
- **7-day limit** (`seven_day`) — weekly usage

The same item will not trigger repeated notifications within the cooldown period.

## Setup

### 1. Get a Slack Incoming Webhook URL

1. Go to [Slack API](https://api.slack.com/apps)
2. Click "Create New App" → "From scratch"
3. Enable "Incoming Webhooks"
4. Click "Add New Webhook to Workspace" and select a channel
5. Copy the generated URL (`https://hooks.slack.com/services/...`)

### 2. Load the Extension in Chrome

1. Download the ZIP from this repository via "Code → Download ZIP" and extract it
2. Open `chrome://extensions/` in Chrome
3. Enable "Developer mode" in the top-right corner
4. Click "Load unpacked"
5. Select the extracted `claude-usage-monitor` folder

### 3. Open the Settings Page and Configure

1. Click **Claude Usage Monitor** from the Chrome toolbar extension icon
2. Confirm that **Claude Login Status** at the top of the page shows "Logged in"
   - If it shows "Not logged in", click the displayed link to log in to claude.ai
3. Enter the following settings and save
   - Slack Incoming Webhook URL
   - Claude Organization ID
   - Notification threshold (%)
   - Check interval (minutes)
   - Cooldown period (minutes)
4. To test, open a Claude.ai tab and click the `Check and notify now` button

## Settings Page

### Login Status

**Claude Login Status** is displayed at the top of the settings page.

- **Logged in** — claude.ai cookies are detected. The extension works normally
- **Not logged in** — No cookies found. Click the displayed link to log in to claude.ai

## Configuration Options

- `Slack Incoming Webhook URL`
  - Target channel for notifications
- `Organization ID`
  - Found in Claude's "Settings" → "Account" tab
- `Notification threshold (%)`
  - Integer from `1` to `100`. Notifications are sent when usage reaches this value
- `Check interval (minutes)`
  - Integer of `1` or more. How often to fetch usage data
- `Cooldown period (minutes)`
  - Integer of `0` or more. Suppresses re-notification for the same item (`0` disables cooldown)

## File Structure

```
claude-usage-monitor/
├── manifest.json   Extension configuration
├── options.html    Settings page
├── options.css     Settings page styles
├── options.js      Settings save/load
├── content.js      Fetches and evaluates Claude usage API (runs in claude.ai tab)
└── background.js   Periodic execution control (alarm) and Slack notification sending
```

## Notes

- Usage can only be checked while a Claude.ai tab is open
- Even with multiple tabs open, the check runs only once per configured interval
- An immediate check runs when a Claude.ai page is first opened, without waiting for the next scheduled check
- If the session expires (e.g., logged out), the API call will fail silently and retry automatically on the next check
- The notify button is available when a Claude.ai tab is open and the user is logged in
