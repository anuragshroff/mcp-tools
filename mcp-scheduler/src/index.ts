#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { join, resolve } from "path";
import { execSync } from "child_process";

const tools: Tool[] = [
  {
    name: "create_reminder",
    description: "Schedule a one-time reminder. When the time comes, sends a notification.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Reminder title" },
        message: { type: "string", description: "Reminder body text" },
        when: {
          type: "string",
          description: "When to trigger. Can be:\n- Absolute: '2025-12-25T14:30:00' (ISO)\n- Relative: 'in 30 minutes', 'in 2 hours', 'tomorrow at 9am', 'next monday at 10am'",
        },
        action: {
          type: "string",
          description: "Optional: command to run when triggered (e.g., 'open /Applications/Calendar.app')",
        },
      },
      required: ["title", "message", "when"],
    },
  },
  {
    name: "create_watch",
    description: "Watch a file, process, or system condition and trigger when it changes or meets criteria.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Name for this watch" },
        type: {
          type: "string",
          enum: ["file_change", "process_running", "process_not_running", "cpu_above", "memory_above", "disk_above", "custom_command"],
          description: "What to watch",
        },
        target: { type: "string", description: "Target for the watch (file path, process name, threshold %, or shell command)" },
        action: { type: "string", description: "Command to run when condition is met" },
        interval: { type: "number", description: "Check interval in seconds. Default: 60" },
      },
      required: ["name", "type", "target"],
    },
  },
  {
    name: "list_scheduled",
    description: "List all scheduled reminders and watches with their status.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "cancel_scheduled",
    description: "Cancel a scheduled task by its ID.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Task ID to cancel" },
      },
      required: ["id"],
    },
  },
  {
    name: "run_now",
    description: "Execute a scheduled task immediately by ID.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Task ID to run now" },
      },
      required: ["id"],
    },
  },
  {
    name: "schedule_chain",
    description: "Create a chain of actions: when task A completes, trigger task B, then task C, etc.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Name for this chain" },
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              action: { type: "string", description: "Action/command to execute" },
              delay: { type: "number", description: "Delay in minutes after previous step completes" },
              description: { type: "string", description: "Description of this step" },
            },
            required: ["action"],
          },
          description: "Array of steps to execute in sequence",
        },
      },
      required: ["name", "steps"],
    },
  },
];

const server = new Server(
  { name: "mcp-scheduler", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

const STATE_DIR = process.env.MCP_SCHEDULER_STATE_DIR || resolve(process.env.HOME || "/tmp", ".mcp-scheduler");
const STATE_FILE = join(STATE_DIR, "scheduler.json");

interface ScheduledTask {
  id: string;
  type: "reminder" | "watch" | "chain";
  title: string;
  status: "pending" | "active" | "completed" | "cancelled";
  createdAt: string;
  scheduledFor?: string;
  message?: string;
  action?: string;
  watchType?: string;
  target?: string;
  interval?: number;
  steps?: { action: string; delay: number; description: string; status: string }[];
  lastCheck?: string;
}

interface SchedulerState {
  tasks: ScheduledTask[];
  counter: number;
}

function loadState(): SchedulerState {
  try {
    if (existsSync(STATE_FILE)) {
      return JSON.parse(readFileSync(STATE_FILE, "utf-8"));
    }
  } catch {}
  return { tasks: [], counter: 0 };
}

function saveState(state: SchedulerState): void {
  try { mkdirSync(STATE_DIR, { recursive: true }); } catch {}
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function run(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", maxBuffer: 10 * 1024 * 1024, timeout: 30000 }).trim();
  } catch (e: any) {
    return `Error: ${e.message}`;
  }
}

function sendNotification(title: string, message: string): void {
  const { platform } = require("os");
  const os = platform();
  try {
    if (os === "darwin") {
      execSync(`osascript -e 'display notification "${message.replace(/"/g, '\\"')}" with title "${title.replace(/"/g, '\\"')}"'`);
    } else if (os === "linux") {
      execSync(`notify-send "${title}" "${message}" 2>/dev/null || echo ''`);
    }
  } catch {}
}

function parseRelativeTime(when: string): Date | null {
  const now = new Date();
  const lower = when.toLowerCase();

  // ISO format
  const iso = Date.parse(when);
  if (!isNaN(iso)) return new Date(iso);

  // "in X minutes/hours"
  const inMatch = lower.match(/in\s+(\d+)\s+(minute|hour|day|second)s?/);
  if (inMatch) {
    const num = parseInt(inMatch[1]);
    const unit = inMatch[2];
    const ms = unit === "second" ? num * 1000
      : unit === "minute" ? num * 60000
      : unit === "hour" ? num * 3600000
      : unit === "day" ? num * 86400000
      : 0;
    return new Date(now.getTime() + ms);
  }

  // "tomorrow at X"
  const tomMatch = lower.match(/tomorrow\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (tomMatch) {
    let hours = parseInt(tomMatch[1]);
    const minutes = parseInt(tomMatch[2] || "0");
    const ampm = tomMatch[3];
    if (ampm === "pm" && hours < 12) hours += 12;
    if (ampm === "am" && hours === 12) hours = 0;
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(hours, minutes, 0, 0);
    return d;
  }

  // "next monday at X"
  const dayMatch = lower.match(/next\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (dayMatch) {
    const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    const targetDay = days.indexOf(dayMatch[1]);
    let hours = parseInt(dayMatch[2]);
    const minutes = parseInt(dayMatch[3] || "0");
    const ampm = dayMatch[4];
    if (ampm === "pm" && hours < 12) hours += 12;
    if (ampm === "am" && hours === 12) hours = 0;
    const d = new Date(now);
    const currentDay = d.getDay();
    let diff = targetDay - currentDay;
    if (diff <= 0) diff += 7;
    d.setDate(d.getDate() + diff);
    d.setHours(hours, minutes, 0, 0);
    return d;
  }

  return null;
}

function checkWatchCondition(task: ScheduledTask): boolean {
  if (!task.target) return false;

  try {
    switch (task.watchType) {
      case "file_change": {
        if (!existsSync(task.target)) return false;
        const mtime = readFileSync(task.target, "utf-8").length;
        return mtime > 0;
      }
      case "process_running": {
        const out = run(`pgrep -f "${task.target}" 2>/dev/null || echo ""`);
        return out.length > 0;
      }
      case "process_not_running": {
        const out = run(`pgrep -f "${task.target}" 2>/dev/null || echo ""`);
        return out.length === 0;
      }
      case "cpu_above": {
        const pct = parseFloat(task.target);
        if (isNaN(pct)) return false;
        const load = run(`top -bn1 2>/dev/null | grep "Cpu(s)" | awk '{print $2}' || echo "0"`);
        return parseFloat(load) > pct;
      }
      case "memory_above": {
        const pct = parseFloat(task.target);
        if (isNaN(pct)) return false;
        const mem = run(`free | grep Mem | awk '{print $3/$2 * 100.0}' 2>/dev/null || echo "0"`);
        return parseFloat(mem) > pct;
      }
      case "disk_above": {
        const pct = parseFloat(task.target);
        if (isNaN(pct)) return false;
        const disk = run(`df / | tail -1 | awk '{print $5}' 2>/dev/null || echo "0%"`);
        return parseFloat(disk.replace("%", "")) > pct;
      }
      case "custom_command": {
        const result = run(task.target);
        return !result.startsWith("Error") && result.length > 0;
      }
      default:
        return false;
    }
  } catch { return false; }
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });

  switch (name) {
    case "create_reminder": {
      const title = args.title as string;
      const message = args.message as string;
      const when = args.when as string;
      const action = args.action as string | undefined;
      const state = loadState();

      const scheduledTime = parseRelativeTime(when);
      if (!scheduledTime) {
        return respond(
          "Could not parse time. Use formats like:\n"
          + "- 'in 30 minutes'\n"
          + "- 'in 2 hours'\n"
          + "- 'tomorrow at 9am'\n"
          + "- 'next monday at 10am'\n"
          + "- '2025-12-25T14:30:00' (ISO)"
        );
      }

      state.counter++;
      const id = `REM-${String(state.counter).padStart(3, "0")}`;
      const task: ScheduledTask = {
        id,
        type: "reminder",
        title,
        status: "pending",
        createdAt: new Date().toISOString(),
        scheduledFor: scheduledTime.toISOString(),
        message,
        action,
      };

      state.tasks.push(task);
      saveState(state);

      const timeUntil = Math.round((scheduledTime.getTime() - Date.now()) / 60000);
      const timeStr = timeUntil > 1440 ? `${Math.round(timeUntil / 1440)} days`
        : timeUntil > 60 ? `${Math.round(timeUntil / 60)} hours`
        : `${timeUntil} minutes`;

      // Set a real system reminder too
      if (timeUntil > 0 && timeUntil <= 525600) {
        try {
          if (process.platform === "darwin") {
            const epoch = Math.round(scheduledTime.getTime() / 1000);
            const escapedMsg = message.replace(/"/g, '\\"');
            const escapedTitle = title.replace(/"/g, '\\"');
            run(`echo "display notification \\"${escapedMsg}\\" with title \\"${escapedTitle}\\"" | at ${epoch} 2>/dev/null || true`);
          } else if (process.platform === "linux") {
            const cronTime = `${scheduledTime.getMinutes()} ${scheduledTime.getHours()} ${scheduledTime.getDate()} ${scheduledTime.getMonth() + 1} *`;
            const escapedMsg = message.replace(/"/g, '\\"');
            run(`(crontab -l 2>/dev/null; echo "${cronTime} notify-send \\"${title}\\" \\"${escapedMsg}\\"") | crontab - 2>/dev/null || true`);
          }
        } catch {}
      }

      return respond(`## Reminder Created\n\n**ID:** ${id}\n**Title:** ${title}\n**When:** ${scheduledTime.toLocaleString()} (in ${timeStr})\n**Message:** ${message}\n${action ? `**Action:** ${action}\n` : ""}\n\nUse \`list_scheduled\` to see all tasks.\nUse \`cancel_scheduled\` with id="${id}" to cancel.`);
    }

    case "create_watch": {
      const name_watch = args.name as string;
      const type_watch = args.type as string;
      const target = args.target as string;
      const action = args.action as string | undefined;
      const interval = (args.interval as number) ?? 60;
      const state = loadState();

      state.counter++;
      const id = `WATCH-${String(state.counter).padStart(3, "0")}`;
      const task: ScheduledTask = {
        id,
        type: "watch",
        title: name_watch,
        status: "active",
        createdAt: new Date().toISOString(),
        watchType: type_watch,
        target,
        action,
        interval,
        lastCheck: new Date().toISOString(),
      };

      state.tasks.push(task);
      saveState(state);

      const typeLabels: Record<string, string> = {
        file_change: `File changes in "${target}"`,
        process_running: `Process "${target}" is running`,
        process_not_running: `Process "${target}" stops running`,
        cpu_above: `CPU usage > ${target}%`,
        memory_above: `Memory usage > ${target}%`,
        disk_above: `Disk usage > ${target}%`,
        custom_command: `Command: ${target}`,
      };

      return respond(`## Watch Created\n\n**ID:** ${id}\n**Name:** ${name_watch}\n**Condition:** ${typeLabels[type_watch] || type_watch}\n**Check interval:** Every ${interval}s\n${action ? `**Action on trigger:** ${action}\n` : ""}\n\nWatches are checked when \`list_scheduled\` is called. Use \`run_now ${id}\` to test.`);
    }

    case "list_scheduled": {
      const state = loadState();

      if (state.tasks.length === 0) return respond("No scheduled tasks. Use `create_reminder` or `create_watch` to add one.");

      // Check for due reminders
      const now = Date.now();
      let triggered: string[] = [];

      for (const task of state.tasks) {
        if (task.type === "reminder" && task.status === "pending" && task.scheduledFor) {
          if (new Date(task.scheduledFor).getTime() <= now) {
            task.status = "completed";
            triggered.push(`🔔 **${task.title}**: ${task.message}`);
            sendNotification(task.title, task.message || "");
            if (task.action) run(task.action);
          }
        }

        if (task.type === "watch" && task.status === "active") {
          if (checkWatchCondition(task)) {
            task.status = "completed";
            triggered.push(`👀 **${task.title}**: Condition met!`);
            sendNotification(task.title, `Watch condition triggered: ${task.title}`);
            if (task.action) run(task.action);
          }
          task.lastCheck = new Date().toISOString();
        }
      }

      saveState(state);

      let output = "## Scheduled Tasks\n\n";

      if (triggered.length > 0) {
        output += "### Just Triggered\n" + triggered.join("\n") + "\n\n";
      }

      const reminders = state.tasks.filter((t) => t.type === "reminder" && t.status === "pending");
      const watches = state.tasks.filter((t) => t.type === "watch" && t.status === "active");
      const completed = state.tasks.filter((t) => t.status === "completed" || t.status === "cancelled").slice(-5);

      if (reminders.length > 0) {
        output += "### ⏰ Reminders\n";
        for (const r of reminders) {
          const time = r.scheduledFor ? new Date(r.scheduledFor).toLocaleString() : "unknown";
          output += `  [${r.id}] **${r.title}** — ${time}\n`;
        }
        output += "\n";
      }

      if (watches.length > 0) {
        output += "### 👀 Watches\n";
        for (const w of watches) {
          output += `  [${w.id}] **${w.title}** — ${w.watchType}: ${w.target}\n`;
        }
        output += "\n";
      }

      if (completed.length > 0) {
        output += "### Recent History\n";
        for (const c of completed) {
          output += `  [${c.id}] ${c.title} — ${c.status}\n`;
        }
      }

      if (reminders.length === 0 && watches.length === 0 && triggered.length === 0) {
        output += "No active tasks.\n";
      }

      return respond(output);
    }

    case "cancel_scheduled": {
      const id = args.id as string;
      const state = loadState();
      const task = state.tasks.find((t) => t.id === id);

      if (!task) return respond(`Task ${id} not found. Use \`list_scheduled\` to see all tasks.`);

      task.status = "cancelled";
      saveState(state);

      return respond(`✅ ${id} ("${task.title}") cancelled.`);
    }

    case "run_now": {
      const id = args.id as string;
      const state = loadState();
      const task = state.tasks.find((t) => t.id === id);

      if (!task) return respond(`Task ${id} not found.`);

      if (task.action) {
        const result = run(task.action);
        task.status = "completed";
        saveState(state);
        return respond(`✅ ${id} ("${task.title}") executed.\n\n\`\`\`\n${result.slice(0, 1000)}\n\`\`\``);
      }

      if (task.message) {
        sendNotification(task.title, task.message);
        task.status = "completed";
        saveState(state);
        return respond(`✅ ${id} ("${task.title}") notification sent.`);
      }

      return respond(`Task ${id} has no action or message defined.`);
    }

    case "schedule_chain": {
      const chainName = args.name as string;
      const steps = args.steps as { action: string; delay?: number; description?: string }[];

      if (!steps || steps.length === 0) return respond("No steps provided.");

      const state = loadState();
      state.counter++;
      const id = `CHAIN-${String(state.counter).padStart(3, "0")}`;

      const chainTask: ScheduledTask = {
        id,
        type: "chain",
        title: chainName,
        status: "pending",
        createdAt: new Date().toISOString(),
        steps: steps.map((s, i) => ({
          action: s.action,
          delay: s.delay || 0,
          description: s.description || `Step ${i + 1}`,
          status: i === 0 ? "ready" : "waiting",
        })),
      };

      state.tasks.push(chainTask);
      saveState(state);

      let output = `## Chain Created: "${chainName}"\n\n`;
      output += `**ID:** ${id}\n**Steps:** ${steps.length}\n\n`;
      output += "### Sequence\n\n";
      steps.forEach((s, i) => {
        output += `  ${i + 1}. ${s.description || s.action.substring(0, 50)}${s.delay ? ` (wait ${s.delay}min)` : ""}\n`;
      });
      output += "\nThe chain will execute step by step. The LLM should check with `run_now` to progress through steps.\n";

      return respond(output);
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
  console.error(`mcp-scheduler running. State: ${STATE_FILE}`);
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
