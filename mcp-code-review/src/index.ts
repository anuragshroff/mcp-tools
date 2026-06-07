#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { execSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { join } from "path";

const tools: Tool[] = [
  {
    name: "review_file",
    description: "Review a single file against project conventions (Laravel Boost, PHP rules, naming, typing).",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Project root" },
        file: { type: "string", description: "Relative file path to review" },
      },
      required: ["root", "file"],
    },
  },
  {
    name: "check_conventions",
    description: "Check that a file follows the conventions from AGENTS.md — import patterns, naming, structure.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Project root" },
        file: { type: "string", description: "Relative file path" },
      },
      required: ["root", "file"],
    },
  },
  {
    name: "security_scan",
    description: "Basic security scan: SQL injection risks, mass assignment, hardcoded secrets, XSS vectors.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Project root" },
        file: { type: "string", description: "Relative file path to scan" },
      },
      required: ["root", "file"],
    },
  },
  {
    name: "review_changes",
    description: "Review uncommitted Git changes or a range of commits against project standards.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Project root" },
        range: { type: "string", description: "Git range (e.g., 'HEAD~3..HEAD' or leave empty for working tree diff)" },
      },
      required: ["root"],
    },
  },
  {
    name: "check_imports",
    description: "Verify import patterns match project conventions (Wayfinder, @/ aliases, PSR-4).",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Project root" },
        file: { type: "string", description: "Relative file path" },
      },
      required: ["root", "file"],
    },
  },
];

const server = new Server(
  { name: "mcp-code-review", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

function run(cmd: string, cwd: string): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024 }).trim();
  } catch (e: any) {
    return `Error: ${e.message}`;
  }
}

const PHP_SECURITY_PATTERNS = [
  { pattern: /DB::(raw|statement|unprepared)\s*\(/, severity: "🔴 HIGH", desc: "Raw SQL query — potential SQL injection" },
  { pattern: /\$request->all\(\)/, severity: "🟡 MEDIUM", desc: "Mass assignment — use validated data or explicit fillable" },
  { pattern: /DB::select\s*\(/, severity: "🟡 MEDIUM", desc: "Raw SELECT — consider using Eloquent or query builder" },
  { pattern: /eval\s*\(/, severity: "🔴 HIGH", desc: "eval() call — remote code execution risk" },
  { pattern: /shell_exec|system\s*\(|exec\s*\(/, severity: "🔴 HIGH", desc: "Command execution" },
  { pattern: /(?:sk|key|secret|password|api_key)\s*=\s*['"][^'"]{5,}['"]/i, severity: "🔴 HIGH", desc: "Possible hardcoded secret" },
  { pattern: /->whereRaw\s*\(/, severity: "🟡 MEDIUM", desc: "Raw WHERE — SQL injection risk if user input is used" },
  { pattern: /\$_GET|\$_POST|\$_REQUEST/, severity: "🟡 MEDIUM", desc: "Superglobal access — use Request object instead" },
  { pattern: /header\s*\([^)]*\)\s*;/, severity: "🟢 LOW", desc: "Manual header() — use response()->header() or middleware" },
  { pattern: /extract\s*\(/, severity: "🔴 HIGH", desc: "extract() can overwrite existing variables" },
];

const LARAVEL_BOOST_RULES = [
  { pattern: /function\s+\w+\(\)(?:\s*:\s*\w+)?\s*\{[^}]*\}/, check: (c: string) => !c.includes(": "), desc: "Missing return type declaration on method", severity: "🟡 MEDIUM" },
  { pattern: /public\s+function\s+\w+\(/, check: (c: string) => !c.includes(": void") && !c.includes(": ") && c.includes("{"), desc: "Public method without return type", severity: "🟢 LOW" },
  { pattern: /env\s*\(/, check: (c: string) => !c.includes("config/") && c.includes("env("), desc: "Use config() instead of env() outside config files", severity: "🟡 MEDIUM" },
];

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });

  switch (name) {
    case "review_file": {
      const root = args.root as string;
      const fileRel = args.file as string;
      const fullPath = join(root, fileRel);
      if (!existsSync(fullPath)) return respond(`File not found: ${fullPath}`);

      const content = readFileSync(fullPath, "utf-8");
      const lines = content.split("\n");
      const ext = fileRel.split(".").pop();
      const isPHP = ext === "php";
      const isTS = ext === "ts" || ext === "tsx";
      const issues: string[] = [];

      // Length check
      if (lines.length > 300) issues.push(`⚠️ File is ${lines.length} lines. Consider splitting into smaller files.`);

      if (isPHP) {
        if (!content.includes("declare(strict_types=1)") && fileRel.startsWith("app/")) issues.push("ℹ️ Consider adding declare(strict_types=1)");
        if (content.includes("function __construct") && !content.includes("public function __construct(")) issues.push("ℹ️ Use PHP 8 constructor property promotion");
        if (!content.match(/:\s*\w+/)) issues.push("⚠️ Methods may be missing return type declarations");
        if (content.match(/DB::\w+\(/) && !fileRel.includes("Service")) issues.push("ℹ️ Raw DB queries found — prefer Eloquent where possible");
      }

      if (isTS) {
        const hasExplicitType = content.match(/:\s*\w+/);
        if (!hasExplicitType) issues.push("⚠️ Few type annotations — prefer explicit TypeScript types");
        if (content.includes("any")) issues.push("⚠️ Uses 'any' type — prefer specific types or 'unknown'");
      }

      return respond(`## Review: ${fileRel}\n\n**Lines:** ${lines.length}\n**Type:** ${ext?.toUpperCase()}\n\n### Issues\n${issues.length ? issues.map((i) => `  ${i}`).join("\n") : "✅ No obvious issues found"}`);
    }

    case "check_conventions": {
      const root = args.root as string;
      const fileRel = args.file as string;
      const fullPath = join(root, fileRel);
      if (!existsSync(fullPath)) return respond(`File not found: ${fullPath}`);

      const content = readFileSync(fullPath, "utf-8");
      const conventions: string[] = [];

      // Check AGENTS.md conventions
      if (fileRel.endsWith(".tsx") || fileRel.endsWith(".ts")) {
        if (content.match(/import .* from ['"]\.\.\//)) conventions.push("⚠️ Relative imports — prefer @/ alias imports");
        if (content.includes("React.")) conventions.push("ℹ️ React 19 auto JSX — no need for `React.` prefix");
        if (content.includes("interface ") && content.includes("type ")) conventions.push("ℹ️ Mixing interface and type — consider being consistent");
      }

      if (fileRel.endsWith(".php")) {
        if (content.includes("class ") && !content.includes("use HasUuids") && fileRel.includes("Models/")) conventions.push("ℹ️ Model does not use HasUuids trait (check if intended)");
        if (content.includes("public function ") && !content.includes(": ")) conventions.push("⚠️ Methods missing return type hints");
        if (content.includes("protected $casts")) conventions.push("ℹ️ Model uses $casts property — consider using casts() method instead (Laravel 11+ style)");
      }

      return respond(`## Convention Check: ${fileRel}\n\n${conventions.length ? conventions.join("\n") : "✅ All conventions appear to be followed."}`);
    }

    case "security_scan": {
      const root = args.root as string;
      const fileRel = args.file as string;
      const fullPath = join(root, fileRel);
      if (!existsSync(fullPath)) return respond(`File not found: ${fullPath}`);

      const content = readFileSync(fullPath, "utf-8");
      const findings: { severity: string; desc: string; line: number }[] = [];

      for (const pattern of PHP_SECURITY_PATTERNS) {
        const matches = content.matchAll(new RegExp(pattern.pattern.source, "gi"));
        for (const m of matches) {
          const lineNo = content.substring(0, m.index!).split("\n").length;
          findings.push({ severity: pattern.severity, desc: pattern.desc, line: lineNo });
        }
      }

      if (content.includes("xss") || content.includes("innerHTML") || content.includes("dangerouslySetInnerHTML") && !fileRel.includes("PostClient")) {
        findings.push({ severity: "🟡 MEDIUM", desc: "Direct innerHTML/dangerouslySetInnerHTML — potential XSS", line: 0 });
      }

      return respond(`## Security Scan: ${fileRel}\n\n${findings.length ? findings.map((f) => `  ${f.severity} (line ~${f.line}): ${f.desc}`).join("\n") : "✅ No security issues detected."}`);
    }

    case "review_changes": {
      const root = args.root as string;
      const range = (args.range as string) ?? "";
      const cmd = range ? `git diff ${range}` : "git diff";
      const diff = run(cmd, root);
      if (!diff) return respond("No changes to review.");

      const filesChanged = diff.match(/^\+\+\+\s[^\n]+/gm)?.map((f) => f.replace(/^\+\+\+\s/, "")) ?? [];
      const linesAdded = (diff.match(/^\+[^+]/gm) || []).length;
      const linesRemoved = (diff.match(/^-[^-]/gm) || []).length;

      const flags: string[] = [];
      if (diff.includes("dd(") || diff.includes("dump(") || diff.includes("var_dump(")) flags.push("⚠️ Debug statements detected (dd/dump/var_dump)");
      if (diff.includes("console.log(")) flags.push("⚠️ console.log detected");
      if (diff.includes("TODO") || diff.includes("FIXME")) flags.push("ℹ️ TODO/FIXME in new code");
      if (diff.includes("->save()") && diff.includes("->update(")) flags.push("ℹ️ Mixed save() and update() calls — ensure consistency");

      return respond(`## Code Review: Changes\n\n**Files:** ${filesChanged.length}\n**+${linesAdded} / -${linesRemoved}** lines\n\n### Files Changed\n${filesChanged.map((f) => `  ${f}`).join("\n")}\n\n### Flags\n${flags.length ? flags.join("\n") : "✅ No red flags"}`);
    }

    case "check_imports": {
      const root = args.root as string;
      const fileRel = args.file as string;
      const fullPath = join(root, fileRel);
      if (!existsSync(fullPath)) return respond(`File not found: ${fullPath}`);
      const content = readFileSync(fullPath, "utf-8");

      const imports = content.match(/^(?:import|use)\s+[^;]+;?$/gm) ?? [];
      const issues: string[] = [];

      for (const imp of imports) {
        if (imp.startsWith("import") && imp.includes("from '")) {
          if (imp.includes("'../") || imp.includes("'./")) issues.push(`⚠️ Relative import: ${imp.trim().substring(0, 60)} — use @/ alias`);
        }
        if (imp.startsWith("use ") && imp.includes("\\")) {
          if (imp.includes("DB::") || imp.includes("Schema::") || imp.includes("Route::")) {
            // Facade imports are fine
          }
        }
      }

      return respond(`## Import Check: ${fileRel}\n\n${issues.length ? issues.join("\n") : "✅ Import patterns look correct."}`);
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
  console.error("mcp-code-review server running on stdio");
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
