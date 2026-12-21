#!/usr/bin/env bash
set -euo pipefail

EXT_DIR="$(cd "$(dirname "$0")" && pwd)"
HOST_SCRIPT="$EXT_DIR/native/run_host.sh"
HOST_NAME="com.ytclipmaker.host"
EXT_ORIGIN="chrome-extension://olfboomenobbobdnbeiagonghhagndnd/"

chmod +x "$HOST_SCRIPT"

echo "================================================"
echo "  YouTube Clip Maker - Browser Extension Setup"
echo "================================================"
echo ""

if ! command -v python3 >/dev/null 2>&1; then
  echo "[!] python3 is required. Please install Python 3 first."
  exit 1
fi

if ! python3 -c "import yt_dlp" >/dev/null 2>&1; then
  echo "Installing yt-dlp..."
  python3 -m pip install --user -U "yt-dlp[default]" --quiet 2>/dev/null || \
    python3 -m pip install --user --break-system-packages -U "yt-dlp[default]" --quiet
fi

OS="$(uname -s)"
if ! command -v ffmpeg >/dev/null 2>&1; then
  if [[ "$OS" == "Darwin" ]] && command -v brew >/dev/null 2>&1; then
    echo "Installing ffmpeg via Homebrew..."
    brew install ffmpeg
  else
    echo "Note: ffmpeg was not found on PATH."
    if [[ "$OS" == "Darwin" ]]; then
      echo "  Install with Homebrew: brew install ffmpeg"
    else
      echo "  Install with your package manager (e.g. sudo apt install ffmpeg)"
    fi
  fi
fi

MANIFEST_JSON=$(cat <<EOF
{
  "name": "$HOST_NAME",
  "description": "YouTube Clip Maker fast yt-dlp + FFmpeg background helper",
  "path": "$HOST_SCRIPT",
  "type": "stdio",
  "allowed_origins": [
    "$EXT_ORIGIN"
  ]
}
EOF
)

install_host() {
  local dir="$1"
  mkdir -p "$dir"
  printf '%s\n' "$MANIFEST_JSON" > "$dir/$HOST_NAME.json"
}

if [[ "$OS" == "Darwin" ]]; then
  for browser_dir in \
    "Vivaldi" \
    "Google/Chrome" \
    "Chromium" \
    "BraveSoftware/Brave-Browser" \
    "Microsoft Edge" \
    "Arc/User Data" \
    "com.operasoftware.Opera" \
    "com.operasoftware.OperaGX"; do
    install_host "$HOME/Library/Application Support/$browser_dir/NativeMessagingHosts"
  done

  printf '%s' "$EXT_DIR" | pbcopy 2>/dev/null || true
  open -R "$EXT_DIR" 2>/dev/null || true

  # Open Extensions page in whichever Chromium browser is running (or first installed)
  opened=0
  for pair in \
    "Vivaldi|vivaldi://extensions" \
    "Brave Browser|brave://extensions" \
    "Google Chrome|chrome://extensions" \
    "Microsoft Edge|edge://extensions" \
    "Arc|arc://extensions" \
    "Opera|opera://extensions"; do
    app="${pair%%|*}"
    url="${pair##*|}"
    if pgrep -x "$app" >/dev/null 2>&1; then
      open -a "$app" "$url" 2>/dev/null && opened=1 && break || true
    fi
  done
  if [[ $opened -eq 0 ]]; then
    for pair in \
      "Vivaldi|vivaldi://extensions" \
      "Brave Browser|brave://extensions" \
      "Google Chrome|chrome://extensions" \
      "Microsoft Edge|edge://extensions" \
      "Arc|arc://extensions" \
      "Opera|opera://extensions"; do
      app="${pair%%|*}"
      url="${pair##*|}"
      if [[ -d "/Applications/$app.app" ]]; then
        open -a "$app" "$url" 2>/dev/null && break || true
      fi
    done
  fi
else
  for browser_dir in \
    "vivaldi" \
    "google-chrome" \
    "chromium" \
    "BraveSoftware/Brave-Browser" \
    "microsoft-edge" \
    "opera"; do
    install_host "$HOME/.config/$browser_dir/NativeMessagingHosts"
  done

  if command -v wl-copy >/dev/null 2>&1; then
    printf '%s' "$EXT_DIR" | wl-copy 2>/dev/null || true
  elif command -v xclip >/dev/null 2>&1; then
    printf '%s' "$EXT_DIR" | xclip -selection clipboard 2>/dev/null || true
  fi

  for pair in \
    "vivaldi|vivaldi://extensions" \
    "brave-browser|brave://extensions" \
    "google-chrome|chrome://extensions" \
    "chromium|chrome://extensions" \
    "microsoft-edge|edge://extensions" \
    "opera|opera://extensions"; do
    cmd="${pair%%|*}"
    url="${pair##*|}"
    if command -v "$cmd" >/dev/null 2>&1; then
      nohup "$cmd" "$url" >/dev/null 2>&1 &
      break
    fi
  done
fi

echo ""
echo "Setup complete! Works with Vivaldi, Chrome, Brave, Edge, Arc, Opera, and other Chromium browsers."
echo "Extension folder copied to clipboard:"
echo "  $EXT_DIR"
echo ""
echo "Final step (takes 5 seconds):"
echo "  1. Turn on Developer mode (top right on the Extensions page)."
echo "  2. Drag-and-drop this folder onto the page (or Load unpacked -> Paste)."
