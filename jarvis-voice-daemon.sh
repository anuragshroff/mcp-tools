#!/usr/bin/env bash
# ─── J.A.R.V.I.S. Voice Daemon ───
# Continuously listens for speech, transcribes, queries LLM, and speaks response.
# Run: bash jarvis-voice-daemon.sh
# Stop: Ctrl+C

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TMP_DIR="${TMPDIR:-/tmp}/jarvis-voice"
OPENCODE_CMD="${OPENCODE_CMD:-opencode}"
AGENT="${AGENT:-jarvis}"
RETRY_DELAY="${RETRY_DELAY:-0.3}"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

cleanup() {
  echo -e "\n${YELLOW}JARVIS shutting down.${NC}"
  exit 0
}
trap cleanup SIGINT SIGTERM

# ─── Check deps ───

check_deps() {
  local missing=0
  for dep in sox espeak; do
    if ! command -v "$dep" &>/dev/null; then
      echo -e "${RED}✗${NC} $dep not found"
      missing=1
    fi
  done
  if ! command -v whisper &>/dev/null && ! command -v whisper-cli &>/dev/null && [ ! -f "${HOME}/.jarvis-venv/bin/python" ]; then
    echo -e "${RED}✗${NC} No whisper found."
    echo "  Run: python3 -m venv ~/.jarvis-venv && ~/.jarvis-venv/bin/pip install openai-whisper"
    missing=1
  fi
  if ! command -v "${OPENCODE_CMD}" &>/dev/null; then
    echo -e "${RED}✗${NC} opencode not found."
    missing=1
  fi
  if [ "$missing" -eq 1 ]; then exit 1; fi
  echo -e "  ${GREEN}✓${NC} all dependencies ready"
}

# ─── Record with silence detection ───

record() {
  local out="$1"
  # Lower threshold (1%) for quiet rooms, stop after 1.2s silence
  timeout 60 rec -q -r 16000 -c 1 -b 16 "${out}" silence 1 0.1 1% 1 1.2 1% 2>/dev/null || \
    timeout 60 sox -q -d -r 16000 -c 1 -b 16 "${out}" silence 1 0.1 1% 1 1.2 1% 2>/dev/null || true

  if [ -f "${out}" ]; then
    local duration
    duration=$(soxi -D "${out}" 2>/dev/null || echo 0)
    # Accept recordings between 0.3s and 60s
    awk "BEGIN{exit(!($duration > 0.3 && $duration < 60))}" 2>/dev/null && return 0 || return 1
  fi
  return 1
}

# ─── Transcribe ───

transcribe() {
  local audio="$1"
  local text=""
  local norm_audio="${audio%.wav}-norm.wav"

  # Normalize audio volume (laptop mics are often quiet)
  sox "${audio}" --norm=-1 "${norm_audio}" 2>/dev/null || cp "${audio}" "${norm_audio}"

  # Prefer venv Python directly (avoids PATH issues)
  local venv_py="${HOME}/.jarvis-venv/bin/python3"
  if [ ! -f "$venv_py" ]; then
    venv_py="${HOME}/.jarvis-venv/bin/python"
  fi

  if [ -f "$venv_py" ]; then
    text="$("$venv_py" -c "
import sys, whisper, os
os.environ['PATH'] = os.environ.get('PATH', '') + ':' + os.path.expanduser('~/.jarvis-venv/bin')
model = whisper.load_model('base')
result = model.transcribe('${norm_audio}')
print(result['text'].strip())
" 2>/dev/null || true)"
  elif command -v whisper-cli &>/dev/null; then
    text="$(whisper-cli "${norm_audio}" 2>/dev/null | tail -1 || true)"
  elif command -v whisper &>/dev/null; then
    text="$(whisper "${norm_audio}" 2>/dev/null || true)"
  fi

  rm -f "${norm_audio}"
  echo "${text}" | xargs
}

# ─── Speak ───

speak() {
  local text="$1"
  local max_len="${2:-2000}"
  local speak_text="${text:0:max_len}"
  # Escape quotes for shell
  speak_text="${speak_text//\"/\\\"}"
  espeak "${speak_text}" -s 160 2>/dev/null || true
}

# ─── Query opencode ───

query_llm() {
  local query="$1"
  "${OPENCODE_CMD}" run --agent "${AGENT}" --format json --dir "${SCRIPT_DIR}" "${query}" 2>/dev/null | python3 -c "
import sys, json
for line in sys.stdin:
    try:
        evt = json.loads(line)
        if evt.get('type') == 'text':
            text = evt.get('part', {}).get('text', '')
            if text:
                print(text, end='')
    except:
        pass
" 2>/dev/null
}

# ─── Main ───

main() {
  mkdir -p "${TMP_DIR}"

  echo ""
  echo -e "${CYAN}"
  echo "  ╔══════════════════════════════════════════╗"
  echo "  ║  J.A.R.V.I.S. Voice Interface            ║"
  echo "  ║  Listening... (Ctrl+C to stop)            ║"
  echo "  ╚══════════════════════════════════════════╝"
  echo -e "${NC}"

  local consecutive_failures=0

  while true; do
    local audio_file="${TMP_DIR}/speech-$(date +%s).wav"

    # ── Listen ──
    echo -ne "  ${CYAN}🎤${NC} Listening..."
    if record "${audio_file}"; then
      local size
      size=$(stat -c%s "${audio_file}" 2>/dev/null || echo 0)
      echo -e "\r  ${GREEN}🎤${NC} Captured ($(( size / 1024 )) KB)"
    else
      rm -f "${audio_file}"
      echo -e "\r  ${YELLOW}🎤${NC} Waiting for speech..."
      consecutive_failures=$((consecutive_failures + 1))
      [ "$consecutive_failures" -gt 10 ] && sleep 0.5
      continue
    fi

    consecutive_failures=0

    # ── Transcribe ──
    echo -ne "  ${CYAN}⟳${NC} Transcribing..."
    local query
    query="$(transcribe "${audio_file}")"
    rm -f "${audio_file}"

    if [ -z "${query}" ]; then
      echo -e "\r  ${YELLOW}🔊${NC} Didn't catch that. Try again?"
      speak "I didn't catch that. Could you repeat that?"
      continue
    fi

    echo -e "\r  ${GREEN}✓${NC} You: ${query:0:100}"

    # ── Think ──
    echo -ne "  ${CYAN}⟳${NC} Thinking..."
    local response
    response="$(query_llm "${query}")"
    if [ -z "${response}" ]; then
      response="Sorry, I couldn't process that."
    fi
    echo -e "\r  ${GREEN}✓${NC} JARVIS: ${response:0:100}"

    # ── Speak ──
    echo -ne "  ${CYAN}🔊${NC} Speaking..."
    speak "${response}"
    echo -e "\r  ${GREEN}✓${NC} Done."
  done
}

# ─── Start ───

echo ""
echo -e "${CYAN}"
echo "  ╔══════════════════════════════════════════╗"
echo "  ║     J.A.R.V.I.S. Voice System            ║"
echo "  ╚══════════════════════════════════════════╝"
echo -e "${NC}"
echo "  Checking dependencies..."
check_deps
main "$@"
