# MCP Tools

A collection of **MCP (Model Context Protocol)** servers for development workflows. Designed to work with any MCP host (opencode, Claude, etc.).

## What's Inside

| Server | Description | Tools |
|--------|-------------|-------|
| [mcp-code-review](./mcp-code-review) | Code review against conventions & security | `review_file`, `check_conventions`, `security_scan`, `review_changes`, `check_imports` |
| [mcp-db-schema](./mcp-db-schema) | Database schema analysis | `analyze_table`, `show_relationships`, `list_migrations`, `show_migration`, `suggest_indexes`, `diff_schemas` |
| [mcp-deployment](./mcp-deployment) | Full-stack deployment pipeline | `run_lint`, `run_types`, `run_backend_lint`, `run_tests`, `build_frontend`, `deploy_pipeline`, `smoke_test`, `rollback` |
| [mcp-doc-planner](./mcp-doc-planner) | PRD/spec analysis & project planning | `read_document`, `summarize_document`, `extract_requirements`, `create_project_plan`, `gap_analysis`, `get_next_task`, `mark_task_done`, `show_roadmap`, `list_plans` |
| [mcp-content-writer](./mcp-content-writer) | Content writing & SEO | `research_product`, `write_seo_blog`, `write_geo_content`, `write_social_media`, `write_full_campaign` |
| [mcp-memory-server](./mcp-memory-server) | Persistent TF-IDF vector memory | `store`, `search`, `get_project_status`, `list_projects`, `update_anchored_summary`, `show_anchored_summary`, `memory_stats`, `clear_project`, `clear_old`, `archive`, `move_storage` |
| [mcp-project-planner](./mcp-project-planner) | Codebase exploration & feature planning | `explore_codebase`, `generate_sitemap`, `create_feature_plan`, `list_pending_tasks`, `analyze_dependencies` |
| [mcp-seo-audit](./mcp-seo-audit) | SEO auditing | `audit_page`, `audit_sitemap`, `check_structured_data`, `analyze_headings`, `suggest_improvements`, `performance_check` |
| [mcp-test-generator](./mcp-test-generator) | PHPUnit test generation | `analyze_source`, `generate_test`, `run_test`, `list_existing_tests`, `suggest_tests_for_feature` |

---

## Prerequisites

- **Node.js** >= 18 (LTS recommended)
- **npm** (ships with Node)

## Quick Setup

### 1. Install & Build All Servers

```bash
git clone https://github.com/anuragshroff/mcp-tools.git
cd mcp-tools

# Build every server (one-liner)
for dir in mcp-*/; do
  cd "$dir" && npm install && npm run build && cd ..
done
```

### 2. Configure Your MCP Host

#### opencode (`~/.config/opencode/opencode.jsonc`)

For each server, add an entry under `mcp`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "code-review": {
      "type": "local",
      "command": ["node", "/path/to/mcp-tools/mcp-code-review/dist/index.js"],
      "enabled": true
    },
    "db-schema": {
      "type": "local",
      "command": ["node", "/path/to/mcp-tools/mcp-db-schema/dist/index.js"],
      "enabled": true
    },
    "deployment": {
      "type": "local",
      "command": ["node", "/path/to/mcp-tools/mcp-deployment/dist/index.js"],
      "enabled": true
    },
    "doc-planner": {
      "type": "local",
      "command": ["node", "/path/to/mcp-tools/mcp-doc-planner/dist/index.js"],
      "enabled": true
    },
    "content-writer": {
      "type": "local",
      "command": ["node", "/path/to/mcp-tools/mcp-content-writer/dist/index.js"],
      "enabled": true
    },
    "memory-server": {
      "type": "local",
      "command": ["node", "/path/to/mcp-tools/mcp-memory-server/dist/index.js"],
      "enabled": true
    },
    "project-planner": {
      "type": "local",
      "command": ["node", "/path/to/mcp-tools/mcp-project-planner/dist/index.js"],
      "enabled": true
    },
    "seo-audit": {
      "type": "local",
      "command": ["node", "/path/to/mcp-tools/mcp-seo-audit/dist/index.js"],
      "enabled": true
    },
    "test-generator": {
      "type": "local",
      "command": ["node", "/path/to/mcp-tools/mcp-test-generator/dist/index.js"],
      "enabled": true
    }
  }
}
```

#### Claude Desktop (`~/Library/Application Support/Claude/claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "code-review": {
      "command": "node",
      "args": ["/path/to/mcp-tools/mcp-code-review/dist/index.js"]
    },
    "db-schema": {
      "command": "node",
      "args": ["/path/to/mcp-tools/mcp-db-schema/dist/index.js"]
    },
    "deployment": {
      "command": "node",
      "args": ["/path/to/mcp-tools/mcp-deployment/dist/index.js"]
    },
    "doc-planner": {
      "command": "node",
      "args": ["/path/to/mcp-tools/mcp-doc-planner/dist/index.js"]
    },
    "content-writer": {
      "command": "node",
      "args": ["/path/to/mcp-tools/mcp-content-writer/dist/index.js"]
    },
    "memory-server": {
      "command": "node",
      "args": ["/path/to/mcp-tools/mcp-memory-server/dist/index.js"]
    },
    "project-planner": {
      "command": "node",
      "args": ["/path/to/mcp-tools/mcp-project-planner/dist/index.js"]
    },
    "seo-audit": {
      "command": "node",
      "args": ["/path/to/mcp-tools/mcp-seo-audit/dist/index.js"]
    },
    "test-generator": {
      "command": "node",
      "args": ["/path/to/mcp-tools/mcp-test-generator/dist/index.js"]
    }
  }
}
```

## OS-Specific Setup

<details>
<summary><b>macOS</b></summary>

```bash
# Clone
cd ~/Developer
git clone https://github.com/anuragshroff/mcp-tools.git

# Build all
cd mcp-tools
for dir in mcp-*/; do (cd "$dir" && npm install && npm run build); done

# Get absolute path for config
pwd  # copy this path
```

Replace `/path/to/mcp-tools/` in the config above with the output of `pwd`.

**Config locations:**
- opencode: `~/.config/opencode/opencode.jsonc`
- Claude Desktop: `~/Library/Application Support/Claude/claude_desktop_config.json`
</details>

<details>
<summary><b>Linux</b></summary>

```bash
# Clone
cd ~/Projects
git clone https://github.com/anuragshroff/mcp-tools.git

# Build all
cd mcp-tools
for dir in mcp-*/; do (cd "$dir" && npm install && npm run build); done

# Get absolute path for config
pwd  # copy this path
```

Replace `/path/to/mcp-tools/` in the config above with the output of `pwd`.

**Config locations:**
- opencode: `~/.config/opencode/opencode.jsonc`
- Claude Desktop: `~/.config/Claude/claude_desktop_config.json`
</details>

<details>
<summary><b>Windows (PowerShell)</b></summary>

```powershell
# Clone
cd C:\Projects
git clone https://github.com/anuragshroff/mcp-tools.git

# Build all
cd mcp-tools
Get-ChildItem -Directory mcp-* | ForEach-Object {
    Set-Location $_.FullName
    npm install
    npm run build
    Set-Location ..
}
```

In the JSON config, escape backslashes (`\\`) or use forward slashes:

```json
"command": ["node", "C:/Projects/mcp-tools/mcp-code-review/dist/index.js"]
```

**Config locations:**
- opencode: `%APPDATA%\opencode\config.json`
- Claude Desktop: `%APPDATA%\Claude\claude_desktop_config.json`
</details>

## Individual Server Docs

Each server has its own `src/index.ts` with self-documenting tool schemas (names, descriptions, input schemas). After adding to your MCP host, available tools appear automatically in the host's tool list.

### Environment Variables

| Server | Variable | Default | Description |
|--------|----------|---------|-------------|
| mcp-memory-server | `MCP_MEMORY_PATH` | `~/.mcp-memory` | Storage directory for memory index and changelog |
| mcp-doc-planner | `MCP_DOC_PLANNER_STATE_DIR` | `./mcp-doc-planner` | Directory for plan state files |

## Updating

```bash
cd mcp-tools
git pull
for dir in mcp-*/; do (cd "$dir" && npm install && npm run build); done
```

## License

MIT
