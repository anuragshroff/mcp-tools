#!/usr/bin/env bash
# ─── J.A.R.V.I.S. — First-Time Setup ───
# One command: installs deps, builds servers, configures opencode, tests voice.
# Usage: bash jarvis.sh

set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG_DIR="${HOME}/.config/opencode"
CONFIG_FILE="${CONFIG_DIR}/opencode.jsonc"
JARVIS_CONFIG="${REPO_DIR}/jarvis-config.jsonc"
OS="$(uname -s)"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

echo -e "${CYAN}"
echo "  ╔══════════════════════════════════════════╗"
echo "  ║  J.A.R.V.I.S. — First-Time Setup        ║"
echo "  ║  Just A Rather Very Intelligent System   ║"
echo "  ╚══════════════════════════════════════════╝"
echo -e "${NC}"

# ─── Step 1: System Dependencies ───────────────────────────────

echo -e "\n${YELLOW}[1/5] System dependencies${NC}"

NEED_SUDO=0
if [ "$OS" = "Linux" ]; then
  for pkg in sox espeak; do
    if ! command -v "$pkg" &>/dev/null; then NEED_SUDO=1; fi
  done
  if [ "$NEED_SUDO" -eq 1 ]; then
    echo -e "  ${YELLOW}ℹ${NC} Some packages need sudo:"
    echo -e "  ${CYAN}  sudo apt-get install -y sox espeak${NC}"
    echo -ne "  Install now? [Y/n] "
    read -r answer
    if [[ "${answer:-y}" =~ ^[Yy] ]]; then
      sudo apt-get update -qq && sudo apt-get install -y sox espeak
      echo -e "  ${GREEN}✓${NC} Installed"
    else
      echo -e "  ${YELLOW}⚠${NC} Skipped. Run manually later."
    fi
  else
    echo -e "  ${GREEN}✓${NC} sox, espeak already installed"
  fi
elif [ "$OS" = "Darwin" ]; then
  if command -v brew &>/dev/null; then
    if ! command -v sox &>/dev/null; then
      echo -ne "  Install sox via brew? [Y/n] "
      read -r answer
      if [[ "${answer:-y}" =~ ^[Yy] ]]; then brew install sox; fi
    else
      echo -e "  ${GREEN}✓${NC} sox already installed"
    fi
  fi
fi

# ─── Step 2: Whisper (Speech-to-Text) ─────────────────────────

echo -e "\n${YELLOW}[2/5] Speech-to-text (Whisper)${NC}"

VENV_DIR="${HOME}/.jarvis-venv"
WHISPER_BIN="${HOME}/.local/bin/whisper"

install_whisper_wrapper() {
  mkdir -p ~/.local/bin
  cat > "${WHISPER_BIN}" << 'PYEOF'
#!/usr/bin/env python3
import sys, whisper, os
os.environ['PATH'] = os.environ.get('PATH', '') + ':' + os.path.expanduser('~/.jarvis-venv/bin')
model = whisper.load_model("base")
result = model.transcribe(sys.argv[1])
print(result["text"].strip())
PYEOF
  chmod +x "${WHISPER_BIN}"
  echo -e "  ${GREEN}✓${NC} Whisper wrapper created at ~/.local/bin/whisper"
}

if command -v whisper-cli &>/dev/null; then
  echo -e "  ${GREEN}✓${NC} whisper-cli already installed"
elif [ -f "${WHISPER_BIN}" ] && "${WHISPER_BIN}" --help 2>&1 | grep -q transcribe 2>/dev/null; then
  echo -e "  ${GREEN}✓${NC} whisper CLI already installed"
elif [ -f "${VENV_DIR}/bin/python" ] && "${VENV_DIR}/bin/python" -c "import whisper" 2>/dev/null; then
  echo -e "  ${GREEN}✓${NC} whisper Python package available in venv"
  install_whisper_wrapper
else
  echo -e "  ${YELLOW}ℹ${NC} Install whisper for voice transcription:"
  echo -e "  ${CYAN}  python3 -m venv ~/.jarvis-venv${NC}"
  echo -e "  ${CYAN}  ~/.jarvis-venv/bin/pip install openai-whisper${NC}"
  echo -e "  ${YELLOW}  Note: On Ubuntu, use a venv (pip3 install breaks due to PEP 668)${NC}"
  echo -ne "  Install now? (may take 2-5 min) [Y/n] "
  read -r answer
  if [[ "${answer:-y}" =~ ^[Yy] ]]; then
    python3 -m venv "${VENV_DIR}"
    "${VENV_DIR}/bin/pip" install openai-whisper 2>&1 | tail -3
    if "${VENV_DIR}/bin/python" -c "import whisper" 2>/dev/null; then
      install_whisper_wrapper
      echo -e "  ${GREEN}✓${NC} Whisper installed in venv"
    else
      echo -e "  ${YELLOW}⚠${NC} Install failed. See https://github.com/openai/whisper"
    fi
  fi
fi

# Ensure ~/.local/bin is in PATH
if [[ ":$PATH:" != *":$HOME/.local/bin:"* ]]; then
  mkdir -p ~/.local/bin
  echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc 2>/dev/null || true
  export PATH="$HOME/.local/bin:$PATH"
  echo -e "  ${GREEN}✓${NC} Added ~/.local/bin to PATH"
fi

# ─── Step 3: Build MCP Servers ─────────────────────────────────

echo -e "\n${YELLOW}[3/5] Building MCP servers...${NC}"

BUILD_FAILED=0
for dir in "${REPO_DIR}"/mcp-*/; do
  name=$(basename "$dir")
  echo -ne "  ${name}... "
  LOG=$(mktemp)
  if (cd "$dir" && npm install --silent &>"$LOG" && npm run build --silent &>"$LOG"); then
    echo -e "${GREEN}✓${NC}"
  else
    echo -e "${RED}✗${NC}"
    tail -3 "$LOG"
    BUILD_FAILED=1
  fi
  rm -f "$LOG"
done

if [ "$BUILD_FAILED" -eq 1 ]; then
  echo -e "  ${YELLOW}⚠${NC} Some builds had issues. Check the output above."
fi

# ─── Step 4: Configure OpenCode ────────────────────────────────

echo -e "\n${YELLOW}[4/5] Configuring opencode...${NC}"

mkdir -p "${CONFIG_DIR}"

# Copy JARVIS agent globally
GLOBAL_AGENTS_DIR="${HOME}/.config/opencode/agents"
mkdir -p "${GLOBAL_AGENTS_DIR}"
if [ -f "${REPO_DIR}/.opencode/agents/jarvis.md" ]; then
  cp "${REPO_DIR}/.opencode/agents/jarvis.md" "${GLOBAL_AGENTS_DIR}/jarvis.md"
  echo -e "  ${GREEN}✓${NC} JARVIS agent installed globally"
fi

# Merge MCP servers into config
if [ -f "${CONFIG_FILE}" ]; then
  ADDED=0
  for name in code-review db-schema deployment doc-planner content-writer memory-server project-planner seo-audit test-generator system voice scheduler; do
    if grep -q "\"${name}\"" "${CONFIG_FILE}" 2>/dev/null; then
      echo -e "  ${GREEN}✓${NC} ${name} already configured"
    else
      # Map name to directory path
      case "$name" in
        memory-server) dir="mcp-memory-server" ;;
        *) dir="mcp-${name}" ;;
      esac
      # Insert before the last closing brace
      ENTRY=$(cat <<ENT
    "${name}": {
      "type": "local",
      "command": ["node", "${REPO_DIR}/${dir}/dist/index.js"],
      "enabled": true
    },
ENT
)
      # Insert before last '}'
      head -n -1 "${CONFIG_FILE}" > /tmp/opencode-tmp.json
      echo "${ENTRY}" >> /tmp/opencode-tmp.json
      tail -1 "${CONFIG_FILE}" >> /tmp/opencode-tmp.json
      mv /tmp/opencode-tmp.json "${CONFIG_FILE}"
      echo -e "  ${GREEN}✓${NC} Added ${name}"
      ADDED=1
    fi
  done
  if [ "$ADDED" -eq 1 ]; then
    echo -e "  ${GREEN}✓${NC} Config updated"
  fi
else
  cp -f "${JARVIS_CONFIG}" "${CONFIG_FILE}"
  echo -e "  ${GREEN}✓${NC} Created config from template"
fi

# ─── Step 5: Test & Finalize ───────────────────────────────────

echo -e "\n${YELLOW}[5/5] Testing...${NC}"

echo -ne "  Speaker... "
if command -v espeak &>/dev/null; then
  espeak "Setup complete" -s 150 2>/dev/null && echo -e "${GREEN}✓${NC}" || echo -e "${YELLOW}⚠${NC}"
elif command -v say &>/dev/null; then
  say "Setup complete" && echo -e "${GREEN}✓${NC}" || echo -e "${YELLOW}⚠${NC}"
else
  echo -e "${YELLOW}N/A${NC}"
fi

echo -ne "  Microphone... "
if command -v rec &>/dev/null || command -v sox &>/dev/null; then
  TEST_FILE="/tmp/jarvis-test-$$.wav"
  timeout 3 rec -q -r 16000 -c 1 "$TEST_FILE" trim 0 1 2>/dev/null || \
    timeout 3 sox -q -d -r 16000 -c 1 "$TEST_FILE" trim 0 1 2>/dev/null || true
  if [ -f "$TEST_FILE" ] && [ "$(stat -c%s "$TEST_FILE" 2>/dev/null || echo 0)" -gt 1000 ]; then
    echo -e "${GREEN}✓${NC}"
    rm -f "$TEST_FILE"
  else
    echo -e "${YELLOW}⚠${NC} (mic test failed, arecord may work)"
  fi
else
  echo -e "${YELLOW}N/A${NC}"
fi

# ─── Done ──────────────────────────────────────────────────────

echo ""
echo -e "${GREEN}"
echo "  ╔══════════════════════════════════════════╗"
echo "  ║     J.A.R.V.I.S. Setup Complete!        ║"
echo "  ╚══════════════════════════════════════════╝"
echo -e "${NC}"
echo ""
echo "  ${CYAN}Start JARVIS:${NC}"
echo ""
echo "  ┌─ Text mode ─────────────────────────────┐"
echo "  │  opencode --agent jarvis                 │"
echo "  │  (or Tab to switch to JARVIS in TUI)     │"
echo "  └──────────────────────────────────────────┘"
echo ""
echo "  ┌─ Voice mode ────────────────────────────┐"
echo "  │  bash jarvis-voice-daemon.sh             │"
echo "  │                                          │"
echo "  │  Speak naturally. JARVIS will:           │"
echo "  │  🎤 Listen → ⟳ Think → 🔊 Respond     │"
echo "  │                                          │"
echo "  │  Try: 'system status'                    │"
echo "  │       'set a reminder for 10 minutes'    │"
echo "  │       'open Chrome'                      │"
echo "  │       'what's the time'                  │"
echo "  │  Stop: Ctrl+C                            │"
echo "  └──────────────────────────────────────────┘"
echo ""
echo -e "  ${YELLOW}Missing whisper?${NC} Voice will still work if whisper is installed."
echo "  Run:  pip3 install openai-whisper --user"
echo ""
