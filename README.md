# Clicker

Visual cursor browser automation controlled locally by your AI assistant or CLI, with live **Side Panel** status, **Pause / Emergency Stop** safety controls, and a **Telegram Web K** specialized module (`clicker tg ...`).

## Structure

- `extension/` — Manifest V3 Chrome Extension (visual cursor overlay, DOM snapshot/locator, `query_dom`, batch runner, Side Panel UI, `chrome.debugger` trusted clicks/typing).
- `server/` — Zero-dependency local Node.js WebSocket & HTTP bridge (`127.0.0.1:3847`, `/api/command`, `/api/batch`).
- `telegram/` — Telegram Web K (`web.telegram.org/k/`) specialization (`telegram.js`, `watcher.js`, `UI_MAP.md`).
- `forms/` — Google Form auto-filler (`google-form.js`) driven by `config/form-profile.json`.

## Setup

1. **Start the local Clicker server:**
   ```bash
   cd /home/ulakeb/learn/clicker
   node server/server.js
   ```
2. **Load (or reload) the Chrome extension:**
   - Open `chrome://extensions` in Google Chrome.
   - Turn on **Developer mode** (top right).
   - Click **Load unpacked** and select `/home/ulakeb/learn/clicker/extension` (or click the **Reload** icon on the Clicker card after updates).
3. **Open the Clicker Side Panel:**
   - Pin **Clicker** in Chrome's toolbar and click its icon to open the Side Panel.
   - Verify the badge shows **Connected** (green).

## Telegram & Google Form Watcher Commands

```bash
./bin/clicker tg status
./bin/clicker tg open "5 kilo"
./bin/clicker tg forward-last --chat "5 kilo" --to "Saved Messages"
./bin/clicker tg send --seq 1..10 --chat "Saved Messages"
./bin/clicker tg watch-form --chat "Nebiba"
./bin/clicker form fill --no-submit
```


```bash
```
