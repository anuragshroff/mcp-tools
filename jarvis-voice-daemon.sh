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

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

cleanup() {
  echo -e "\n${YELLOW}JARVIS shutting down gracefully.${NC}"
  exit 0
}
trap cleanup SIGINT SIGTERM

# ─── Verify prerequisites ───

check_deps() {
  local missing=0
  for dep in sox espeak; do
    if ! command -v "$dep" &>/dev/null; then
      echo -e "${RED}✗${NC} $dep not found"
      missing=1
    fi
  done

  if ! command -v whisper &>/dev/null && ! command -v whisper-cli &>/dev/null; then
    echo -e "${RED}✗${NC} No whisper installation found. Install with: pip install openai-whisper"
    missing=1
  fi

  if ! command -v "${OPENCODE_CMD}" &>/dev/null; then
    echo -e "${RED}✗${NC} opencode not found. Install from https://opencode.ai"
    missing=1
  fi

  if [ "$missing" -eq 1 ]; then
    echo -e "\nInstall missing deps:"
    echo "  sudo apt install espeak sox"
    echo "  pip install openai-whisper"
    exit 1
  fi

  echo -e "  ${GREEN}✓${NC} sox (audio recording)"
  echo -e "  ${GREEN}✓${NC} espeak (voice output)"
  echo -e "  ${GREEN}✓${NC} whisper (speech-to-text)"
  echo -e "  ${GREEN}✓${NC} opencode (LLM brain)"
}

# ─── Transcribe using available engine ───

transcribe() {
  local audio="$1"
  local text=""

  if command -v whisper-cli &>/dev/null; then
    text="$(whisper-cli "${audio}" 2>/dev/null | tail -1 || true)"
  elif command -v whisper &>/dev/null; then
    local outdir="${TMP_DIR}/whisper_out"
    mkdir -p "${outdir}"
    whisper "${audio}" --model base --output_dir "${outdir}" 2>/dev/null
    local txtfile="${outdir}/$(basename "${audio}" .wav).txt"
    text="$(cat "${txtfile}" 2>/dev/null || true)"
  fi

  echo "${text}" | xargs
}

# ─── Main loop ───

main() {
  mkdir -p "${TMP_DIR}"

  echo ""
  echo -e "${CYAN}"
  echo "  ╔══════════════════════════════════════════╗"
  echo "  ║  J.A.R.V.I.S. Voice Interface            ║"
  echo "  ║  Listening... (Ctrl+C to stop)            ║"
  echo "  ╚══════════════════════════════════════════╝"
  echo -e "${NC}"

  local listen_pid=""

  while true; do
    # ── Listen ──
    local audio_file="${TMP_DIR}/speech-$(date +%s).wav"
    echo -ne "  ${CYAN}🎤${NC} Listening..."

    # Record with silence detection: stop after 1.5s of silence, max 60s
    timeout 60 rec -q -r 16000 -c 1 "${audio_file}" silence 1 0.1 3% 1 1.5 3% 2>/dev/null || \
      timeout 60 sox -q -d -r 16000 -c 1 "${audio_file}" silence 1 0.1 3% 1 1.5 3% 2>/dev/null || true

    if [ ! -f "${audio_file}" ] || [ "$(stat -c%s "${audio_file}" 2>/dev/null || stat -f%z "${audio_file}" 2>/dev/null || echo 0)" -lt 1000 ]; then
      rm -f "${audio_file}"
      echo -e "\r  ${YELLOW}🎤${NC} No speech detected. Listening again..."
      continue
    fi

    local size_kb=$(( $(stat -c%s "${audio_file}" 2>/dev/null || stat -f%z "${audio_file}" 2>/dev/null || echo 0) / 1024 ))
    echo -e "\r  ${GREEN}🎤${NC} Heard you! (${size_kb} KB)"

    # ── Transcribe ──
    echo -ne "  ${CYAN}⟳${NC} Transcribing..."
    local query="$(transcribe "${audio_file}")"
    rm -f "${audio_file}"

    if [ -z "${query}" ]; then
      echo -e "\r  ${YELLOW}⚠${NC} Could not transcribe that. Listening again..."
      continue
    fi
    echo -e "\r  ${GREEN}✓${NC} You said: ${query:0:120}${#query}:${query}"

    # ── Query LLM ──
    echo -ne "  ${CYAN}⟳${NC} Thinking..."
    local response
    response="$("${OPENCODE_CMD}" run --agent "${AGENT}" --format json --dir "${SCRIPT_DIR}" "${query}" 2>/dev/null | python3 -c "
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
" 2>/dev/null)" || response="I'm sorry, I couldn't process that."

    if [ -z "${response}" ]; then
      response="I'm sorry, I couldn't process that."
    fi
    echo -e "\r  ${GREEN}✓${NC} Got response"

    # ── Speak ──
    local speak_text="$(echo "${response}" | head -c 2000)"
    speak_text="${speak_text//\"/\\\"}"
    speak_text="${speak_text//\'/\\\'}"

    echo -ne "  ${CYAN}🔊${NC} Speaking..."
    espeak "${speak_text}" -s 160 2>/dev/null || true
    echo -e "\r  ${GREEN}✓${NC} Done"

    # Brief pause before next listen
    sleep 0.5
  done
}

# ─── Startup banner ───

echo ""
echo -e "${CYAN}"
echo "  ╔══════════════════════════════════════════╗"
echo "  ║     J.A.R.V.I.S. Voice System            ║"
echo "  ║     Just A Rather Very Intelligent System ║"
echo "  ╚══════════════════════════════════════════╝"
echo -e "${NC}"
echo "  Checking dependencies..."
check_deps

main "$@"
