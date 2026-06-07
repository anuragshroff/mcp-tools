#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  renameSync,
  appendFileSync,
} from "fs";
import { join, resolve } from "path";
import { createHash } from "crypto";

// ── Configuration ─────────────────────────────────────────────

const STORAGE_PATH = resolve(process.env.MCP_MEMORY_PATH || join(process.env.HOME || "/tmp", ".mcp-memory"));
const INDEX_FILE = join(STORAGE_PATH, "index.json");
const LOG_FILE = join(STORAGE_PATH, "changelog.jsonl");
const MAX_CHUNK_SIZE = 1500;
const CHUNK_OVERLAP = 100;
const TOP_K_DEFAULT = 10;
const VOCAB_CAP = 8000;

// ── Types ──────────────────────────────────────────────────────

interface MemoryChunk {
  id: string;
  text: string;
  project: string;
  category: string;
  tags: string[];
  source: string;
  timestamp: string;
  lastAccessed: string;
  accessCount: number;
  tokens: string[];
  vector: Record<string, number>;
  byteSize: number;
}

interface MemoryIndex {
  version: number;
  created: string;
  updated: string;
  chunks: MemoryChunk[];
  vocabulary: string[];
  docCount: number;
  projects: Record<string, { chunkCount: number; lastUpdated: string }>;
}

// ── State ──────────────────────────────────────────────────────

let index: MemoryIndex = {
  version: 1,
  created: new Date().toISOString(),
  updated: new Date().toISOString(),
  chunks: [],
  vocabulary: [],
  docCount: 0,
  projects: {},
};

// ── File I/O ───────────────────────────────────────────────────

function ensureStorage(): void {
  if (!existsSync(STORAGE_PATH)) {
    mkdirSync(STORAGE_PATH, { recursive: true });
  }
}

function loadIndex(): void {
  ensureStorage();
  if (existsSync(INDEX_FILE)) {
    try {
      const data = JSON.parse(readFileSync(INDEX_FILE, "utf-8"));
      const migrated = migrateIndex(data);
      index = migrated;
    } catch (e) {
      console.error("Corrupt index, rebuilding...");
      rebuildIndexFromLog();
    }
  }
}

function saveIndex(): void {
  ensureStorage();
  index.updated = new Date().toISOString();
  writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2));
}

function migrateIndex(data: any): MemoryIndex {
  return {
    version: data.version ?? 1,
    created: data.created ?? new Date().toISOString(),
    updated: data.updated ?? new Date().toISOString(),
    chunks: data.chunks ?? [],
    vocabulary: data.vocabulary ?? [],
    docCount: data.docCount ?? 0,
    projects: data.projects ?? {},
  };
}

function rebuildIndexFromLog(): void {
  index = {
    version: 1,
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
    chunks: [],
    vocabulary: [],
    docCount: 0,
    projects: {},
  };
  if (existsSync(LOG_FILE)) {
    const lines = readFileSync(LOG_FILE, "utf-8").split("\n").filter(Boolean);
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        if (entry.action === "add") {
          const chunk = entry.chunk as MemoryChunk;
          index.chunks.push(chunk);
          updateVocabulary(chunk);
          updateProjectIndex(chunk);
        } else if (entry.action === "delete") {
          index.chunks = index.chunks.filter((c) => c.id !== entry.chunkId);
        } else if (entry.action === "clear") {
          index.chunks = [];
          index.vocabulary = [];
          index.projects = {};
        }
      } catch {}
    }
    index.docCount = index.chunks.length;
  }
  saveIndex();
}

function appendLog(entry: Record<string, unknown>): void {
  ensureStorage();
  appendFileSync(LOG_FILE, JSON.stringify(entry) + "\n");
}

// ── TF-IDF Vector Engine ──────────────────────────────────────

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "in", "on", "at", "to", "for",
  "of", "with", "by", "from", "as", "is", "was", "are", "were", "be",
  "been", "being", "have", "has", "had", "do", "does", "did", "will",
  "would", "could", "should", "may", "might", "shall", "can", "need",
  "dare", "ought", "used", "this", "that", "these", "those", "it",
  "its", "they", "them", "their", "we", "us", "our", "you", "your",
  "he", "she", "him", "her", "his", "my", "i", "me", "not", "no",
  "nor", "so", "if", "then", "than", "too", "very", "just", "about",
  "also", "into", "over", "such", "each", "all", "both", "every",
  "some", "any", "more", "most", "other", "only", "own", "same",
  "here", "there", "when", "where", "why", "how", "which", "what",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

function computeTf(tokens: string[]): Record<string, number> {
  const tf: Record<string, number> = {};
  for (const t of tokens) {
    tf[t] = (tf[t] || 0) + 1;
  }
  const len = tokens.length || 1;
  for (const k of Object.keys(tf)) {
    tf[k] = tf[k] / len;
  }
  return tf;
}

function computeIdf(chunks: MemoryChunk[], vocab: string[]): Record<string, number> {
  const idf: Record<string, number> = {};
  const N = chunks.length || 1;
  for (const term of vocab) {
    const df = chunks.filter((c) => c.tokens.includes(term)).length;
    idf[term] = Math.log((N + 1) / (df + 1)) + 1;
  }
  return idf;
}

function cosineSimilarity(a: Record<string, number>, b: Record<string, number>): number {
  let dot = 0, magA = 0, magB = 0;
  for (const k of Object.keys(a)) {
    dot += (a[k] || 0) * (b[k] || 0);
    magA += a[k] * a[k];
  }
  for (const k of Object.keys(b)) {
    magB += b[k] * b[k];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

function updateVocabulary(chunk: MemoryChunk): void {
  const vocabSet = new Set(index.vocabulary);
  for (const t of chunk.tokens) {
    if (t.length > 2) vocabSet.add(t);
  }
  const sorted = [...vocabSet].sort();
  index.vocabulary = sorted.slice(0, VOCAB_CAP);
}

function computeVector(tokens: string[], vocab: string[], idf: Record<string, number>): Record<string, number> {
  const tf = computeTf(tokens);
  const vec: Record<string, number> = {};
  for (const term of vocab) {
    if (tf[term]) {
      vec[term] = tf[term] * (idf[term] || 1);
    }
  }
  return vec;
}

function generateId(): string {
  return createHash("md5").update(Date.now() + Math.random().toString()).digest("hex").substring(0, 12);
}

// ── Chunking ──────────────────────────────────────────────────

function splitIntoChunks(text: string, source: string): string[] {
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 10);
  const chunks: string[] = [];

  for (let para of paragraphs) {
    para = para.trim();
    if (para.length <= MAX_CHUNK_SIZE) {
      chunks.push(para);
    } else {
      const sentences = para.match(/[^.!?\n]+[.!?]+\s*/g) || [para];
      let current = "";
      for (const sentence of sentences) {
        if ((current + sentence).length > MAX_CHUNK_SIZE && current.length > 0) {
          chunks.push(current.trim());
          current = sentence;
        } else {
          current += sentence;
        }
      }
      if (current.trim().length > 10) chunks.push(current.trim());
    }
  }

  if (chunks.length === 0 && text.trim().length > 10) {
    chunks.push(text.trim().substring(0, MAX_CHUNK_SIZE));
  }

  return chunks;
}

// ── Core Memory Operations ────────────────────────────────────

function storeChunks(
  text: string,
  project: string,
  category: string,
  tags: string[],
  source: string,
): MemoryChunk[] {
  const rawChunks = splitIntoChunks(text, source);
  const idf = computeIdf(index.chunks, index.vocabulary);
  const created: MemoryChunk[] = [];

  for (const raw of rawChunks) {
    const tokens = tokenize(raw);
    if (tokens.length < 2) continue;
    const vector = computeVector(tokens, index.vocabulary, idf);
    const chunk: MemoryChunk = {
      id: generateId(),
      text: raw,
      project,
      category,
      tags,
      source,
      timestamp: new Date().toISOString(),
      lastAccessed: new Date().toISOString(),
      accessCount: 0,
      tokens,
      vector,
      byteSize: Buffer.byteLength(raw, "utf-8"),
    };
    index.chunks.push(chunk);
    updateVocabulary(chunk);
    updateProjectIndex(chunk);
    created.push(chunk);
    appendLog({ action: "add", chunk, timestamp: chunk.timestamp });
  }

  index.docCount = index.chunks.length;
  saveIndex();
  return created;
}

function updateProjectIndex(chunk: MemoryChunk): void {
  if (!index.projects[chunk.project]) {
    index.projects[chunk.project] = { chunkCount: 0, lastUpdated: chunk.timestamp };
  }
  index.projects[chunk.project].chunkCount = index.chunks.filter((c) => c.project === chunk.project).length;
  index.projects[chunk.project].lastUpdated = chunk.timestamp;
}

function searchMemory(query: string, options: {
  project?: string;
  category?: string;
  topK?: number;
  minScore?: number;
}): { chunk: MemoryChunk; score: number }[] {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  const idf = computeIdf(index.chunks, index.vocabulary);
  const queryVec = computeVector(queryTokens, index.vocabulary, idf);

  let candidates = [...index.chunks];

  if (options.project) {
    candidates = candidates.filter((c) => c.project === options.project);
  }
  if (options.category) {
    candidates = candidates.filter((c) => c.category === options.category);
  }

  const results: { chunk: MemoryChunk; score: number }[] = [];
  for (const chunk of candidates) {
    const vecSim = cosineSimilarity(queryVec, chunk.vector);

    const tagMatch = options.project || options.category ? 0
      : chunk.tags.filter((t) => query.toLowerCase().includes(t.toLowerCase())).length * 0.1;

    const sourceBoost = chunk.source === "anchored-summary" ? 0.05 : 0;

    const score = vecSim + tagMatch + sourceBoost;

    if (score > (options.minScore ?? 0.01)) {
      results.push({ chunk, score });
    }
  }

  results.sort((a, b) => b.score - a.score);

  const topK = options.topK ?? TOP_K_DEFAULT;
  const top = results.slice(0, topK);

  for (const r of top) {
    r.chunk.accessCount++;
    r.chunk.lastAccessed = new Date().toISOString();
  }
  saveIndex();

  return top;
}

function getProjectSummary(project: string): string {
  const chunks = index.chunks.filter((c) => c.project === project);
  if (chunks.length === 0) return "No data for this project.";

  const byCategory: Record<string, string[]> = {};
  for (const c of chunks) {
    if (!byCategory[c.category]) byCategory[c.category] = [];
    byCategory[c.category].push(c.text);
  }

  const bySource = chunks.reduce((acc, c) => {
    acc[c.source] = (acc[c.source] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  const totalBytes = chunks.reduce((s, c) => s + c.byteSize, 0);
  const lastUpdated = [...chunks].sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0]?.timestamp ?? "unknown";

  let summary = `## Project: ${project}\n`;
  summary += `- **Total chunks:** ${chunks.length}\n`;
  summary += `- **Storage:** ${formatBytes(totalBytes)}\n`;
  summary += `- **Last updated:** ${lastUpdated}\n`;
  summary += `- **Categories:** ${Object.keys(byCategory).length}\n`;
  summary += `- **Sources:** ${Object.entries(bySource).map(([k, v]) => `${k}(${v})`).join(", ")}\n\n`;

  for (const [cat, texts] of Object.entries(byCategory)) {
    summary += `### ${cat}\n`;
    for (const t of texts.slice(0, 5)) {
      summary += `  - ${t.substring(0, 120)}${t.length > 120 ? "..." : ""}\n`;
    }
    if (texts.length > 5) summary += `  - ... and ${texts.length - 5} more\n`;
    summary += "\n";
  }

  return summary;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getStorageStats(): {
  chunks: number;
  projects: number;
  vocabSize: number;
  totalBytes: number;
  storagePath: string;
  diskFree: string;
} {
  const totalBytes = index.chunks.reduce((s, c) => s + c.byteSize, 0);

  let diskFree = "unknown";
  try {
    const { execSync } = require("child_process");
    const out = execSync(`df -k "${STORAGE_PATH}" | tail -1`, { encoding: "utf-8" });
    const parts = out.trim().split(/\s+/);
    if (parts.length >= 4) {
      const availableKB = parseInt(parts[3], 10);
      diskFree = formatBytes(availableKB * 1024);
    }
  } catch {}

  return {
    chunks: index.chunks.length,
    projects: Object.keys(index.projects).length,
    vocabSize: index.vocabulary.length,
    totalBytes,
    storagePath: STORAGE_PATH,
    diskFree,
  };
}

function clearProject(project: string): number {
  const before = index.chunks.length;
  const ids = new Set(index.chunks.filter((c) => c.project === project).map((c) => c.id));
  index.chunks = index.chunks.filter((c) => !ids.has(c.id));

  for (const id of ids) {
    appendLog({ action: "delete", chunkId: id, timestamp: new Date().toISOString() });
  }

  delete index.projects[project];
  index.vocabulary = rebuildVocabulary();
  index.docCount = index.chunks.length;
  saveIndex();

  return before - index.chunks.length;
}

function clearOldMemories(daysOld: number): number {
  const cutoff = Date.now() - daysOld * 24 * 60 * 60 * 1000;
  const before = index.chunks.length;
  const ids = new Set(
    index.chunks.filter((c) => new Date(c.timestamp).getTime() < cutoff && c.source !== "anchored-summary")
      .map((c) => c.id),
  );

  index.chunks = index.chunks.filter((c) => !ids.has(c.id));

  for (const id of ids) {
    appendLog({ action: "delete", chunkId: id, timestamp: new Date().toISOString() });
  }

  index.vocabulary = rebuildVocabulary();
  index.docCount = index.chunks.length;

  const projects = [...new Set(index.chunks.map((c) => c.project))];
  for (const p of projects) {
    const projectChunks = index.chunks.filter((c) => c.project === p);
    index.projects[p] = {
      chunkCount: projectChunks.length,
      lastUpdated: projectChunks.reduce((latest, c) => c.timestamp > latest ? c.timestamp : latest, ""),
    };
  }

  saveIndex();
  return before - index.chunks.length;
}

function archiveTo(newPath: string): number {
  const targetDir = resolve(newPath);
  if (!existsSync(targetDir)) mkdirSync(targetDir, { recursive: true });

  const targetIndex = join(targetDir, "index.json");
  const targetLog = join(targetDir, "changelog.jsonl");

  writeFileSync(targetIndex, JSON.stringify(index, null, 2));

  if (existsSync(LOG_FILE)) {
    const logContent = readFileSync(LOG_FILE, "utf-8");
    writeFileSync(targetLog, logContent);
  }

  return index.chunks.length;
}

function rebuildVocabulary(): string[] {
  const vocabSet = new Set<string>();
  for (const c of index.chunks) {
    for (const t of c.tokens) {
      if (t.length > 2) vocabSet.add(t);
    }
  }
  return [...vocabSet].sort().slice(0, VOCAB_CAP);
}

// ── Seed: Load anchored summary from file ─────────────────────

const ANCHORED_SUMMARY_FILE = join(STORAGE_PATH, "anchored-summary.md");

function loadAnchoredSummary(): string {
  if (existsSync(ANCHORED_SUMMARY_FILE)) {
    return readFileSync(ANCHORED_SUMMARY_FILE, "utf-8");
  }
  return "";
}

function saveAnchoredSummary(text: string): void {
  ensureStorage();
  writeFileSync(ANCHORED_SUMMARY_FILE, text);
}

function ensureSeedMemory(): void {
  const existing = index.chunks.filter((c) => c.source === "anchored-summary");
  if (existing.length > 0) return;

  const summary = loadAnchoredSummary();
  if (summary.length > 50) {
    storeChunks(summary, "Shoplycircle", "Summary", ["anchored-summary", "meta"], "anchored-summary");
    console.error(`Seeded ${summary.length} chars from anchored summary`);
  }
}

// ── Tool Definitions ───────────────────────────────────────────

const tools: Tool[] = [
  {
    name: "store",
    description: "Store a piece of information into memory. Text is automatically chunked, vectorized, and indexed for semantic search.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "The text content to remember" },
        project: { type: "string", description: "Project name (e.g., 'Shoplycircle')" },
        category: { type: "string", description: "Category (e.g., 'Progress', 'Decision', 'Bug', 'Feature', 'Config')" },
        tags: { type: "string", description: "Comma-separated tags for filtering" },
        source: { type: "string", description: "Source identifier (e.g., 'conversation', 'manual')", default: "manual" },
      },
      required: ["text", "project", "category"],
    },
  },
  {
    name: "search",
    description: "Semantic search across all stored memory. Uses TF-IDF cosine similarity to find the most relevant chunks.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Natural language query" },
        project: { type: "string", description: "Filter by project" },
        category: { type: "string", description: "Filter by category" },
        topK: { type: "number", description: "Number of results (default 10)" },
        minScore: { type: "number", description: "Minimum similarity score (0-1, default 0.01)" },
      },
      required: ["query"],
    },
  },
  {
    name: "get_project_status",
    description: "Get a comprehensive project status summary including all stored categories, recent activity, and progress.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Project name (e.g., 'Shoplycircle')" },
      },
      required: ["project"],
    },
  },
  {
    name: "list_projects",
    description: "List all projects with chunk counts and last update timestamps.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "update_anchored_summary",
    description: "Update or append to the anchored summary — the permanent context that persists across sessions. New text is appended to the existing summary.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "New content to append to the anchored summary" },
        replace: { type: "boolean", description: "Replace entire summary instead of appending", default: false },
      },
      required: ["text"],
    },
  },
  {
    name: "show_anchored_summary",
    description: "Retrieve the full anchored summary text as stored in memory.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "memory_stats",
    description: "Show memory storage statistics — total chunks, projects, vocabulary size, byte size, disk usage.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "clear_project",
    description: "Remove all memory chunks for a specific project. Cannot delete anchored-summary source chunks.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Project name to clear" },
      },
      required: ["project"],
    },
  },
  {
    name: "clear_old",
    description: "Remove memory chunks older than N days. Anchored summary chunks are preserved.",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number", description: "Age threshold in days", default: 30 },
      },
      required: ["days"],
    },
  },
  {
    name: "archive",
    description: "Archive the entire memory index to another directory (e.g., an external drive). Data is copied, not moved.",
    inputSchema: {
      type: "object",
      properties: {
        targetPath: { type: "string", description: "Target directory path (e.g., '/mnt/usb/mcp-memory-backup')" },
      },
      required: ["targetPath"],
    },
  },
  {
    name: "move_storage",
    description: "Move the entire memory storage to a new location (e.g., external drive). Data is copied then the old location is cleared. Set MCP_MEMORY_PATH env var after moving.",
    inputSchema: {
      type: "object",
      properties: {
        newPath: { type: "string", description: "New storage directory path (e.g., '/mnt/external/.mcp-memory')" },
      },
      required: ["newPath"],
    },
  },
];

// ── Server ─────────────────────────────────────────────────────

const server = new Server(
  { name: "mcp-memory-server", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

async function handleToolCall(
  name: string,
  args: Record<string, unknown>,
): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });

  switch (name) {
    case "store": {
      const text = args.text as string;
      const project = (args.project as string) || "default";
      const category = (args.category as string) || "General";
      const tags = ((args.tags as string) || "").split(",").map((t) => t.trim()).filter(Boolean);
      const source = (args.source as string) || "manual";

      const chunks = storeChunks(text, project, category, tags, source);
      const totalBytes = chunks.reduce((s, c) => s + c.byteSize, 0);

      return respond(`Stored ${chunks.length} chunk(s) for project "${project}" (${formatBytes(totalBytes)}).\n${chunks.length > 1 ? `First chunk ID: ${chunks[0].id}` : `Chunk ID: ${chunks[0].id}`}`);
    }

    case "search": {
      const query = args.query as string;
      const project = args.project as string | undefined;
      const category = args.category as string | undefined;
      const topK = (args.topK as number) || TOP_K_DEFAULT;
      const minScore = (args.minScore as number) ?? 0.01;

      const results = searchMemory(query, { project, category, topK, minScore });

      if (results.length === 0) {
        return respond("No matching results found.");
      }

      let output = `## Search Results: "${query}"\n`;
      output += results.length === 1
        ? `Found 1 result\n\n`
        : `Found ${results.length} results\n\n`;

      for (let i = 0; i < results.length; i++) {
        const { chunk, score } = results[i];
        const pct = (score * 100).toFixed(1);
        output += `### ${i + 1}. [${pct}% match] — ${chunk.project}/${chunk.category}\n`;
        output += `_ID: ${chunk.id} | Tags: ${chunk.tags.join(", ") || "none"} | ${chunk.timestamp}_\n\n`;
        output += chunk.text.length > 500
          ? chunk.text.substring(0, 500) + "...\n\n"
          : chunk.text + "\n\n";
      }

      return respond(output);
    }

    case "get_project_status": {
      const project = args.project as string;
      return respond(getProjectSummary(project));
    }

    case "list_projects": {
      const projects = Object.entries(index.projects);
      if (projects.length === 0) return respond("No projects stored.");

      const stats = getStorageStats();
      let output = `## Projects (${projects.length})\n\n`;
      output += `**Total chunks:** ${stats.chunks} | **Storage:** ${formatBytes(stats.totalBytes)}\n\n`;

      for (const [name, info] of projects.sort((a, b) => b[1].lastUpdated.localeCompare(a[1].lastUpdated))) {
        output += `- **${name}**: ${info.chunkCount} chunks, last updated ${info.lastUpdated}\n`;
      }

      return respond(output);
    }

    case "update_anchored_summary": {
      const text = args.text as string;
      const replace = (args.replace as boolean) ?? false;

      if (replace) {
        saveAnchoredSummary(text);
        index.chunks = index.chunks.filter((c) => c.source !== "anchored-summary");
        index.vocabulary = rebuildVocabulary();
      } else {
        const existing = loadAnchoredSummary();
        saveAnchoredSummary(existing + "\n\n" + text);
        index.chunks = index.chunks.filter((c) => c.source !== "anchored-summary");
        index.vocabulary = rebuildVocabulary();
      }

      const updated = loadAnchoredSummary();
      const chunks = storeChunks(updated, "Shoplycircle", "Summary", ["anchored-summary", "meta"], "anchored-summary");

      return respond(`Anchored summary ${replace ? "replaced" : "appended"}. Total: ${updated.length} chars across ${chunks.length} chunk(s).`);
    }

    case "show_anchored_summary": {
      const text = loadAnchoredSummary();
      if (!text) return respond("No anchored summary stored yet.");
      const chars = text.length;
      const words = text.split(/\s+/).length;
      return respond(`## Anchored Summary (${formatBytes(chars)} chars, ~${words} words)\n\n${text}`);
    }

    case "memory_stats": {
      const stats = getStorageStats();
      const freqBySource: Record<string, number> = {};
      const freqByCategory: Record<string, number> = {};
      for (const c of index.chunks) {
        freqBySource[c.source] = (freqBySource[c.source] || 0) + 1;
        freqByCategory[c.category] = (freqByCategory[c.category] || 0) + 1;
      }

      return respond(`## Memory Storage Stats\n\n**Storage path:** ${stats.storagePath}\n**Disk free:** ${stats.diskFree}\n\n**Chunks:** ${stats.chunks}\n**Projects:** ${stats.projects}\n**Vocabulary:** ${stats.vocabSize} terms\n**Total size:** ${formatBytes(stats.totalBytes)}\n**Last updated:** ${index.updated}\n\n**By source:**\n${Object.entries(freqBySource).sort((a, b) => b[1] - a[1]).map(([k, v]) => `  - ${k}: ${v}`).join("\n")}\n\n**Top categories:**\n${Object.entries(freqByCategory).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `  - ${k}: ${v}`).join("\n")}`);
    }

    case "clear_project": {
      const project = args.project as string;
      if (project === "Shoplycircle" && index.chunks.some((c) => c.project === "Shoplycircle" && c.source === "anchored-summary")) {
        return respond("Cannot clear Shoplycircle entirely — anchored summary is preserved. Use 'clear_project' with the specific sub-project name, or manually clear anchored summary chunks first.");
      }
      const removed = clearProject(project);
      return respond(`Cleared ${removed} chunk(s) for project "${project}".`);
    }

    case "clear_old": {
      const days = (args.days as number) || 30;
      const removed = clearOldMemories(days);
      return respond(`Removed ${removed} chunk(s) older than ${days} days. Anchored summary preserved.`);
    }

    case "archive": {
      const targetPath = args.targetPath as string;
      const count = archiveTo(targetPath);
      const size = formatBytes(index.chunks.reduce((s, c) => s + c.byteSize, 0));
      return respond(`Archived ${count} chunks (${size}) to ${targetPath}. Original data is untouched.`);
    }

    case "move_storage": {
      const newPath = args.newPath as string;
      const resolved = resolve(newPath);

      if (!existsSync(resolved)) mkdirSync(resolved, { recursive: true });

      const count = archiveTo(resolved);
      const size = formatBytes(index.chunks.reduce((s, c) => s + c.byteSize, 0));

      return respond(`Data copied to ${resolved} (${count} chunks, ${size}).\n\nTo complete the move:\n1. Set MCP_MEMORY_PATH=${resolved} in your environment\n2. Restart opencode\n3. The old storage at ${STORAGE_PATH} can then be removed manually.\n\nNote: The old directory still contains the original data until you delete it.`);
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
  loadIndex();
  ensureSeedMemory();

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`mcp-memory-server running. Storage: ${STORAGE_PATH}`);
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
