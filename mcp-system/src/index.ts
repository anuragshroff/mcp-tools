#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { execSync, spawn } from "child_process";
import { existsSync, readFileSync, writeFileSync, readdirSync, statSync, unlinkSync, mkdirSync, renameSync, appendFileSync, copyFileSync } from "fs";
import { join, resolve, extname, basename } from "path";
import { homedir, hostname, platform, arch, totalmem, freemem, cpus, uptime, networkInterfaces, userInfo, type } from "os";

const tools: Tool[] = [
  {
    name: "system_info",
    description: "Get detailed system information — OS, CPU, memory, disk, network, uptime.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "run_command",
    description: "Execute a shell command safely with timeout and output capture.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Command to execute" },
        timeout: { type: "number", description: "Timeout in ms (default: 15000)" },
        workdir: { type: "string", description: "Working directory (default: home)" },
      },
      required: ["command"],
    },
  },
  {
    name: "open_app",
    description: "Launch an application or open a file/URL with the default handler.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "App name, file path, or URL to open" },
      },
      required: ["target"],
    },
  },
  {
    name: "manage_files",
    description: "File operations — list, read, write, copy, move, delete, search.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "read", "write", "copy", "move", "delete", "search", "mkdir", "info"],
          description: "File operation to perform",
        },
        path: { type: "string", description: "Target file/directory path" },
        dest: { type: "string", description: "Destination path (for copy/move)" },
        content: { type: "string", description: "Content to write (for write action)" },
        pattern: { type: "string", description: "Search pattern (for search action)" },
        recursive: { type: "boolean", description: "Recursive (for list/delete). Default: false" },
      },
      required: ["action", "path"],
    },
  },
  {
    name: "process_list",
    description: "List running processes with CPU/memory usage. Optionally filter by name.",
    inputSchema: {
      type: "object",
      properties: {
        filter: { type: "string", description: "Optional: filter by process name" },
        limit: { type: "number", description: "Max results. Default: 30" },
      },
      required: [],
    },
  },
  {
    name: "process_kill",
    description: "Kill a process by PID or name.",
    inputSchema: {
      type: "object",
      properties: {
        pid: { type: "number", description: "Process ID to kill" },
        name: { type: "string", description: "Process name to kill (kills all matching)" },
        signal: { type: "string", description: "Signal to send (default: SIGTERM). Options: SIGTERM, SIGKILL, SIGINT" },
      },
      required: [],
    },
  },
  {
    name: "notify",
    description: "Send a desktop notification.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Notification title" },
        message: { type: "string", description: "Notification body" },
        urgency: { type: "string", enum: ["low", "normal", "critical"], description: "Urgency level (Linux only). Default: normal" },
      },
      required: ["title", "message"],
    },
  },
  {
    name: "clipboard",
    description: "Read from or write to the system clipboard.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["read", "write"], description: "Read or write clipboard" },
        text: { type: "string", description: "Text to write (required for write action)" },
      },
      required: ["action"],
    },
  },
  {
    name: "screenshot",
    description: "Take a screenshot and return as base64 or save to file.",
    inputSchema: {
      type: "object",
      properties: {
        output: { type: "string", description: "Save path (optional — defaults to temp file)" },
        delay: { type: "number", description: "Delay in ms before capture. Default: 500" },
      },
      required: [],
    },
  },
  {
    name: "audio_control",
    description: "Control system audio — set volume, mute/unmute, list devices.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["get_volume", "set_volume", "mute", "unmute", "toggle_mute", "list_devices"],
          description: "Audio control action",
        },
        value: { type: "number", description: "Volume level 0-100 (for set_volume)" },
      },
      required: ["action"],
    },
  },
  {
    name: "battery",
    description: "Get battery status — percentage, charging state, time remaining.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "network_info",
    description: "Get network interfaces, IP addresses, connection status.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "power_control",
    description: "Shutdown, restart, or sleep the system.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["shutdown", "restart", "sleep", "lock"], description: "Power action" },
        force: { type: "boolean", description: "Force action without confirmation. Default: false" },
      },
      required: ["action"],
    },
  },
  {
    name: "list_apps",
    description: "List installed applications on the system.",
    inputSchema: {
      type: "object",
      properties: {
        filter: { type: "string", description: "Optional: filter apps by name" },
        limit: { type: "number", description: "Max results. Default: 50" },
      },
      required: [],
    },
  },
  {
    name: "keyboard_type",
    description: "Type text as if from a keyboard (uses xdotool on Linux, osascript on macOS).",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text to type" },
      },
      required: ["text"],
    },
  },
];

const server = new Server(
  { name: "mcp-system", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

const OS = platform();
const IS_MAC = OS === "darwin";
const IS_LINUX = OS === "linux";
const IS_WIN = OS === "win32";

function run(cmd: string, cwd = homedir()): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024, timeout: 15000 }).trim();
  } catch (e: any) {
    return `Error: ${e.message}`;
  }
}

function runWithTimeout(cmd: string, timeout: number, cwd = homedir()): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024, timeout }).trim();
  } catch (e: any) {
    return `Error (exit ${e.status}): ${e.stderr?.slice(0, 500) || e.message}`;
  }
}

function bytesToHuman(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function getDiskInfo(): string {
  try {
    if (IS_MAC) {
      const out = run("df -h / 2>/dev/null | tail -1");
      const parts = out.split(/\s+/);
      if (parts.length >= 4) return `Total: ${parts[1]}, Used: ${parts[2]}, Available: ${parts[3]}, Use%: ${parts[4]}`;
    } else if (IS_LINUX) {
      const out = run("df -h / 2>/dev/null | tail -1");
      const parts = out.split(/\s+/);
      if (parts.length >= 4) return `Total: ${parts[1]}, Used: ${parts[2]}, Available: ${parts[3]}, Use%: ${parts[4]}`;
    } else if (IS_WIN) {
      const out = run("wmic logicaldisk get size,freespace,caption 2>nul | findstr C:");
      const parts = out.split(/\s+/);
      if (parts.length >= 3) {
        const free = parseInt(parts[1]) || 0;
        const total = parseInt(parts[2]) || 0;
        return `Total: ${bytesToHuman(total)}, Free: ${bytesToHuman(free)}, Use%: ${total ? ((1 - free / total) * 100).toFixed(1) : "?"}%`;
      }
    }
    return "Disk info unavailable";
  } catch { return "Disk info unavailable"; }
}

function getGpuInfo(): string {
  try {
    if (IS_LINUX) return run("lspci 2>/dev/null | grep -i 'vga\\|3d' || echo 'GPU info unavailable'");
    if (IS_MAC) return run("system_profiler SPDisplaysDataType 2>/dev/null | grep 'Chipset\\|Model' | head -3 || system_profiler SPDisplaysDataType 2>/dev/null | head -10");
    if (IS_WIN) return run("wmic path win32_videocontroller get name 2>nul");
    return "GPU info unavailable";
  } catch { return "GPU info unavailable"; }
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });

  switch (name) {
    case "system_info": {
      const memTotal = totalmem();
      const memFree = freemem();
      const cpuData = cpus();
      const cpuModel = cpuData[0]?.model ?? "unknown";
      const cpuCores = cpuData.length;
      const cpuSpeed = cpuData[0]?.speed ?? 0;
      const loadAvg = run("uptime 2>/dev/null").split("load average:").pop()?.trim() ?? "unknown";

      const disk = getDiskInfo();
      const gpu = getGpuInfo();
      const ip = networkInterfaces();
      const ipv4: string[] = [];
      for (const iface of Object.values(ip)) {
        for (const addr of iface || []) {
          if (addr.family === "IPv4" && !addr.internal) ipv4.push(`${addr.address}`);
        }
      }

      return respond([
        `## System Information`,
        ``,
        `**Hostname:** ${hostname()}`,
        `**User:** ${userInfo().username}`,
        `**OS:** ${type()} ${platform()} ${arch()}`,
        `**Uptime:** ${Math.floor(uptime() / 86400)}d ${Math.floor((uptime() % 86400) / 3600)}h ${Math.floor((uptime() % 3600) / 60)}m`,
        ``,
        `### CPU`,
        `**Model:** ${cpuModel}`,
        `**Cores:** ${cpuCores} (${cpuSpeed} MHz)`  ,
        `**Load:** ${loadAvg}`,
        ``,
        `### Memory`,
        `**Total:** ${bytesToHuman(memTotal)}`,
        `**Free:** ${bytesToHuman(memFree)}`,
        `**Used:** ${bytesToHuman(memTotal - memFree)} (${memTotal ? ((1 - memFree / memTotal) * 100).toFixed(1) : "?"}%)`,
        ``,
        `### Disk`,
        disk,
        ``,
        `### GPU`,
        gpu,
        ``,
        `### Network`,
        `**IP:** ${ipv4.join(", ") || "unknown"}`,
      ].join("\n"));
    }

    case "run_command": {
      const command = args.command as string;
      const timeout = (args.timeout as number) ?? 15000;
      const workdir = (args.workdir as string) || homedir();
      if (!command) return respond("No command provided.");
      const result = runWithTimeout(command, timeout, workdir);
      return respond(`## Command: \`${command}\`\n\n**Exit/workdir:** ${workdir}\n\n\`\`\`\n${result.slice(0, 5000) || "(no output)"}\n\`\`\``);
    }

    case "open_app": {
      const target = args.target as string;
      try {
        if (IS_MAC) {
          run(`open "${target}"`);
          return respond(`Opened: ${target}`);
        } else if (IS_LINUX) {
          run(`xdg-open "${target}" 2>/dev/null || ${existsSync(target) ? `setsid "${target}"` : `which "${target}" && "${target}"`}`);
          return respond(`Opened: ${target}`);
        } else if (IS_WIN) {
          run(`start "" "${target}"`);
          return respond(`Opened: ${target}`);
        }
        return respond(`Unsupported OS for open_app`);
      } catch (e: any) {
        return respond(`Failed to open ${target}: ${e.message}`);
      }
    }

    case "manage_files": {
      const action = args.action as string;
      const filePath = (args.path as string);
      const destination = args.dest as string | undefined;
      const fileContent = args.content as string | undefined;
      const pattern = args.pattern as string | undefined;
      const recursive = (args.recursive as boolean) ?? false;
      const resolvedPath = resolve(filePath);
      const resolvedDest = destination ? resolve(destination) : undefined;

      switch (action) {
        case "list": {
          if (!existsSync(resolvedPath)) return respond(`Path not found: ${resolvedPath}`);
          const stat = statSync(resolvedPath);
          if (!stat.isDirectory()) return respond(`Not a directory: ${resolvedPath}`);
          const entries = readdirSync(resolvedPath).filter((f) => !f.startsWith(".")).slice(0, recursive ? 500 : 200);
          if (recursive) {
            const all: string[] = [];
            const walk = (dir: string, depth: number) => {
              if (depth > 5) return;
              for (const e of readdirSync(dir)) {
                if (e.startsWith(".")) continue;
                const full = join(dir, e);
                try {
                  const s = statSync(full);
                  all.push(full.replace(resolvedPath + "/", ""));
                  if (s.isDirectory()) walk(full, depth + 1);
                } catch {}
              }
            };
            walk(resolvedPath, 0);
            return respond(`## Directory: ${resolvedPath}\n\n**Total:** ${all.length} items\n\n${all.map((e) => `  ${e}`).join("\n")}`);
          }
          return respond(`## Directory: ${resolvedPath}\n\n**Total:** ${entries.length} items\n\n${entries.map((e) => {
            const full = join(resolvedPath, e);
            try {
              const s = statSync(full);
              return s.isDirectory() ? `  📁 ${e}/` : `  📄 ${e} (${bytesToHuman(s.size)})`;
            } catch { return `  ${e}`; }
          }).join("\n")}`);
        }

        case "read": {
          if (!existsSync(resolvedPath)) return respond(`File not found: ${resolvedPath}`);
          const stat = statSync(resolvedPath);
          if (stat.size > 100000) return respond(`File too large (${bytesToHuman(stat.size)}). Max 100KB.`);
          const content = readFileSync(resolvedPath, "utf-8");
          const lines = content.split("\n");
          const ext = extname(resolvedPath);
          return respond(`## ${basename(resolvedPath)} (${lines.length} lines, ${bytesToHuman(stat.size)})\n\n\`\`\`${ext}\n${content}\n\`\`\``);
        }

        case "write": {
          if (fileContent === undefined) return respond("No content provided for write action.");
          mkdirSync(resolve(resolvedPath, ".."), { recursive: true });
          writeFileSync(resolvedPath, fileContent, "utf-8");
          return respond(`Written ${fileContent.length} chars to ${resolvedPath}`);
        }

        case "copy": {
          if (!existsSync(resolvedPath)) return respond(`Source not found: ${resolvedPath}`);
          if (!resolvedDest) return respond("No destination provided.");
          mkdirSync(resolve(resolvedDest, ".."), { recursive: true });
          const stat = statSync(resolvedPath);
          if (stat.isDirectory()) {
            run(`cp -r "${resolvedPath}" "${resolvedDest}"`);
          } else {
            copyFileSync(resolvedPath, resolvedDest);
          }
          return respond(`Copied ${resolvedPath} → ${resolvedDest}`);
        }

        case "move": {
          if (!existsSync(resolvedPath)) return respond(`Source not found: ${resolvedPath}`);
          if (!resolvedDest) return respond("No destination provided.");
          mkdirSync(resolve(resolvedDest, ".."), { recursive: true });
          renameSync(resolvedPath, resolvedDest);
          return respond(`Moved ${resolvedPath} → ${resolvedDest}`);
        }

        case "delete": {
          if (!existsSync(resolvedPath)) return respond(`Path not found: ${resolvedPath}`);
          const stat = statSync(resolvedPath);
          if (stat.isDirectory()) {
            if (recursive) {
              run(`rm -rf "${resolvedPath}"`);
            } else {
              return respond("Directory not empty. Use recursive: true to delete.");
            }
          } else {
            unlinkSync(resolvedPath);
          }
          return respond(`Deleted ${resolvedPath}`);
        }

        case "search": {
          if (!existsSync(resolvedPath)) return respond(`Path not found: ${resolvedPath}`);
          if (!pattern) return respond("No search pattern provided.");
          const results = run(`grep -rn "${pattern}" "${resolvedPath}" --include="*.{php,ts,tsx,js,jsx,py,rb,go,java,rs,c,cpp,h,json,yaml,yml,md,txt,xml,html,css,scss}" 2>/dev/null | head -50`);
          return respond(results ? `## Search: "${pattern}" in ${resolvedPath}\n\n${results}` : `No matches found for "${pattern}" in ${resolvedPath}`);
        }

        case "mkdir": {
          mkdirSync(resolvedPath, { recursive: true });
          return respond(`Created directory: ${resolvedPath}`);
        }

        case "info": {
          if (!existsSync(resolvedPath)) return respond(`Path not found: ${resolvedPath}`);
          const s = statSync(resolvedPath);
          const isDir = s.isDirectory();
          return respond([
            `## File Info: ${resolvedPath}`,
            `**Type:** ${isDir ? "Directory" : "File"}`,
            `**Size:** ${bytesToHuman(s.size)}`,
            `**Permissions:** ${(s.mode & 0o777).toString(8)}`,
            `**Created:** ${s.birthtime.toISOString()}`,
            `**Modified:** ${s.mtime.toISOString()}`,
            isDir ? `**Contents:** ${readdirSync(resolvedPath).filter((f) => !f.startsWith(".")).length} items` : `**Extension:** ${extname(resolvedPath)}`,
          ].join("\n"));
        }

        default:
          return respond(`Unknown action: ${action}`);
      }
    }

    case "process_list": {
      const filter = (args.filter as string) ?? "";
      const limit = (args.limit as number) ?? 30;
      let output: string;

      if (IS_MAC || IS_LINUX) {
        const filterCmd = filter ? `| grep -i "${filter}"` : "";
        const psCmd = `ps aux --sort=-%mem 2>/dev/null || ps aux 2>/dev/null | head -100`;
        const fullOutput = run(`${psCmd} ${filterCmd} | head -${limit + 1}`);
        if (!fullOutput || fullOutput.startsWith("Error")) {
          return respond(`## Running Processes\n\nCould not retrieve process list.`);
        }
        const lines = fullOutput.split("\n");
        const header = lines[0] || "";
        const data = lines.slice(1).filter(Boolean);
        output = `## Running Processes (${data.length} shown)\n\n\`\`\`\n${header}\n${data.slice(0, limit).join("\n")}\n\`\`\``;
      } else if (IS_WIN) {
        const filterCmd = filter ? `| findstr /i "${filter}"` : "";
        const out = run(`tasklist ${filterCmd} 2>nul | head -${limit + 5}`);
        output = `## Running Processes\n\n\`\`\`\n${out}\n\`\`\``;
      } else {
        output = "Process listing not supported on this OS.";
      }

      return respond(output);
    }

    case "process_kill": {
      const pid = args.pid as number | undefined;
      const name = args.name as string | undefined;
      const signal = (args.signal as string) ?? "SIGTERM";

      if (!pid && !name) return respond("Provide either pid or name to kill.");

      try {
        if (pid) {
          process.kill(pid, signal as any);
          return respond(`Killed process ${pid} with ${signal}`);
        }
        if (name) {
          const cmd = IS_WIN
            ? `taskkill /F /IM "${name}.exe" 2>&1`
            : `pkill -${signal === "SIGKILL" ? 9 : signal === "SIGINT" ? 2 : 15} "${name}" 2>&1`;
          const result = run(cmd);
          return respond(`Killed all "${name}" processes\n\n${result.slice(0, 500)}`);
        }
      } catch (e: any) {
        return respond(`Failed to kill: ${e.message}`);
      }
      return respond("No process targeted.");
    }

    case "notify": {
      const title = args.title as string;
      const message = args.message as string;
      const urgency = (args.urgency as string) ?? "normal";

      try {
        if (IS_MAC) {
          run(`osascript -e 'display notification "${message.replace(/"/g, '\\"')}" with title "${title.replace(/"/g, '\\"')}"'`);
        } else if (IS_LINUX) {
          run(`notify-send "${title}" "${message}" -u ${urgency} 2>/dev/null || echo 'notify-send not installed'`);
        } else if (IS_WIN) {
          run(`powershell -command "New-BurntToastNotification -Text '${title}', '${message}'" 2>nul || msg * "${title}: ${message}"`);
        }
        return respond(`Notification sent: "${title}" — "${message}"`);
      } catch (e: any) {
        return respond(`Failed to send notification: ${e.message}`);
      }
    }

    case "clipboard": {
      const actionClip = args.action as string;
      try {
        if (actionClip === "read") {
          if (IS_MAC) {
            const text = run("pbpaste");
            return respond(`## Clipboard Contents\n\n\`\`\`\n${text || "(empty)"}\n\`\`\``);
          } else if (IS_LINUX) {
            const text = run("xclip -selection clipboard -o 2>/dev/null || xsel -b 2>/dev/null || echo 'clipboard tool not installed'");
            return respond(`## Clipboard Contents\n\n\`\`\`\n${text || "(empty)"}\n\`\`\``);
          } else if (IS_WIN) {
            const text = run("powershell -command 'Get-Clipboard'");
            return respond(`## Clipboard Contents\n\n\`\`\`\n${text || "(empty)"}\n\`\`\``);
          }
          return respond("Clipboard read not supported on this OS.");
        } else if (actionClip === "write") {
          const text = (args.text as string) ?? "";
          if (IS_MAC) {
            run(`echo "${text.replace(/"/g, '\\"')}" | pbcopy`);
          } else if (IS_LINUX) {
            run(`echo "${text.replace(/"/g, '\\"')}" | xclip -selection clipboard 2>/dev/null || echo "${text.replace(/"/g, '\\"')}" | xsel -b 2>/dev/null`);
          } else if (IS_WIN) {
            run(`powershell -command "Set-Clipboard -Value '${text.replace(/'/g, "''")}'"`);
          } else {
            return respond("Clipboard write not supported on this OS.");
          }
          return respond(`Copied ${text.length} chars to clipboard.`);
        }
      } catch (e: any) {
        return respond(`Clipboard error: ${e.message}`);
      }
      return respond("Unknown clipboard action.");
    }

    case "screenshot": {
      const outputPath = (args.output as string) ?? "";
      const delay = (args.delay as number) ?? 500;
      try {
        let path: string;
        if (outputPath) {
          path = resolve(outputPath);
          mkdirSync(resolve(path, ".."), { recursive: true });
        } else {
          path = `/tmp/screenshot-${Date.now()}.png`;
        }

        if (IS_MAC) {
          run(`screencapture -T ${Math.round(delay / 1000)} "${path}" 2>/dev/null || screencapture -x "${path}"`);
        } else if (IS_LINUX) {
          run(`sleep ${delay / 1000} && import -window root "${path}" 2>/dev/null || gnome-screenshot -f "${path}" 2>/dev/null || scrot "${path}" 2>/dev/null`);
        } else if (IS_WIN) {
          run(`powershell -command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('{PRTSC}'); Start-Sleep -Milliseconds ${delay}; \$img = [System.Windows.Forms.Clipboard]::GetImage(); \$img.Save('${path}')" 2>nul`);
        }

        if (existsSync(path)) {
          const size = bytesToHuman(statSync(path).size);
          return respond(`Screenshot saved to ${path} (${size})`);
        }
        return respond("Screenshot capture attempted but file not found. Try installing scrot/import/gnome-screenshot on Linux.");
      } catch (e: any) {
        return respond(`Screenshot failed: ${e.message}`);
      }
    }

    case "audio_control": {
      const actionAudio = args.action as string;
      const value = args.value as number | undefined;

      const getVolumeCmd = IS_MAC
        ? `osascript -e 'output volume of (get volume settings)'`
        : IS_LINUX
          ? `amixer get Master 2>/dev/null | grep -o '\\[0-9]*%' | head -1 | tr -d '%' || pactl get-sink-volume @DEFAULT_SINK@ 2>/dev/null | grep -oP '\\d+(?=%)' | head -1`
          : IS_WIN
            ? `powershell -command "(New-Object -ComObject WScript.Shell).SendKeys([char]173)" 2>nul; echo 'use set_volume'`
            : "echo unsupported";

      const setVolumeCmd = (vol: number) => IS_MAC
        ? `osascript -e "set volume output volume ${vol}"`
        : IS_LINUX
          ? `amixer set Master ${vol}% 2>/dev/null || pactl set-sink-volume @DEFAULT_SINK@ ${vol}% 2>/dev/null`
          : IS_WIN
            ? `powershell -command "(New-Object -ComObject WScript.Shell).SendKeys([char]173)" 2>nul; echo 'Volume control limited on Windows without external tools'`
            : "echo unsupported";

      const muteCmd = IS_MAC
        ? `osascript -e 'set volume output muted true'`
        : IS_LINUX
          ? `amixer set Master mute 2>/dev/null || pactl set-sink-mute @DEFAULT_SINK@ 1 2>/dev/null`
          : IS_WIN
            ? `powershell -command "(New-Object -ComObject WScript.Shell).SendKeys([char]173)" 2>nul; nircmd mutesysvolume 1 2>nul`
            : "echo unsupported";

      const unmuteCmd = IS_MAC
        ? `osascript -e 'set volume output muted false'`
        : IS_LINUX
          ? `amixer set Master unmute 2>/dev/null || pactl set-sink-mute @DEFAULT_SINK@ 0 2>/dev/null`
          : IS_WIN
            ? `nircmd mutesysvolume 0 2>nul`
            : "echo unsupported";

      try {
        switch (actionAudio) {
          case "get_volume": {
            const vol = run(getVolumeCmd);
            return respond(`Current volume: ${vol}%`);
          }
          case "set_volume": {
            if (value === undefined || value < 0 || value > 100) return respond("Volume must be 0-100.");
            run(setVolumeCmd(value));
            return respond(`Volume set to ${value}%`);
          }
          case "mute": {
            run(muteCmd);
            return respond("Audio muted.");
          }
          case "unmute": {
            run(unmuteCmd);
            return respond("Audio unmuted.");
          }
          case "toggle_mute": {
            if (IS_MAC) {
              run(`osascript -e 'output muted of (get volume settings)'`);
            } else {
              run(muteCmd);
            }
            return respond("Toggled mute.");
          }
          case "list_devices": {
            if (IS_LINUX) {
              const devices = run("pactl list sinks short 2>/dev/null || amixer scontrols 2>/dev/null || echo 'No audio tools found'");
              return respond(`## Audio Devices\n\n\`\`\`\n${devices}\n\`\`\``);
            } else if (IS_MAC) {
              const devices = run("system_profiler SPAudioDataType 2>/dev/null | grep 'Output' | head -5");
              return respond(`## Audio Devices\n\n${devices || "Use System Settings to see audio devices."}`);
            }
            return respond("Audio device listing not fully supported on this OS.");
          }
          default:
            return respond(`Unknown audio action: ${actionAudio}`);
        }
      } catch (e: any) {
        return respond(`Audio control failed: ${e.message}`);
      }
    }

    case "battery": {
      let output: string;
      try {
        if (IS_MAC) {
          const info = run("pmset -g batt 2>/dev/null");
          const percent = info.match(/(\d+)%/)?.[1] ?? "?";
          const charging = info.includes("AC Power") ? "Charging" : info.includes("discharging") ? "Discharging" : "Fully charged";
          const remaining = info.match(/; ([\d:]+) remaining/)?.[1] ?? "unknown";
          output = `**Battery:** ${percent}%\n**Status:** ${charging}\n**Time remaining:** ${remaining}`;
        } else if (IS_LINUX) {
          const info = run("cat /sys/class/power_supply/BAT0/capacity 2>/dev/null || upower -i $(upower -e 2>/dev/null | grep BAT) 2>/dev/null | grep percentage || echo 'No battery found'");
          const status = run("cat /sys/class/power_supply/BAT0/status 2>/dev/null || echo ''");
          output = `**Battery:** ${info}%\n**Status:** ${status || "N/A"}`;
        } else if (IS_WIN) {
          const info = run("WMIC PATH Win32_Battery Get EstimatedChargeRemaining 2>nul | findstr /r /v '^$'");
          output = `**Battery:** ${info.trim()}%`;
        } else {
          output = "Battery info not supported on this OS.";
        }
      } catch {
        output = "Could not retrieve battery info.";
      }
      return respond(`## Battery Status\n\n${output}`);
    }

    case "network_info": {
      const netIfaces = networkInterfaces();
      let output = "## Network Interfaces\n\n";

      for (const [name, addrs] of Object.entries(netIfaces)) {
        if (!addrs) continue;
        for (const addr of addrs) {
          if (addr.family === "IPv4" || addr.family === "IPv6") {
            output += `**${name}** (${addr.family}): ${addr.address}`;
            if (addr.netmask) output += ` / ${addr.netmask}`;
            if (addr.internal) output += " [internal]";
            output += "\n";
          }
        }
      }

      output += "\n### External IP\n";
      const extIp = run("curl -s --max-time 5 https://api.ipify.org 2>/dev/null || echo 'unknown'");
      output += `${extIp}\n`;

      if (IS_MAC || IS_LINUX) {
        const dns = run("cat /etc/resolv.conf 2>/dev/null | grep nameserver || echo ''");
        if (dns) output += `\n### DNS\n${dns}\n`;
      }

      return respond(output);
    }

    case "power_control": {
      const action = args.action as string;
      const force = (args.force as boolean) ?? false;
      const warning = force ? "" : " (use force: true to confirm)";

      if (!force) return respond(`⚠️ Confirmation required for "${action}". Pass force: true to execute.`);

      try {
        switch (action) {
          case "shutdown":
            if (IS_MAC) run("sudo shutdown -h now");
            else if (IS_LINUX) run("shutdown -h now");
            else if (IS_WIN) run("shutdown /s /t 5");
            return respond("Shutting down...");
          case "restart":
            if (IS_MAC) run("sudo shutdown -r now");
            else if (IS_LINUX) run("shutdown -r now");
            else if (IS_WIN) run("shutdown /r /t 5");
            return respond("Restarting...");
          case "sleep":
            if (IS_MAC) run("pmset sleepnow");
            else if (IS_LINUX) run("systemctl suspend 2>/dev/null || pm-suspend");
            else if (IS_WIN) run("rundll32.exe powrprof.dll,SetSuspendState 0,1,0");
            return respond("Putting system to sleep...");
          case "lock":
            if (IS_MAC) run("pmset displaysleepnow");
            else if (IS_LINUX) run("xdg-screensaver lock 2>/dev/null || gnome-screensaver-command -l 2>/dev/null || loginctl lock-session");
            else if (IS_WIN) run("rundll32.exe user32.dll,LockWorkStation");
            return respond("Locking workstation...");
          default:
            return respond(`Unknown power action: ${action}`);
        }
      } catch (e: any) {
        return respond(`Power action failed: ${e.message}. May need sudo.`);
      }
    }

    case "list_apps": {
      const appFilter = (args.filter as string) ?? "";
      const appLimit = (args.limit as number) ?? 50;
      let output: string;

      try {
        if (IS_MAC) {
          const filterCmd = appFilter ? `| grep -i "${appFilter}"` : "";
          const apps = run(`ls /Applications/ ${filterCmd} | head -${appLimit}`);
          const userApps = run(`ls ~/Applications/ 2>/dev/null ${filterCmd} | head -${appLimit}`);
          output = `## Installed Applications\n\n### System Applications\n${apps.split("\n").filter(Boolean).map((a) => `  ${a}`).join("\n") || "  (none)"}`;
          if (userApps) output += `\n\n### User Applications\n${userApps.split("\n").filter(Boolean).map((a) => `  ${a}`).join("\n") || ""}`;
        } else if (IS_LINUX) {
          const filterCmd = appFilter ? `| grep -i "${appFilter}"` : "";
          const apps = run(`dpkg-query -W -f='\${Package}\n' 2>/dev/null | head -${appLimit} ${filterCmd} || ls /usr/share/applications/*.desktop 2>/dev/null | head -${appLimit} ${filterCmd} || echo 'No package manager found'`);
          output = `## Installed Applications\n\n\`\`\`\n${apps}\n\`\`\``;
        } else if (IS_WIN) {
          const filterCmd = appFilter ? `| findstr /i "${appFilter}"` : "";
          const apps = run(`wmic product get name 2>nul | findstr /v 'Name' ${filterCmd} | head -${appLimit}`);
          output = `## Installed Applications\n\n\`\`\`\n${apps}\n\`\`\``;
        } else {
          output = "App listing not supported on this OS.";
        }
      } catch (e: any) {
        output = `Failed to list apps: ${e.message}`;
      }
      return respond(output);
    }

    case "keyboard_type": {
      const text = args.text as string;
      if (!text) return respond("No text provided.");

      try {
        if (IS_MAC) {
          const escaped = text.replace(/"/g, '\\"').replace(/\n/g, '\\n');
          run(`osascript -e 'tell application "System Events" to keystroke "${escaped}"'`);
        } else if (IS_LINUX) {
          const escaped = text.replace(/"/g, '\\"');
          run(`xdotool type --delay 5 "${escaped}" 2>/dev/null || echo 'xdotool not installed'`);
        } else if (IS_WIN) {
          const escaped = text.replace(/"/g, '\\"');
          run(`powershell -command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${escaped}')"`);
        } else {
          return respond("Keyboard typing not supported on this OS.");
        }
        return respond(`Typed ${text.length} characters.`);
      } catch (e: any) {
        return respond(`Keyboard typing failed: ${e.message}. You may need to install xdotool (Linux).`);
      }
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    return await handleToolCall(request.params.name, (request.params.arguments ?? {}) as Record<string, unknown>);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true } as any;
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`mcp-system running on ${platform()} — ${tools.length} tools ready`);
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
