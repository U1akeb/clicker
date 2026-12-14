# Clicker

Visual cursor browser automation controlled locally by your AI assistant or CLI, with live **Side Panel** status, **Pause / Emergency Stop** safety controls, and a **Telegram Web K** specialized module (`clicker tg ...`).

## Structure

- `extension/` — Manifest V3 Chrome Extension (visual cursor overlay, DOM snapshot/locator, `query_dom`, batch runner, Side Panel UI, `chrome.debugger` trusted clicks/typing).
- `server/` — Zero-dependency local Node.js WebSocket & HTTP bridge (`127.0.0.1:3847`, `/api/command`, `/api/batch`).
- `telegram/` — Telegram Web K (`web.telegram.org/k/`) specialization (`telegram.js`, `watcher.js`, `UI_MAP.md`).
- `forms/` — Google Form auto-filler (`google-form.js`) driven by `config/form-profile.json` (copy it from `config/form-profile.example.json`).
- `bin/clicker` — Local CLI client (`status`, `tabs`, `snapshot`, `query`, `read`, `hover`, `click`, `type`, `select`, `key`, `scroll`, `batch`, `screenshot`, `demo`, `detach`, `tg`, `form`).

## Setup

1. **Start the Clicker server** (it creates your secret key on first run, stored in `~/.clicker/`):
   ```bash
   npm start
   ```
2. **Load the Chrome extension:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `extension/` folder.
3. **Connect the extension:** run `./bin/clicker auth-key`, then paste the key into the Clicker side panel under **Settings → Clicker key** and click **Save**. The badge turns green (**Connected**).
4. **Choose your agent** (the AI that handles messages from the phone app):
   ```bash
   ./bin/clicker agent                 # shows which agents are installed
   ./bin/clicker agent set claude      # or: opencode, codex, gemini, antigravity
   ./bin/clicker agent set command -- my-agent --prompt {prompt}   # any other CLI agent
   ```
5. **Connect the phone app:** run `./bin/clicker remote-info` and enter the address + key in the app's settings.

### Security
- Every request needs the key, including requests made from the PC itself. Web pages can't talk to the server.
- The server only listens on `127.0.0.1`. Reach it from your phone through Tailscale or a Cloudflare tunnel.
- Rotate the key any time with `./bin/clicker auth-key --rotate` (then restart the server and update the extension and phone app).

## Telegram & Google Form Watcher Commands

```bash
./bin/clicker tg status
./bin/clicker tg open "5 kilo"
./bin/clicker tg forward-last --chat "5 kilo" --to "Saved Messages"
./bin/clicker tg send --seq 1..10 --chat "Saved Messages"
./bin/clicker tg watch-form --chat "Nebiba"
./bin/clicker form fill --no-submit
```
