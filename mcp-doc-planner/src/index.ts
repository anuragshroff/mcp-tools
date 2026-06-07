#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { execSync } from "child_process";
import { existsSync, readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from "fs";
import { join, extname, relative, resolve, basename, dirname } from "path";
import mammoth from "mammoth";
import pdfParse from "pdf-parse";

// ── Types ──────────────────────────────────────────────────────

type Requirement = {
  id: string;
  title: string;
  description: string;
  category: string;
  priority: "P0" | "P1" | "P2" | "P3";
  source: string;
};

type TaskStatus = "pending" | "in_progress" | "completed" | "blocked";

type Task = {
  id: string;
  title: string;
  description: string;
  requirementId: string;
  category: string;
  priority: "P0" | "P1" | "P2" | "P3";
  status: TaskStatus;
  order: number;
  dependencies: string[];
  estimatedEffort: string;
  files: string[];
};

type ProjectPlan = {
  name: string;
  documents: { path: string; summary: string }[];
  requirements: Requirement[];
  tasks: Task[];
  createdAt: string;
  updatedAt: string;
};

type State = {
  activePlan: string | null;
  plans: Record<string, ProjectPlan>;
};

// ── State Management ───────────────────────────────────────────

const STATE_DIR = process.env.MCP_DOC_PLANNER_STATE_DIR || "/home/anurag/mcp-tools/mcp-doc-planner";
const STATE_FILE = join(STATE_DIR, "state.json");

function loadState(): State {
  try {
    if (existsSync(STATE_FILE)) {
      return JSON.parse(readFileSync(STATE_FILE, "utf-8"));
    }
  } catch {}
  return { activePlan: null, plans: {} };
}

function saveState(state: State): void {
  try { mkdirSync(dirname(STATE_FILE), { recursive: true }); } catch {}
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

// ── Document Parsing ──────────────────────────────────────────

async function parseDocument(filePath: string): Promise<{ text: string; meta: Record<string, string> }> {
  const ext = extname(filePath).toLowerCase();

  if (ext === ".docx") {
    const buffer = readFileSync(filePath);
    const result = await mammoth.extractRawText({ buffer });
    return { text: result.value, meta: {} };
  }

  if (ext === ".pdf") {
    const buffer = readFileSync(filePath);
    const data = await pdfParse(buffer);
    return { text: data.text, meta: { pages: String(data.numpages), title: data.info?.Title || "" } };
  }

  if (ext === ".txt" || ext === ".md" || ext === ".mdx") {
    const text = readFileSync(filePath, "utf-8");
    return { text, meta: {} };
  }

  throw new Error(`Unsupported file type: ${ext}. Supported: .docx, .pdf, .txt, .md`);
}

function extractRequirements(text: string, fileName: string): Requirement[] {
  const lines = text.split("\n");
  const reqs: Requirement[] = [];
  let currentSection = "General";
  let reqCounter = 0;

  const sectionHeaders = lines
    .map((l, i) => ({ line: l.trim(), index: i }))
    .filter(({ line }) => /^#{1,3}\s+|^[A-Z][A-Z\s]{2,}:|^[0-9]+\.\s+[A-Z]/.test(line));

  for (const { line, index } of sectionHeaders) {
    currentSection = line.replace(/^#+\s*/, "").replace(/:$/, "").trim();
  }

  const reqPatterns = [
    /(?:should|shall|must|need to|required to|have to|will)\s+([^.\n]{10,})/gi,
    /(?:requirement|feature|functionality|capability)[:\s]+([^.\n]{10,})/gi,
    /(?:user can|user should|user will|user must)\s+([^.\n]{10,})/gi,
    /(?:the system|the platform|the app|the user)\s+(?:should|must|will|can)\s+([^.\n]{10,})/gi,
    /- \[ \]\s+([^.\n]+)/g,
    /- \[x\]\s+([^.\n]+)/g,
  ];

  const seen = new Set<string>();
  for (const pattern of reqPatterns) {
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const title = match[1].trim();
      if (title.length > 10 && !seen.has(title)) {
        seen.add(title);
        reqCounter++;
        const priority = title.toLowerCase().includes("critical") || title.toLowerCase().includes("security") || title.toLowerCase().includes("auth") ? "P0"
          : title.toLowerCase().includes("important") || title.toLowerCase().includes("payment") ? "P1"
          : title.toLowerCase().includes("nice") || title.toLowerCase().includes("future") ? "P3"
          : "P2";
        reqs.push({
          id: `REQ-${String(reqCounter).padStart(3, "0")}`,
          title: title.length > 80 ? title.substring(0, 80) + "..." : title,
          description: title,
          category: currentSection,
          priority,
          source: fileName,
        });
      }
    }
  }

  if (reqs.length === 0) {
    const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 30);
    for (let i = 0; i < Math.min(paragraphs.length, 20); i++) {
      reqCounter++;
      const p = paragraphs[i].replace(/\n/g, " ").trim();
      reqs.push({
        id: `REQ-${String(reqCounter).padStart(3, "0")}`,
        title: p.substring(0, 80) + (p.length > 80 ? "..." : ""),
        description: p.substring(0, 300),
        category: currentSection,
        priority: "P2",
        source: fileName,
      });
    }
  }

  return reqs;
}

// ── Codebase Scanning ─────────────────────────────────────────

function findFiles(root: string, pattern: string): string[] {
  try {
    const out = execSync(`find "${root}" -type f -name "${pattern}" 2>/dev/null | head -200`, { encoding: "utf-8" }).trim();
    return out ? out.split("\n").map((f) => relative(root, f)) : [];
  } catch { return []; }
}

function grepFiles(root: string, pattern: string): string[] {
  try {
    const out = execSync(
      `grep -rnl --include="*.php" --include="*.ts" --include="*.tsx" --include="*.js" --include="*.vue" -l "${pattern}" "${root}" 2>/dev/null | head -100`,
      { encoding: "utf-8", maxBuffer: 10 * 1024 * 1024 }
    ).trim();
    return out ? out.split("\n").map((f) => relative(root, f)) : [];
  } catch { return []; }
}

function searchCodebase(root: string, keywords: string[]): { keyword: string; matches: string[]; score: number }[] {
  const results: { keyword: string; matches: string[]; score: number }[] = [];
  for (const kw of keywords) {
    const clean = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matches = grepFiles(root, clean);
    const files = findFiles(root, `*${clean}*`);
    const all = [...new Set([...matches, ...files])];
    const score = all.length > 5 ? 3 : all.length > 2 ? 2 : all.length > 0 ? 1 : 0;
    results.push({ keyword: kw, matches: all.slice(0, 15), score });
  }
  return results;
}

function scanCodebaseStructure(root: string): Record<string, number> {
  const stats: Record<string, number> = {};
  const dirs = ["app/Models", "app/Http/Controllers", "app/Services", "routes", "database/migrations", "tests"];
  for (const dir of dirs) {
    const full = join(root, dir);
    if (existsSync(full)) {
      stats[dir] = readdirSync(full, { recursive: true }).length;
    }
  }
  return stats;
}

// ── Plan Generation ────────────────────────────────────────────

function categorizeRequirement(title: string, description: string): string {
  const lower = (title + " " + description).toLowerCase();
  if (lower.includes("auth") || lower.includes("login") || lower.includes("register") || lower.includes("user")) return "Authentication";
  if (lower.includes("payment") || lower.includes("checkout") || lower.includes("cart") || lower.includes("order")) return "Commerce";
  if (lower.includes("product") || lower.includes("catalog") || lower.includes("category") || lower.includes("search")) return "Catalog";
  if (lower.includes("blog") || lower.includes("content") || lower.includes("cms") || lower.includes("page")) return "Content";
  if (lower.includes("email") || lower.includes("notif") || lower.includes("message") || lower.includes("alert")) return "Notifications";
  if (lower.includes("api") || lower.includes("integrat") || lower.includes("webhook") || lower.includes("third")) return "Integration";
  if (lower.includes("admin") || lower.includes("dashboard") || lower.includes("report") || lower.includes("analyt")) return "Admin";
  if (lower.includes("deploy") || lower.includes("ci") || lower.includes("test") || lower.includes("build")) return "DevOps";
  return "Feature";
}

function estimateEffort(title: string, description: string, score: number): string {
  const complexity = (title + " " + description).length;
  if (score >= 3) return "Already done";
  if (complexity > 200) return "2-3 days";
  if (complexity > 100) return "1-2 days";
  return "Few hours";
}

function buildPlan(name: string, root: string, documents: { path: string; summary: string }[], requirements: Requirement[]): ProjectPlan {
  const keywords = requirements.map((r) => {
    const words = r.title.replace(/[^a-zA-Z0-9\s]/g, "").split(/\s+/).filter((w) => w.length > 3);
    return words.slice(0, 4).join(" ");
  });

  const codebaseScan = searchCodebase(root, keywords);
  const reqScores = new Map<string, number>();
  requirements.forEach((r, i) => {
    const words = r.title.replace(/[^a-zA-Z0-9\s]/g, "").split(/\s+/).filter((w) => w.length > 3);
    const matches = codebaseScan.filter((s) => words.some((w) => s.keyword.toLowerCase().includes(w.toLowerCase())));
    const avgScore = matches.length > 0 ? Math.round(matches.reduce((a, m) => a + m.score, 0) / matches.length) : 0;
    reqScores.set(r.id, avgScore);
  });

  const tasks: Task[] = [];
  let order = 0;

  const priorityOrder = { P0: 0, P1: 1, P2: 2, P3: 3 };

  const sorted = [...requirements].sort((a, b) => {
    const scoreA = reqScores.get(a.id) ?? 0;
    const scoreB = reqScores.get(b.id) ?? 0;
    if (scoreA !== scoreB) return scoreA - scoreB;
    return (priorityOrder[a.priority] ?? 2) - (priorityOrder[b.priority] ?? 2);
  });

  for (const req of sorted) {
    const score = reqScores.get(req.id) ?? 0;
    const cat = categorizeRequirement(req.title, req.description);

    if (score >= 3) {
      tasks.push({
        id: `TASK-${String(order + 1).padStart(3, "0")}`,
        title: req.title,
        description: req.description,
        requirementId: req.id,
        category: cat,
        priority: req.priority,
        status: "completed",
        order: order++,
        dependencies: [],
        estimatedEffort: estimateEffort(req.title, req.description, score),
        files: codebaseScan.find((s) => s.keyword.includes(req.title.substring(0, 10)))?.matches ?? [],
      });
      continue;
    }

    const status: TaskStatus = score === 2 ? "in_progress" : score === 1 ? "blocked" : "pending";

    tasks.push({
      id: `TASK-${String(order + 1).padStart(3, "0")}`,
      title: req.title,
      description: req.description,
      requirementId: req.id,
      category: cat,
      priority: req.priority,
      status,
      order,
      dependencies: [],
      estimatedEffort: estimateEffort(req.title, req.description, score),
      files: codebaseScan.find((s) => s.keyword.includes(req.title.substring(0, 10)))?.matches ?? [],
    });
    order++;
  }

  // Re-order: pending first (P0→P3), then in_progress, then completed
  tasks.sort((a, b) => {
    const statusOrder: Record<TaskStatus, number> = { pending: 0, blocked: 1, in_progress: 2, completed: 3 };
    const sDiff = (statusOrder[a.status] ?? 0) - (statusOrder[b.status] ?? 0);
    if (sDiff !== 0) return sDiff;
    return (priorityOrder[a.priority] ?? 2) - (priorityOrder[b.priority] ?? 2);
  });
  tasks.forEach((t, i) => t.order = i);

  return {
    name,
    documents,
    requirements,
    tasks,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

// ── Tool Definitions ───────────────────────────────────────────

const tools: Tool[] = [
  {
    name: "read_document",
    description: "Read a document file (docx, pdf, txt, md) and return its full text content.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path to the document file" },
      },
      required: ["path"],
    },
  },
  {
    name: "summarize_document",
    description: "Read and auto-summarize a document — extracts key points, requirements, sections.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path to the document file" },
      },
      required: ["path"],
    },
  },
  {
    name: "extract_requirements",
    description: "Parse a document and extract structured requirements with priorities (P0-P3).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path to the document file" },
      },
      required: ["path"],
    },
  },
  {
    name: "create_project_plan",
    description: "Load one or more documents, scan the codebase, and generate a full project plan with gap analysis and prioritized tasks.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Name for this project plan (e.g., 'Shoplycircle MVP')" },
        codebaseRoot: { type: "string", description: "Root path of the codebase to scan" },
        documents: {
          type: "array",
          items: { type: "string" },
          description: "Paths to document files (docx, pdf, txt, md)",
        },
      },
      required: ["name", "codebaseRoot", "documents"],
    },
  },
  {
    name: "gap_analysis",
    description: "Run a fresh analysis comparing requirements against the codebase. Shows what's done, partial, and missing.",
    inputSchema: {
      type: "object",
      properties: {
        planName: { type: "string", description: "Name of an existing plan, or 'active' for the active plan" },
        codebaseRoot: { type: "string", description: "Optional: re-scan codebase if provided" },
      },
      required: ["planName"],
    },
  },
  {
    name: "get_next_task",
    description: "Get the single next task you should work on — based on priority, dependencies, and current progress.",
    inputSchema: {
      type: "object",
      properties: {
        planName: { type: "string", description: "Plan name or 'active'" },
      },
      required: ["planName"],
    },
  },
  {
    name: "mark_task_done",
    description: "Mark a task as completed. The plan will re-evaluate and update the next task.",
    inputSchema: {
      type: "object",
      properties: {
        planName: { type: "string", description: "Plan name or 'active'" },
        taskId: { type: "string", description: "Task ID (e.g., 'TASK-001')" },
      },
      required: ["planName", "taskId"],
    },
  },
  {
    name: "show_roadmap",
    description: "Display the full project roadmap — all tasks grouped by status with priorities.",
    inputSchema: {
      type: "object",
      properties: {
        planName: { type: "string", description: "Plan name or 'active'" },
      },
      required: ["planName"],
    },
  },
  {
    name: "list_plans",
    description: "List all saved project plans.",
    inputSchema: { type: "object", properties: {} },
  },
];

// ── Server Setup ───────────────────────────────────────────────

const server = new Server(
  { name: "mcp-doc-planner", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

function getPlan(state: State, name: string): ProjectPlan {
  const key = name === "active" ? state.activePlan : name;
  if (!key || !state.plans[key]) throw new Error(`Plan not found: ${name}. Available: ${Object.keys(state.plans).join(", ") || "none"}`);
  return state.plans[key];
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });

  switch (name) {
    case "read_document": {
      const filePath = args.path as string;
      if (!existsSync(filePath)) return respond(`File not found: ${filePath}`);
      const { text, meta } = await parseDocument(filePath);
      const metaStr = Object.keys(meta).length ? `\n\n**Metadata:** ${JSON.stringify(meta)}` : "";
      return respond(`## ${basename(filePath)}\n\n**Size:** ${(text.length / 1024).toFixed(1)} KB\n**Chars:** ${text.length}${metaStr}\n\n\`\`\`\n${text.substring(0, 5000)}${text.length > 5000 ? `\n\n... (truncated, ${text.length - 5000} more chars)` : ""}\n\`\`\``);
    }

    case "summarize_document": {
      const filePath = args.path as string;
      if (!existsSync(filePath)) return respond(`File not found: ${filePath}`);
      const { text } = await parseDocument(filePath);
      const lines = text.split("\n").filter((l) => l.trim());
      const words = text.split(/\s+/).length;

      const sections = text.match(/^#{1,3}\s+.*$|^[A-Z][A-Z\s]{2,}:$|^[0-9]+\.\s+[A-Z][^.\n]+/gm)?.map((s) => s.replace(/^#+\s*/, "").replace(/:$/, "").trim()) ?? [];

      const bulletPoints = text.match(/(?:^|\n)[-\*]\s+[^\n]{10,}/g)?.slice(0, 20).map((b) => b.trim().replace(/^[-\*]\s+/, ""));

      const numbers = text.match(/\d+/g)?.map(Number) ?? [];
      const avgNum = numbers.length > 0 ? Math.round(numbers.reduce((a, b) => a + b, 0) / numbers.length) : 0;

      return respond(`## Summary: ${basename(filePath)}\n\n**Stats:** ~${words} words, ~${lines.length} lines, ${sections.length} sections\n\n### Sections\n${sections.length ? sections.map((s) => `  - ${s}`).join("\n") : "  (none detected)"}\n\n### Key Points\n${bulletPoints?.length ? bulletPoints.slice(0, 10).map((p, i) => `  ${i + 1}. ${p.substring(0, 120)}`).join("\n") : "  (auto-extraction found no bullet points)"}\n\n### First 2000 chars\n${text.substring(0, 2000)}`);
    }

    case "extract_requirements": {
      const filePath = args.path as string;
      if (!existsSync(filePath)) return respond(`File not found: ${filePath}`);
      const { text } = await parseDocument(filePath);
      const reqs = extractRequirements(text, basename(filePath));
      const byPriority = { P0: 0, P1: 0, P2: 0, P3: 0 };
      reqs.forEach((r) => byPriority[r.priority]++);
      return respond(`## Requirements: ${basename(filePath)}\n\n**Total:** ${reqs.length}\n**By priority:** P0=${byPriority.P0}, P1=${byPriority.P1}, P2=${byPriority.P2}, P3=${byPriority.P3}\n\n${reqs.map((r) => `  [${r.priority}] ${r.id}: ${r.title}`).join("\n")}`);
    }

    case "create_project_plan": {
      const planName = args.name as string;
      const codebaseRoot = args.codebaseRoot as string;
      const docPaths = args.documents as string[];

      if (!existsSync(codebaseRoot)) return respond(`Codebase root not found: ${codebaseRoot}`);

      const docs: { path: string; summary: string }[] = [];
      let allReqs: Requirement[] = [];
      let reqCounter = 0;

      for (const docPath of docPaths) {
        if (!existsSync(docPath)) return respond(`Document not found: ${docPath}`);
        const { text } = await parseDocument(docPath);
        const reqs = extractRequirements(text, basename(docPath));
        reqs.forEach((r) => { reqCounter++; r.id = `REQ-${String(reqCounter).padStart(3, "0")}`; });
        allReqs.push(...reqs);
        docs.push({
          path: docPath,
          summary: `~${text.split(/\s+/).length} words, ${reqs.length} requirements extracted`,
        });
      }

      if (allReqs.length === 0) {
        allReqs.push({
          id: "REQ-001",
          title: "Review documentation",
          description: "Review the provided documentation to manually extract requirements",
          category: "General",
          priority: "P2",
          source: "auto-generated",
        });
      }

      const plan = buildPlan(planName, codebaseRoot, docs, allReqs);
      const state = loadState();
      state.plans[planName] = plan;
      state.activePlan = planName;
      saveState(state);

      const completed = plan.tasks.filter((t) => t.status === "completed").length;
      const pending = plan.tasks.filter((t) => t.status === "pending").length;
      const blocked = plan.tasks.filter((t) => t.status === "blocked").length;
      const inProgress = plan.tasks.filter((t) => t.status === "in_progress").length;
      const pct = plan.tasks.length > 0 ? Math.round((completed / plan.tasks.length) * 100) : 0;

      return respond(`## Project Plan: "${planName}"\n\n### Summary\n- **Documents loaded:** ${docs.length}\n- **Requirements extracted:** ${allReqs.length}\n- **Tasks generated:** ${plan.tasks.length}\n- **Progress:** ${completed} done / ${inProgress} in progress / ${blocked} blocked / ${pending} pending (${pct}%)\n\n### Priority Breakdown\n- P0 (Critical): ${allReqs.filter((r) => r.priority === "P0").length}\n- P1 (High): ${allReqs.filter((r) => r.priority === "P1").length}\n- P2 (Medium): ${allReqs.filter((r) => r.priority === "P2").length}\n- P3 (Low): ${allReqs.filter((r) => r.priority === "P3").length}\n\n### Next Task\n${plan.tasks.find((t) => t.status === "pending") ? `→ ${plan.tasks.find((t) => t.status === "pending")!.title}` : "🎉 All tasks completed!"}\n\nUse \`show_roadmap\` to see the full plan, or \`get_next_task\` to get your next step.`);
    }

    case "gap_analysis": {
      const state = loadState();
      const plan = getPlan(state, args.planName as string);
      const root = args.codebaseRoot as string | undefined;

      let reanalyzed = plan.tasks;

      if (root && existsSync(root)) {
        const keywords = plan.requirements.map((r) => r.title.replace(/[^a-zA-Z0-9\s]/g, "").split(/\s+/).filter((w) => w.length > 3).slice(0, 4).join(" "));
        const scan = searchCodebase(root, keywords);
        reanalyzed = plan.tasks.map((t) => {
          const words = t.title.replace(/[^a-zA-Z0-9\s]/g, "").split(/\s+/).filter((w) => w.length > 3);
          const matches = scan.filter((s) => words.some((w) => s.keyword.toLowerCase().includes(w.toLowerCase())));
          const score = matches.length > 0 ? Math.round(matches.reduce((a, m) => a + m.score, 0) / matches.length) : 0;
          const newStatus: TaskStatus = score >= 3 ? "completed" : score === 2 ? "in_progress" : score === 1 ? "blocked" : "pending";
          return { ...t, status: newStatus, files: [...new Set([...t.files, ...matches.flatMap((m) => m.matches)])] };
        });
        plan.tasks = reanalyzed;
        plan.updatedAt = new Date().toISOString();
        state.plans[args.planName as string] = plan;
        saveState(state);
      }

      const done = reanalyzed.filter((t) => t.status === "completed");
      const partial = reanalyzed.filter((t) => t.status === "in_progress");
      const blocked = reanalyzed.filter((t) => t.status === "blocked");
      const missing = reanalyzed.filter((t) => t.status === "pending");

      return respond(`## Gap Analysis: "${plan.name}"\n\n### ✅ Done (${done.length})\n${done.map((t) => `  ${t.id}: ${t.title}`).join("\n") || "  none"}\n\n### 🔄 Partial (${partial.length})\n${partial.map((t) => `  ${t.id}: ${t.title}`).join("\n") || "  none"}\n\n### ⛔ Blocked (${blocked.length})\n${blocked.map((t) => `  ${t.id}: ${t.title}`).join("\n") || "  none"}\n\n### ❌ Missing (${missing.length})\n${missing.map((t) => `  ${t.id}: ${t.title}`).join("\n") || "  none"}\n\n### Overall\n- **${done.length}/${reanalyzed.length} tasks complete** (${reanalyzed.length > 0 ? Math.round((done.length / reanalyzed.length) * 100) : 0}%)`);
    }

    case "get_next_task": {
      const state = loadState();
      const plan = getPlan(state, args.planName as string);

      // Find next actionable task: not blocked, not completed, dependencies met
      const actionable = plan.tasks.filter((t) => {
        if (t.status === "completed") return false;
        if (t.status === "blocked") return false;
        const depsMet = t.dependencies.every((depId) => plan.tasks.find((pt) => pt.id === depId)?.status === "completed");
        return depsMet;
      });

      // Prioritize in_progress first, then pending by priority
      const next = actionable.find((t) => t.status === "in_progress") ?? actionable.find((t) => t.status === "pending");

      if (!next) {
        const allDone = plan.tasks.every((t) => t.status === "completed");
        return respond(allDone ? "🎉 All tasks completed! Great work." : "⛔ No actionable tasks — check blocked tasks for dependencies.");
      }

      const pct = plan.tasks.length > 0 ? Math.round((plan.tasks.filter((t) => t.status === "completed").length / plan.tasks.length) * 100) : 0;

      const relatedFiles = next.files.length > 0 ? `\n\n**Related files:**\n${next.files.slice(0, 5).map((f) => `  - ${f}`).join("\n")}` : "";

      return respond(`## Next Task\n\n**${next.id}** [${next.priority}] — ${next.title}\n**Status:** ${next.status}\n**Category:** ${next.category}\n**Est. effort:** ${next.estimatedEffort}\n**Description:** ${next.description}${relatedFiles}\n\n**Progress:** ${pct}% complete\n\n> Use \`mark_task_done\` with plan="${args.planName}" and taskId="${next.id}" when finished.`);
    }

    case "mark_task_done": {
      const state = loadState();
      const plan = getPlan(state, args.planName as string);
      const taskId = args.taskId as string;
      const task = plan.tasks.find((t) => t.id === taskId);
      if (!task) return respond(`Task not found: ${taskId}. Available: ${plan.tasks.map((t) => t.id).join(", ")}`);
      task.status = "completed";
      plan.updatedAt = new Date().toISOString();
      state.plans[args.planName as string] = plan;
      saveState(state);

      const done = plan.tasks.filter((t) => t.status === "completed").length;
      const pct = Math.round((done / plan.tasks.length) * 100);
      const next = plan.tasks.find((t) => t.status === "pending" && t.dependencies.every((d) => plan.tasks.find((pt) => pt.id === d)?.status === "completed"));

      return respond(`✅ **${taskId}** marked complete!\n\n**Progress:** ${done}/${plan.tasks.length} (${pct}%)\n${next ? `\n**Next up:** ${next.title}` : "\n🎉 All tasks complete!"}`);
    }

    case "show_roadmap": {
      const state = loadState();
      const plan = getPlan(state, args.planName as string);

      const completed = plan.tasks.filter((t) => t.status === "completed");
      const inProgress = plan.tasks.filter((t) => t.status === "in_progress");
      const pending = plan.tasks.filter((t) => t.status === "pending");
      const blocked = plan.tasks.filter((t) => t.status === "blocked");
      const pct = plan.tasks.length > 0 ? Math.round((completed.length / plan.tasks.length) * 100) : 0;

      const formatTask = (t: Task) => `  [${t.priority}] ${t.id}: ${t.title} (${t.estimatedEffort})`;

      return respond(`## Roadmap: ${plan.name}\n\n**Progress:** ${completed.length}/${plan.tasks.length} (${pct}%)\n**Created:** ${plan.createdAt}\n**Updated:** ${plan.updatedAt}\n\n---\n### 🔄 In Progress (${inProgress.length})\n${inProgress.map(formatTask).join("\n") || "  (none)"}\n\n### 📋 Pending (${pending.length})\n${pending.map(formatTask).join("\n") || "  (none)"}\n\n### ⛔ Blocked (${blocked.length})\n${blocked.map((t) => `  ${formatTask(t)}${t.dependencies.length ? ` [depends on: ${t.dependencies.join(", ")}]` : ""}`).join("\n") || "  (none)"}\n\n### ✅ Completed (${completed.length})\n${completed.map(formatTask).join("\n") || "  (none)"}`);
    }

    case "list_plans": {
      const state = loadState();
      const plans = Object.entries(state.plans);
      if (plans.length === 0) return respond("No plans saved yet. Use `create_project_plan` to create one.");
      return respond(`## Saved Plans\n\n${plans.map(([name, plan]) => {
        const done = plan.tasks.filter((t) => t.status === "completed").length;
        const pct = plan.tasks.length > 0 ? Math.round((done / plan.tasks.length) * 100) : 0;
        return `  - **${name}**${state.activePlan === name ? " (active)" : ""}: ${plan.tasks.length} tasks, ${pct}% complete`;
      }).join("\n")}`);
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
  console.error("mcp-doc-planner server running on stdio");
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
