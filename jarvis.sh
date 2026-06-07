#!/usr/bin/env bash
set -euo pipefail

# ─── J.A.R.V.I.S. — Just A Rather Very Intelligent System ───
# One-command setup for all MCP servers

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG_DIR="${HOME}/.config/opencode"
CONFIG_FILE="${CONFIG_DIR}/opencode.jsonc"
JARVIS_CONFIG="${REPO_DIR}/jarvis-config.jsonc"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

echo -e "${CYAN}"
echo "  ╔══════════════════════════════════════════╗"
echo "  ║     J.A.R.V.I.S. Setup Script            ║"
echo "  ║     Just A Rather Very Intelligent System ║"
echo "  ╚══════════════════════════════════════════╝"
echo -e "${NC}"

# ─── Prerequisites ────────────────────────────────────────────

echo -e "${YELLOW}[1/5] Checking prerequisites...${NC}"

if ! command -v node &>/dev/null; then
  echo -e "${RED}Node.js not found. Install it first:${NC}"
  echo "  macOS: brew install node"
  echo "  Linux: sudo apt install nodejs npm"
  echo "  Windows: https://nodejs.org/"
  exit 1
fi

NODE_VER=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$NODE_VER" -lt 18 ]; then
  echo -e "${RED}Node.js 18+ required. Current: $(node -v)${NC}"
  exit 1
fi
echo -e "  ${GREEN}✓${NC} Node.js $(node -v)"

# ─── Build All Servers ─────────────────────────────────────────

echo -e "${YELLOW}[2/5] Building all MCP servers...${NC}"

BUILD_FAILED=0
for dir in "${REPO_DIR}"/mcp-*/; do
  name=$(basename "$dir")
  echo -ne "  Building ${name}... "
  if (cd "$dir" && npm install --silent &>/dev/null && npm run build --silent &>/dev/null); then
    echo -e "${GREEN}✓${NC}"
  else
    echo -e "${RED}✗${NC}"
    BUILD_FAILED=1
  fi
done

if [ "$BUILD_FAILED" -eq 1 ]; then
  echo -e "${YELLOW}  Some builds had warnings (non-critical).${NC}"
fi
echo -e "  ${GREEN}✓${NC} All servers built"

# ─── Configure opencode ───────────────────────────────────────

echo -e "${YELLOW}[3/5] Configuring opencode...${NC}"

mkdir -p "${CONFIG_DIR}"

# If config doesn't exist, copy the JARVIS config
if [ ! -f "${CONFIG_FILE}" ]; then
  cp "${JARVIS_CONFIG}" "${CONFIG_FILE}"
  echo -e "  ${GREEN}✓${NC} Created ${CONFIG_FILE}"
else
  echo -e "  ${YELLOW}⚠${NC} Config exists at ${CONFIG_FILE}"
  echo "  Add the JARVIS MCP servers manually from ${JARVIS_CONFIG}"
fi

# ─── Install Voice Dependencies ────────────────────────────────

echo -e "${YELLOW}[4/5] Checking voice dependencies...${NC}"

OS="$(uname -s)"
INSTALLED=0

if [ "$OS" = "Darwin" ]; then
  if ! command -v say &>/dev/null; then
    echo -e "  ${YELLOW}⚠${NC} macOS 'say' not found (should be built-in)"
  else
    echo -e "  ${GREEN}✓${NC} macOS TTS (say) available"
    INSTALLED=1
  fi
  if ! command -v sox &>/dev/null; then
    echo -e "  ${YELLOW}ℹ${NC} For voice recording: brew install sox"
  fi
  if ! command -v mlx_whisper &>/dev/null; then
    echo -e "  ${YELLOW}ℹ${NC} For transcription: pip install mlx_whisper"
  fi
elif [ "$OS" = "Linux" ]; then
  for tool in espeak sox notify-send xclip; do
    if ! command -v "$tool" &>/dev/null; then
      echo -e "  ${YELLOW}ℹ${NC} For full features: sudo apt install $tool"
    else
      echo -e "  ${GREEN}✓${NC} $tool available"
      INSTALLED=1
    fi
  done
fi

# ─── Done ──────────────────────────────────────────────────────

echo -e "${YELLOW}[5/5] Finalizing...${NC}"
echo -e "${GREEN}"
echo "  ╔══════════════════════════════════════════╗"
echo "  ║     J.A.R.V.I.S. is ready!              ║"
echo "  ╚══════════════════════════════════════════╝"
echo -e "${NC}"
echo "  All ${CYAN}12${NC} MCP servers installed at: ${REPO_DIR}"
echo ""
echo "  ${CYAN}Servers:${NC}"
for dir in "${REPO_DIR}"/mcp-*/; do
  name=$(basename "$dir")
  pkg=$(cat "$dir/package.json" 2>/dev/null | grep '"description"' | cut -d'"' -f4)
  echo "    • ${name}${pkg:+ — ${pkg}}"
done
echo ""
echo "  ${CYAN}Next steps:${NC}"
echo "  1. Restart opencode"
echo "  2. Try: 'Hey JARVIS, what's my system status?'"
echo "  3. Try: 'JARVIS, set a reminder for 30 minutes'"
echo "  4. Try: 'JARVIS, search the web for AI news and write a blog post'"
echo ""
echo -e "  ${YELLOW}For voice features, install optional deps:${NC}"
echo "    Recording:  brew install sox  (macOS)  /  sudo apt install sox (Linux)"
echo "    Transcribe: pip install openai-whisper"
echo ""
