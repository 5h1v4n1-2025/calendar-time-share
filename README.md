# Calendar Time Share

<p align="center">
  <img src="icons/icon128.png" width="96" alt="Calendar Time Share logo">
</p>

Calendar Time Share is an open-source Chrome extension that turns selected calendar ranges into email-ready availability. It displays your Google Calendar events, lets you drag across free time, converts the selection across time zones, and keeps the formatted text synchronized with an open Gmail or Outlook draft.

> Tuesday, July 14, 11 AM to 2 PM PT (2 PM–5 PM ET)

The project is currently a developer preview and is not yet published in the Chrome Web Store.

## Features

- View events from all visible Google calendars in a weekly layout.
- Drag to select any duration with 15- or 30-minute snapping.
- Start a new drag inside a selected range to replace it.
- Use PT by default or choose from 18 time zones, including ET, IST, UTC, London, Dubai, Singapore, Tokyo, Sydney, and Auckland.
- Format each range in the selected time zone with ET in parentheses, or PT when ET is primary.
- Insert and update availability automatically in Gmail and Outlook drafts.
- Reopen the extension on the same draft and restore its existing selected ranges.
- Keep earlier email additions when opening a new selection session.
- Navigate weeks with the arrow buttons or a two-finger horizontal trackpad swipe.
- Use the calendar in a movable, resizable window beside the email.
- Handle daylight-saving changes using geographic IANA time zones.

## Install from source

Because Calendar Time Share reads private Google Calendar data, each source installation needs a Google OAuth client associated with its exact Chrome extension ID.

### 1. Download the project

Clone the repository:

```bash
git clone https://github.com/5h1v4n1-2025/calendar-time-share.git
```

Alternatively, use **Code → Download ZIP** on GitHub and extract it.

### 2. Load it in Chrome

1. Open `chrome://extensions/`.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select the project folder—the folder containing `manifest.json`.
5. Copy the 32-character extension ID shown on the extension card.

Keep the same project folder after setup. Moving it or loading a different copy can produce a different extension ID.

### 3. Configure Google Calendar access

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project.
3. Open **APIs & Services → Library**, find **Google Calendar API**, and enable it.
4. Open **Google Auth Platform** and configure:
   - **Branding:** app name, support email, and developer contact.
   - **Audience:** choose External for a personal Google account. While testing, add your Google account as a test user.
   - **Data Access:** add `https://www.googleapis.com/auth/calendar.readonly`.
5. Open **Google Auth Platform → Clients** and create a client.
6. Choose **Chrome Extension** as the application type.
7. Paste the extension ID copied from `chrome://extensions/` into **Application ID**.
8. Copy the generated OAuth client ID.

### 4. Connect the source code to your OAuth client

Replace the existing client ID in [`manifest.json`](manifest.json):

```json
"client_id": "YOUR_CLIENT_ID.apps.googleusercontent.com"
```

Replace the existing extension ID near the top of [`background.js`](background.js):

```js
const EXPECTED_EXTENSION_ID = "YOUR_32_CHARACTER_EXTENSION_ID";
```

Return to `chrome://extensions/` and click the reload button on Calendar Time Share.

## Use the extension

1. Open a Gmail or Outlook draft.
2. Click the Calendar Time Share toolbar icon. A separate calendar window opens and remains available while you edit the email.
3. On first use, click **Connect Google Calendar** and approve read-only access.
4. Select the display time zone and a 15- or 30-minute slot interval.
5. Drag vertically over a day to select a range. Drag as far as needed; only the start and end snap to the chosen interval.
6. Continue selecting ranges. The formatted availability is synchronized into the open draft automatically.

Additional controls:

- Swipe left over the calendar with two fingers to move to the next week; swipe right for the previous week.
- Begin a new drag inside an existing selected range to replace it.
- Remove a range with the × button in **Times to share**.
- Use **Copy** when working outside Gmail or Outlook.

The calendar displays 8 AM–8 PM in the selected time zone. Only calendars marked visible in Google Calendar are included.

## Permissions and privacy

Calendar Time Share has no developer-operated server and includes no advertising or product analytics.

| Permission | Purpose |
| --- | --- |
| `identity` | Ask Google for a Calendar access token through Chrome. |
| `storage` | Remember UI preferences and cache calendar results briefly. |
| `activeTab` | Remember the email tab from which the extension was opened. |
| `scripting` | Reconnect the email integration after an extension update or reload. |
| Google Calendar host access | Read calendar lists and events directly from Google's API. |
| Gmail and Outlook content scripts | Find the open compose editor and synchronize availability text. |

Calendar data is fetched directly from Google inside the browser. OAuth tokens are managed by Chrome. Calendar and email contents are not transmitted to the extension developer or any third party.

## Project structure

```text
calendar-time-share/
├── manifest.json       Extension configuration and permissions
├── background.js       Google OAuth, Calendar API, and window management
├── popup.html          Calendar window markup
├── popup.css           Calendar window styling
├── popup.js            Calendar rendering, selection, and formatting
├── content.js          Gmail and Outlook draft integration
└── icons/              Extension icons
```

There is no build step and no runtime package dependency. Edit the files, reload the extension at `chrome://extensions/`, and test again.

Before contributing, run the basic validation checks:

```bash
node --check background.js
node --check popup.js
node --check content.js
node -e "JSON.parse(require('fs').readFileSync('manifest.json', 'utf8'))"
```

## Troubleshooting

### Google reports a bad client ID

Confirm that the OAuth client type is **Chrome Extension**, its Application ID exactly matches the ID on `chrome://extensions/`, and `EXPECTED_EXTENSION_ID` in `background.js` matches it too.

### The account cannot authorize Calendar access

Confirm that Google Calendar API is enabled in the same Cloud project as the OAuth client. If the OAuth audience is in Testing, add the Google account as a test user.

### Times are not appearing in the email

Open a visible Gmail or Outlook draft and click the extension icon from that email tab. The extension will reconnect its content script automatically.

### Calendar events appear empty

Click **Refresh** and confirm the desired calendars are marked visible in Google Calendar.

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. For security concerns, follow [SECURITY.md](SECURITY.md).

## License

Calendar Time Share is available under the [MIT License](LICENSE).
