#!/usr/bin/env bash
# ─── J.A.R.V.I.S. Desktop Launcher ───
# Usage: bash jarvis-launcher.sh              (launch opencode)
#        bash jarvis-launcher.sh --agent      (launch with JARVIS agent)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
OPENCODE_CMD="opencode"

echo "  ╔══════════════════════════════════════════╗"
echo "  ║  J.A.R.V.I.S. — Initializing Systems... ║"
echo "  ╚══════════════════════════════════════════╝"

# ─── Verify MCP servers are built ───
MISSING=0
for dir in "${SCRIPT_DIR}"/mcp-*/; do
  name=$(basename "$dir")
  if [ ! -f "${dir}dist/index.js" ]; then
    echo "  ⚠  ${name} not built — building..."
    (cd "$dir" && npm install --silent && npm run build --silent) || {
      echo "  ✗  ${name} build failed!"
      MISSING=1
    }
  fi
done

if [ "$MISSING" -eq 1 ]; then
  echo ""
  echo "  Some servers failed to build. Check the output above."
  read -rp "  Press Enter to continue anyway, or Ctrl+C to abort..."
fi

# ─── Check opencode exists ───
if ! command -v "${OPENCODE_CMD}" &>/dev/null; then
  echo "  ✗  opencode not found. Install it from https://opencode.ai"
  exit 1
fi

echo "  ✓  All systems nominal."
echo ""

# ─── Launch ───
if [ "${1:-}" = "--agent" ]; then
  echo "  Launching with JARVIS agent..."
  exec "${OPENCODE_CMD}" --agent jarvis "$@"
else
  echo "  Launching opencode (Tab to switch to JARVIS agent)..."
  exec "${OPENCODE_CMD}" "$@"
fi
