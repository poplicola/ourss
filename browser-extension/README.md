# ourss Browser Extension

A Chrome browser extension that allows you to subscribe to RSS feeds with one click and add them to your ourss instance.

## Features

- 🔍 **Auto-detect RSS feeds** on any webpage
- 📡 **One-click subscription** to detected feeds
- ⚙️ **Configurable** for any ourss instance
- 🔒 **Secure** token-based authentication
- 🎯 **Simple UI** with clear feedback

## Installation

### Method 1: Manual Installation (Development)

1. Download or clone this extension directory
2. Open Chrome and go to `chrome://extensions/`
3. Enable "Developer mode" (toggle in top-right)
4. Click "Load unpacked"
5. Select the `browser-extension` folder
6. The ourss extension icon should appear in your toolbar

### Method 2: From Your ourss Instance

1. Log into your ourss instance
2. Go to Settings → Browser Extension
3. Copy your authentication token
4. Download the extension (coming soon)
5. Follow installation instructions above

## Setup

1. Click the extension icon in your toolbar
2. Click the settings/gear icon
3. Enter your ourss instance URL (e.g., `https://your-instance.com`)
4. Paste your authentication token from ourss Settings
5. Click "Test Connection" to verify
6. Click "Save Settings"

## Usage

1. Navigate to any website
2. Click the ourss extension icon
3. The extension will detect RSS/Atom feeds on the page
4. Click "Subscribe" next to any feed to add it to your ourss instance
5. You'll see a success message when subscribed

## Getting Your Auth Token

1. Open your ourss instance
2. Click your avatar → Settings
3. Scroll to "Browser Extension" section
4. Copy the authentication token
5. Paste it in the extension settings

## Troubleshooting

**No feeds detected:**
- Not all websites have RSS feeds
- Try looking for a feed icon or RSS link on the website

**Connection failed:**
- Check that your server URL is correct (include `https://`)
- Verify your auth token is correct
- Make sure your ourss instance is accessible

**Subscribe button doesn't work:**
- Check extension settings are configured correctly
- Try testing the connection in settings
- Check browser console for errors

## Development

This extension uses:
- Manifest V3 (modern Chrome extension format)
- Vanilla JavaScript (no frameworks)
- Chrome Storage API for configuration
- ourss REST API for feed operations

### Project Structure

```
browser-extension/
├── manifest.json          # Extension configuration
├── popup/                 # Extension popup UI
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
├── background/            # Background service worker
│   └── service-worker.js
├── options/               # Settings page
│   ├── options.html
│   ├── options.css
│   └── options.js
├── icons/                 # Extension icons
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── README.md
```

## Future Features

- [ ] Share article with comment
- [ ] Show unread count badge
- [ ] Context menu integration
- [ ] Keyboard shortcuts
- [ ] Firefox support
- [ ] Feed preview before subscribing

## License

Part of the ourss project
