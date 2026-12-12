#!/bin/bash
# Sets up Burrow on a Mac. Safe to run again: it only adds what is missing.
set -euo pipefail
cd "$(dirname "$0")"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }
yes()  { [ "${BURROW_YES:-}" = 1 ] && return 0; local a; read -r -p "$1 [y/N] " a || a=; [[ $a =~ ^[Yy] ]]; }
good_node() { command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; }

[ "$(uname -s)" = Darwin ] || stop "Burrow only runs on a Mac."
[ "$(uname -m)" = arm64 ]  || echo "This is an Intel Mac. Burrow will run, but answers will be slow."
[ "$(($(sysctl -n hw.memsize) / 1073741824))" -ge 8 ] || stop "Burrow needs at least 8 GB of memory."
case "$PWD/" in "$HOME/Desktop/"*|"$HOME/Documents/"*|"$HOME/Downloads/"*)
  stop "macOS blocks background programs from this folder. Move it to your home folder first, for example:
  mv \"$PWD\" ~/burrow && bash ~/burrow/install.sh" ;; esac
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

# 1. Programs
need=()
good_node || need+=(node)
command -v ollama      >/dev/null || need+=(ollama)
command -v whisper-cli >/dev/null || need+=(whisper-cpp)
command -v ffmpeg      >/dev/null || need+=(ffmpeg)
if [ ${#need[@]} -gt 0 ]; then
  command -v brew >/dev/null || stop "Install Homebrew first. Copy the command from https://brew.sh, run it, then run this again."
  say "Burrow needs: ${need[*]}"
  yes "Install them with Homebrew?" || stop "Nothing was changed."
  brew install "${need[@]}"
  hash -r
  good_node || stop "An older Node is in the way. Run: brew link --overwrite node   Then run this again."
fi
[ -d "/Applications/Google Chrome.app" ] || echo "Google Chrome is missing. Burrow needs it only for using websites: https://www.google.com/chrome"

# 2. The models it thinks, sees and hears with
BURROW="node --no-warnings bin/burrow.js"
missing=$($BURROW models)
voice="${BURROW_HOME:-$HOME/.burrow}/models/ggml-base.bin"
if [ -n "$missing" ] || [ ! -f "$voice" ]; then
  say "Next are the models that run on this Mac: up to 6 GB, once."
  free=$(($(df -k "$HOME" | awk 'NR==2 {print $4}') / 1048576))
  [ -z "$missing" ] || [ "$free" -ge 9 ] || stop "You have $free GB free and need about 9. Make some room, then run this again."
  yes "Download them now?" || stop "Run this again when you are ready."
  for m in $missing; do ollama pull "$m"; done
  if [ ! -f "$voice" ]; then
    mkdir -p "$(dirname "$voice")"
    curl -fL --progress-bar -o "$voice.part" https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin && mv "$voice.part" "$voice"
  fi
fi

# 3. Keep it running, and open it
say "Starting Burrow"
$BURROW install
$BURROW open
cat <<'T'

Burrow is open in your browser. To text it from WhatsApp:
  1. On your phone: WhatsApp > Settings > Agents > Add an agent. Name it Burrow.
  2. Copy the API key it shows.
  3. In Burrow, open Connections, paste the key under WhatsApp and press Connect.
  4. Send Burrow "hi" in WhatsApp.

No Agents menu? WhatsApp has not given it to you yet. Use Telegram, on the same screen.
T
