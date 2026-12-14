#!/usr/bin/env bash
# Pocket PC installer: curl -fsSL https://getpocketpc.vercel.app/install.sh | bash
set -euo pipefail

SITE="${POCKETPC_SITE:-https://getpocketpc.vercel.app}"
APP_DIR="${POCKETPC_DIR:-$HOME/.local/share/pocket-pc}"
BIN_DIR="$HOME/.local/bin"
PORT="${POCKETPC_PORT:-3847}"

cyan=$'\e[38;5;51m'; violet=$'\e[38;5;141m'; green=$'\e[38;5;84m'; red=$'\e[38;5;204m'; dim=$'\e[2m'; bold=$'\e[1m'; reset=$'\e[0m'
step() { printf '\n%s▸ %s%s\n' "$cyan$bold" "$1" "$reset"; }
ok() { printf '  %s✓%s %s\n' "$green" "$reset" "$1"; }
note() { printf '  %s%s%s\n' "$dim" "$1" "$reset"; }
fail() { printf '\n  %s✗ %s%s\n\n' "$red" "$1" "$reset"; exit 1; }

printf '\n%s  ╭───────────────────────────────────────╮\n  │  %sPocket PC%s%s · your PC, in your pocket  │\n  ╰───────────────────────────────────────╯%s\n' "$violet" "$bold$cyan" "$reset" "$violet" "$reset"

step "Checking your computer"
[[ "$(uname -s)" == "Linux" ]] || fail "Pocket PC currently supports Linux. macOS and Windows are coming soon."
command -v curl >/dev/null || fail "curl is required."
command -v tar >/dev/null || fail "tar is required."
if ! command -v node >/dev/null; then
  fail "Node.js 20+ is required. Install it with:
     curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash && nvm install 22
   then run this installer again."
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
(( NODE_MAJOR >= 20 )) || fail "Node.js 20+ is required (you have $(node -v)). Run: nvm install 22"
ok "Linux, Node $(node -v)"

step "Installing Pocket PC"
mkdir -p "$APP_DIR" "$BIN_DIR"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL "$SITE/downloads/pocket-pc-pc.tar.gz" -o "$TMP/pocket-pc.tar.gz" || fail "Could not download Pocket PC from $SITE."
tar -xzf "$TMP/pocket-pc.tar.gz" -C "$TMP"
rm -rf "$APP_DIR.new" && mv "$TMP/pocket-pc" "$APP_DIR.new"
rm -rf "$APP_DIR" && mv "$APP_DIR.new" "$APP_DIR"
ln -sf "$APP_DIR/bin/clicker" "$BIN_DIR/pocketpc"
ok "Installed to $APP_DIR"
case ":$PATH:" in *":$BIN_DIR:"*) ;; *) export PATH="$BIN_DIR:$PATH"; note "Add $BIN_DIR to your PATH to use the 'pocketpc' command everywhere." ;; esac

step "Setting up a secure tunnel (so your phone can reach this PC from anywhere)"
CLOUDFLARED="$(command -v cloudflared || true)"
if [[ -z "$CLOUDFLARED" ]]; then
  case "$(uname -m)" in
    x86_64) ARCH=amd64 ;;
    aarch64|arm64) ARCH=arm64 ;;
    armv7l) ARCH=arm ;;
    *) fail "Unsupported CPU $(uname -m) for cloudflared." ;;
  esac
  curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARCH" -o "$BIN_DIR/cloudflared"
  chmod +x "$BIN_DIR/cloudflared"
  CLOUDFLARED="$BIN_DIR/cloudflared"
fi
ok "cloudflared ready"

step "Setting up desktop control (live screen, apps, windows)"
if command -v gnome-shell >/dev/null; then
  # Live screen and typing use GNOME's own remote-desktop service; these system parts must be present.
  missing=()
  /usr/bin/python3 -c 'import gi; gi.require_version("Gst", "1.0"); from gi.repository import Gst; Gst.init(None); assert Gst.ElementFactory.find("pipewiresrc")' 2>/dev/null || missing+=("gstreamer1.0-pipewire gir1.2-gstreamer-1.0 gstreamer1.0-plugins-good")
  /usr/bin/python3 -c 'import gi; gi.require_version("Atspi", "2.0")' 2>/dev/null || missing+=("gir1.2-atspi-2.0")
  if (( ${#missing[@]} )); then
    note "For the live screen, install: sudo apt install ${missing[*]}"
  fi
  EXT_UUID="pocketpc@getpocketpc"
  EXT_DIR="$HOME/.local/share/gnome-shell/extensions/$EXT_UUID"
  rm -rf "$EXT_DIR" && mkdir -p "$(dirname "$EXT_DIR")" && cp -r "$APP_DIR/desktop/gnome-extension/$EXT_UUID" "$EXT_DIR"
  enabled="$(gsettings get org.gnome.shell enabled-extensions 2>/dev/null || echo '@as []')"
  case "$enabled" in
    *"$EXT_UUID"*) ;;
    "@as []"|"[]") gsettings set org.gnome.shell enabled-extensions "['$EXT_UUID']" ;;
    *) gsettings set org.gnome.shell enabled-extensions "${enabled%]}, '$EXT_UUID']" ;;
  esac
  gnome-extensions enable "$EXT_UUID" >/dev/null 2>&1 || true
  ok "Desktop extension installed"
  note "Log out and back in once so the window list and window pinning switch on."
else
  note "Live screen and window control need the GNOME desktop. Everything else works without it."
fi

step "Starting Pocket PC in the background"
NODE_BIN="$(command -v node)"
if [[ -z "${POCKETPC_NO_SERVICE:-}" ]] && command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; then
  UNIT_DIR="$HOME/.config/systemd/user"
  mkdir -p "$UNIT_DIR"
  cat > "$UNIT_DIR/pocket-pc-server.service" <<UNIT
[Unit]
Description=Pocket PC server
After=network-online.target

[Service]
ExecStart=$NODE_BIN $APP_DIR/server/server.js
Restart=always
RestartSec=3
Environment=PATH=$(dirname "$NODE_BIN"):$BIN_DIR:/usr/local/bin:/usr/bin:/bin
Environment=CLICKER_PORT=$PORT

[Install]
WantedBy=default.target
UNIT
  cat > "$UNIT_DIR/pocket-pc-tunnel.service" <<UNIT
[Unit]
Description=Pocket PC secure tunnel
After=network-online.target pocket-pc-server.service

[Service]
ExecStart=$CLOUDFLARED tunnel --no-autoupdate --url http://127.0.0.1:$PORT
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now pocket-pc-server.service pocket-pc-tunnel.service >/dev/null 2>&1
  systemctl --user restart pocket-pc-server.service pocket-pc-tunnel.service
  ok "Running, and starts automatically when you log in"
else
  CLICKER_PORT=$PORT nohup "$NODE_BIN" "$APP_DIR/server/server.js" >"$APP_DIR/server.log" 2>&1 &
  nohup "$CLOUDFLARED" tunnel --no-autoupdate --url "http://127.0.0.1:$PORT" >"$APP_DIR/tunnel.log" 2>&1 &
  ok "Running (systemd not found, so start it again after a reboot by re-running this installer)"
fi

step "Connecting your AI agent"
AGENT=""
for candidate in claude opencode codex gemini; do
  if command -v "$candidate" >/dev/null; then AGENT="$candidate"; break; fi
done
if [[ -n "$AGENT" ]]; then
  "$BIN_DIR/pocketpc" agent set "$AGENT" >/dev/null
  [[ "$AGENT" == "claude" ]] && "$BIN_DIR/pocketpc" mcp install claude >/dev/null 2>&1 || true
  ok "Using $AGENT (change any time: pocketpc agent set opencode)"
else
  note "No AI agent found. Install Claude Code, OpenCode, Codex or Gemini CLI, then run: pocketpc agent set claude"
fi

step "Waiting for your secure address"
URL=""
for _ in $(seq 1 40); do
  URL="$( (journalctl --user -u pocket-pc-tunnel --no-pager -o cat -n 200 2>/dev/null; cat "$APP_DIR/tunnel.log" 2>/dev/null) | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1 || true)"
  [[ -n "$URL" ]] && break
  sleep 1
done
[[ -n "$URL" ]] && ok "$URL" || note "Tunnel is still starting. Run 'pocketpc pair' in a minute."

printf '\n%s%s  Almost done! Two quick steps:%s\n' "$bold" "$violet" "$reset"
printf '\n  %s1. Phone%s  Install the app from %s%s/download%s, then scan this code:\n\n' "$bold" "$reset" "$cyan" "$SITE" "$reset"
[[ -n "$URL" ]] && "$BIN_DIR/pocketpc" pair --url "$URL" | sed 's/^/   /' || true
printf '\n  %s2. Chrome%s  Download %s%s/downloads/pocket-pc-extension.zip%s, unzip it,\n' "$bold" "$reset" "$cyan" "$SITE" "$reset"
printf '     open chrome://extensions → Developer mode → Load unpacked, then paste this key\n'
printf '     in the Pocket PC side panel:  %s%s%s\n\n' "$cyan" "$("$BIN_DIR/pocketpc" auth-key)" "$reset"
printf '  %sNeed help? %s/setup%s\n\n' "$dim" "$SITE" "$reset"
