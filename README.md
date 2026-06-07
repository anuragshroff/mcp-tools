# J.A.R.V.I.S. — Just A Rather Very Intelligent System

A collection of **12 MCP (Model Context Protocol) servers** that transform any LLM host into a personal assistant with device control, voice interface, scheduling, code intelligence, content creation, and more.

```
  ╔══════════════════════════════════════════╗
  ║     J.A.R.V.I.S.                        ║
  ║     Just A Rather Very Intelligent System║
  ╚══════════════════════════════════════════╝
```

## Architecture

```
[You] ←→ [LLM Host (opencode/Claude)]
                │
     ┌──────────┼──────────────┐
     ▼          ▼              ▼
  ┌──────┐ ┌────────┐ ┌────────────┐
  │System│ │ Voice  │ │ Scheduler  │  ← Device Control Layer
  └──────┘ └────────┘ └────────────┘
     │          │            │
     ▼          ▼            ▼
  ┌─────────────────────────────────┐
  │  Code Intelligence Layer        │
  │  code-review · db-schema        │
  │  test-generator · project-      │
  │  planner · deployment           │
  └─────────────────────────────────┘
     │          │            │
     ▼          ▼            ▼
  ┌─────────────────────────────────┐
  │  Content & Knowledge Layer      │
  │  content-writer · seo-audit     │
  │  doc-planner · memory-server    │
  └─────────────────────────────────┘
```

## Quick Start

```bash
# Clone and run the setup script
git clone https://github.com/anuragshroff/mcp-tools.git
cd mcp-tools
bash jarvis.sh
```

That's it. The script will:
1. Check prerequisites (Node.js 18+)
2. Build all 12 MCP servers
3. Create the opencode config
4. Check voice dependencies

## All 12 Servers

### 🖥️ Device Control (NEW)

| Server | Description | Tools |
|--------|-------------|-------|
| **mcp-system** | Full device control | `system_info`, `run_command`, `open_app`, `manage_files` (list/read/write/copy/move/delete/search), `process_list`, `process_kill`, `notify`, `clipboard`, `screenshot`, `audio_control`, `battery`, `network_info`, `power_control`, `list_apps`, `keyboard_type` |
| **mcp-voice** | Voice interface | `speak` (TTS), `transcribe` (STT), `record_and_transcribe`, `list_voices`, `check_voice_tools` |
| **mcp-scheduler** | Proactive scheduling | `create_reminder`, `create_watch` (file/process/system monitors), `list_scheduled`, `cancel_scheduled`, `run_now`, `schedule_chain` |

### 💻 Code Intelligence

| Server | Description | Tools |
|--------|-------------|-------|
| **mcp-code-review** | Code review & security scanning | `review_file`, `check_conventions`, `security_scan`, `review_changes`, `check_imports` |
| **mcp-db-schema** | Database schema analysis | `analyze_table`, `show_relationships`, `list_migrations`, `show_migration`, `suggest_indexes`, `diff_schemas` |
| **mcp-deployment** | Full deployment pipeline | `run_lint`, `run_types`, `run_backend_lint`, `run_tests`, `build_frontend`, `deploy_pipeline`, `smoke_test`, `rollback` |
| **mcp-project-planner** | Codebase exploration | `explore_codebase`, `generate_sitemap`, `create_feature_plan`, `list_pending_tasks`, `analyze_dependencies` |
| **mcp-test-generator** | PHPUnit test generator | `analyze_source`, `generate_test`, `run_test`, `list_existing_tests`, `suggest_tests_for_feature` |

### 📝 Content & Knowledge

| Server | Description | Tools |
|--------|-------------|-------|
| **mcp-content-writer** | SEO content & social media | `research_product`, `write_seo_blog`, `write_geo_content`, `write_social_media`, `write_full_campaign` |
| **mcp-seo-audit** | SEO auditing | `audit_page`, `audit_sitemap`, `check_structured_data`, `analyze_headings`, `suggest_improvements`, `performance_check` |
| **mcp-doc-planner** | Spec analysis & project planning | `read_document`, `summarize_document`, `extract_requirements`, `create_project_plan`, `gap_analysis`, `get_next_task`, `mark_task_done`, `show_roadmap`, `list_plans` |
| **mcp-memory-server** | Persistent vector memory | `store`, `search`, `get_project_status`, `list_projects`, `update_anchored_summary`, `show_anchored_summary`, `memory_stats`, `clear_project`, `clear_old`, `archive`, `move_storage` |

## Example Commands

Once configured, just ask your LLM host:

### Device Control
```
"Hey, what's my system status?"
"Open Chrome and VS Code"
"Take a screenshot"
"Set volume to 50%"
"Battery status?"
"Lock my computer"
"Send me a notification in 10 minutes to take a break"
"What processes are running?"
"Copy this to clipboard: Hello world"
```

### Voice
```
"Speak this out loud: Hello, I am JARVIS"
"List available voices"
"Record audio for 5 seconds and transcribe it"
```

### Scheduling
```
"Remind me to submit the report in 2 hours"
"Watch this file for changes and notify me"
"Check if Chrome is running every 30 seconds"
"Run this backup script every day at 2am"
```

### Content
```
"Research Apple Vision Pro and write a blog post"
"Write a Twitter thread about our new product launch"
"Create geo-targeted landing pages for New York, LA, and Chicago"
"Full campaign for our new SaaS product"
```

### Development
```
"Review the changes in this project"
"Analyze the User model schema"
"Run the deployment pipeline"
"Generate tests for the PaymentController"
"Check for TODO items in the codebase"
```

## JARVIS Agent

This repo ships with a **JARVIS agent** for opencode — a primary agent with a system prompt that teaches the LLM to act like a proactive personal assistant.

```
.opencode/agents/jarvis.md    ← JARVIS personality & behavior rules
jarvis.sh                     ← One-command setup (build all + config)
jarvis-launcher.sh            ← Desktop launcher script
jarvis.desktop                ← Linux desktop entry (auto-installed)
jarvis-config.jsonc           ← MCP server config template
```

- **opencode**: Tab to switch to the JARVIS agent, or launch with `opencode --agent jarvis`
- **Other hosts**: The tools work independently. Just configure the MCP servers and use your preferred prompt.

### Desktop Launcher

```bash
# After setup, just run:
bash jarvis-launcher.sh

# Or launch directly into JARVIS agent mode:
bash jarvis-launcher.sh --agent
```

On Linux, a desktop entry is auto-installed so you can launch JARVIS from your app menu.

### 🎤 Voice Daemon — Always-On Voice Assistant

The voice daemon turns JARVIS into a true hands-free assistant. It runs in a loop:
**Listen → Transcribe → Think → Speak** — infinitely.

```bash
# One-shot
bash jarvis-voice-daemon.sh

# As a background service (Linux)
cp jarvis-voice.service ~/.config/systemd/user/
systemctl --user enable --now jarvis-voice
```

**Requirements:**
- `sox` (recording) — `sudo apt install sox` / `brew install sox`
- `espeak` (speech output) — `sudo apt install espeak`
- `whisper` (transcription) — `pip install openai-whisper`
- `opencode` (LLM brain)

The daemon uses `opencode run --agent jarvis` to process queries, so all 12 MCP servers are available by voice.

**Say things like:**
- *"What's my system status?"* → runs `system_info`
- *"Remind me to check email in 30 minutes"* → creates a reminder
- *"Open Chrome and VS Code"* → launches both apps
- *"Research AI news and summarize it"* → web search + content write
- *"Take a screenshot"* → captures the screen

**Stop the daemon:** `Ctrl+C` or `systemctl --user stop jarvis-voice`

## Manual Installation

If you prefer to set up manually instead of using `jarvis.sh`:

```bash
# Clone
git clone https://github.com/anuragshroff/mcp-tools.git
cd mcp-tools

# Build all 12 servers
for dir in mcp-*/; do
  (cd "$dir" && npm install && npm run build)
done
```

Then add the servers to your MCP host config. Use `jarvis-config.jsonc` as a reference template.

### OpenCode Config

Edit `~/.config/opencode/opencode.jsonc` and add entries following the pattern in `jarvis-config.jsonc`.

### Claude Desktop

Edit `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `~/.config/Claude/claude_desktop_config.json` (Linux).

## OS-Specific Setup

<details>
<summary><b>macOS</b></summary>

Built-in TTS (`say` command) works out of the box.
For voice recording: `brew install sox`
For transcription: `pip install mlx_whisper`
</details>

<details>
<summary><b>Linux</b></summary>

Install recommended packages:
```bash
sudo apt install espeak sox notify-send xclip xdotool
```
For transcription: `pip install openai-whisper`
</details>

<details>
<summary><b>Windows</b></summary>

PowerShell-based tools work for most features.
For voice: Windows built-in TTS via System.Speech.
For recording: Install ffmpeg.
</details>

## Environment Variables

| Server | Variable | Default | Description |
|--------|----------|---------|-------------|
| mcp-memory-server | `MCP_MEMORY_PATH` | `~/.mcp-memory` | Storage directory |
| mcp-doc-planner | `MCP_DOC_PLANNER_STATE_DIR` | `./mcp-doc-planner` | Plan state files |
| mcp-scheduler | `MCP_SCHEDULER_STATE_DIR` | `~/.mcp-scheduler` | Scheduler state |

## Updating

```bash
cd mcp-tools
git pull
bash jarvis.sh
```

## License

MIT
