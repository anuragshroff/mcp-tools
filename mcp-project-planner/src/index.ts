#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { execSync } from "child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { join, relative, resolve } from "path";

const tools: Tool[] = [
  {
    name: "explore_codebase",
    description: "Explore the codebase structure — list files, read directories, find patterns.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Project root path (e.g., /home/anurag/project/Shoplycircle)" },
        depth: { type: "number", description: "Directory depth to explore. Default: 3", default: 3 },
        include: { type: "string", description: "Glob pattern to include (e.g., '**/*.php')" },
      },
      required: ["root"],
    },
  },
  {
    name: "generate_sitemap",
    description: "Generate a sitemap of routes, models, controllers, and components for a feature area.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Project root path" },
        area: {
          type: "string",
          description: "Feature area to map (e.g., 'orders', 'payments', 'blog')",
        },
      },
      required: ["root", "area"],
    },
  },
  {
    name: "create_feature_plan",
    description: "Given a feature description, analyze the codebase and produce a step-by-step implementation plan with file list.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Project root path" },
        description: { type: "string", description: "Feature description (what needs to be built)" },
        stack: {
          type: "string",
          enum: ["laravel+nextjs", "laravel+react", "nextjs-only", "laravel-only"],
          description: "Tech stack. Default: laravel+nextjs",
        },
      },
      required: ["root", "description"],
    },
  },
  {
    name: "list_pending_tasks",
    description: "Search the project for TODO, FIXME, HACK, XXX comments to find unfinished work.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Project root path" },
      },
      required: ["root"],
    },
  },
  {
    name: "analyze_dependencies",
    description: "List project dependencies, scripts, and configuration summary.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Project root path" },
        projectType: {
          type: "string",
          enum: ["backend", "frontend"],
          description: "Laravel backend or Next.js frontend",
        },
      },
      required: ["root", "projectType"],
    },
  },
];

const server = new Server(
  { name: "mcp-project-planner", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

function run(cmd: string, cwd: string): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024 }).trim();
  } catch (e: any) {
    return `Error: ${e.message}`;
  }
}

function walkDir(dir: string, depth: number, maxDepth: number): string[] {
  if (depth > maxDepth) return [];
  const results: string[] = [];
  try {
    const entries = readdirSync(dir);
    for (const entry of entries) {
      if (entry.startsWith(".") || entry === "node_modules" || entry === "vendor" || entry === ".next" || entry === "dist" || entry === "build") continue;
      const fullPath = join(dir, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        results.push(entry + "/");
        results.push(...walkDir(fullPath, depth + 1, maxDepth).map((s) => entry + "/" + s));
      } else {
        results.push(entry);
      }
    }
  } catch {}
  return results;
}

function findFilesMatching(root: string, pattern: string): string[] {
  try {
    const grep = run(`find ${root} -type f -name "${pattern}" 2>/dev/null | head -100`, root);
    return grep ? grep.split("\n").map((f) => relative(root, f)) : [];
  } catch { return []; }
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });
  const root = args.root as string;

  switch (name) {
    case "explore_codebase": {
      if (!existsSync(root)) return respond(`Directory not found: ${root}`);
      const depth = (args.depth as number) ?? 3;
      const files = walkDir(root, 0, depth);
      const groups: Record<string, number> = {};
      for (const f of files) {
        const ext = f.includes(".") ? f.split(".").pop()! : "(dir)";
        groups[ext] = (groups[ext] ?? 0) + 1;
      }
      const summary = Object.entries(groups).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join("\n");
      return respond(`## Codebase: ${root}\n\n**File counts by type:**\n${summary}\n\n**Top-level contents:**\n${files.slice(0, 80).map((f) => "  " + f).join("\n")}\n${files.length > 80 ? `\n... and ${files.length - 80} more files` : ""}`);
    }

    case "generate_sitemap": {
      if (!existsSync(root)) return respond(`Directory not found: ${root}`);
      const area = args.area as string;
      const areaLower = area.toLowerCase();
      const routes = findFilesMatching(join(root, "routes"), "*");
      const controllers = findFilesMatching(join(root, "app/Http/Controllers"), `*${areaLower}*`);
      const models = findFilesMatching(join(root, "app/Models"), "*");
      const migrations = findFilesMatching(join(root, "database/migrations"), `*${areaLower}*`);
      const frontendPages = findFilesMatching(join(root, "../store-frontend/app"), `*${areaLower}*`);
      const frontendComponents = findFilesMatching(join(root, "../store-frontend/components"), `*${areaLower}*`);

      return respond(`## Sitemap for "${area}"\n\n### Routes\n${routes.length ? routes.map((r) => `  ${r}`).join("\n") : "  (none found)"}\n\n### Controllers\n${controllers.length ? controllers.map((c) => `  ${c}`).join("\n") : "  (none found)"}\n\n### Related Models\n${models.filter((m) => m.toLowerCase().includes(areaLower)).map((m) => `  ${m}`).join("\n") || "  (none found)"}\n\n### Migrations\n${migrations.length ? migrations.map((m) => `  ${m}`).join("\n") : "  (none found)"}\n\n### Frontend Pages\n${frontendPages.length ? frontendPages.map((p) => `  ${p}`).join("\n") : "  (none found)"}\n\n### Frontend Components\n${frontendComponents.length ? frontendComponents.map((c) => `  ${c}`).join("\n") : "  (none found)"}`);
    }

    case "create_feature_plan": {
      if (!existsSync(root)) return respond(`Directory not found: ${root}`);
      const description = args.description as string;
      const stack = (args.stack as string) ?? "laravel+nextjs";

      const backendExists = existsSync(join(root, "artisan"));
      const frontendExists = existsSync(join(root, "../store-frontend/package.json"));
      const existingModels = findFilesMatching(join(root, "app/Models"), "*").map((m) => m.replace(".php", ""));
      const existingControllers = findFilesMatching(join(root, "app/Http/Controllers/Api"), "*");
      const existingRoutes = readdirSync(join(root, "routes")).filter((r) => r.endsWith(".php"));

      return respond(`## Feature Plan\n\n**Description:** ${description}\n**Stack:** ${stack}\n\n### 1. Discovery\n- Backend: ${backendExists ? "Laravel ✅" : "not found ❌"}\n- Frontend: ${frontendExists ? "Next.js ✅" : "not found ❌"}\n\n### 2. Suggested Implementation Order\n\n#### A. Database (if needed)\n1. Create migration\n2. Define schema, indexes, foreign keys\n3. Create model with relations, casts, fillable\n\n#### B. Backend API\n4. Create Form Request (validation)\n5. Create Controller (index/show/store/update/destroy)\n6. Register routes in \`routes/api.php\`\n7. Add tests in \`tests/Feature/Api/\`\n\n#### C. Frontend\n8. Create API service/endpoint\n9. Create page components (list/detail/form)\n10. Wire up with SWR/Inertia\n11. Add navigation links\n\n### 3. Existing Context\n**Models available:** ${existingModels.slice(0, 15).join(", ")}\n**API controllers:** ${existingControllers.slice(0, 10).map((c) => c.replace(".php", "")).join(", ")}\n**Route files:** ${existingRoutes.join(", ")}`);
    }

    case "list_pending_tasks": {
      if (!existsSync(root)) return respond(`Directory not found: ${root}`);
      const todos = run(`grep -rn "TODO\\|FIXME\\|HACK\\|XXX" --include="*.php" --include="*.ts" --include="*.tsx" --include="*.js" --include="*.jsx" ${root} 2>/dev/null | head -80`, root);
      return respond(todos ? `## Pending Tasks\n\n${todos}` : "No TODO/FIXME/HACK/XXX comments found.");
    }

    case "analyze_dependencies": {
      if (!existsSync(root)) return respond(`Directory not found: ${root}`);
      const pType = args.projectType as string;
      if (pType === "backend") {
        const composer = readFileSync(join(root, "composer.json"), "utf-8");
        const pkg = JSON.parse(composer);
        const deps = Object.entries(pkg.require || {}).map(([k, v]) => `  ${k}: ${v}`).join("\n");
        const devDeps = Object.entries(pkg["require-dev"] || {}).map(([k, v]) => `  ${k}: ${v}`).join("\n");
        const scripts = Object.entries(pkg.scripts || {}).map(([k, v]) => `  ${k}: ${v}`).join("\n");
        return respond(`## Backend Dependencies\n\n### Required\n${deps}\n\n### Dev\n${devDeps}\n\n### Scripts\n${scripts}`);
      } else {
        const pkgJson = readFileSync(join(root, "package.json"), "utf-8");
        const pkg = JSON.parse(pkgJson);
        const deps = Object.entries(pkg.dependencies || {}).map(([k, v]) => `  ${k}: ${v}`).join("\n");
        const devDeps = Object.entries(pkg.devDependencies || {}).map(([k, v]) => `  ${k}: ${v}`).join("\n");
        const scripts = Object.entries(pkg.scripts || {}).map(([k, v]) => `  ${k}: ${v}`).join("\n");
        return respond(`## Frontend Dependencies\n\n### Dependencies\n${deps}\n\n### Dev Dependencies\n${devDeps}\n\n### Scripts\n${scripts}`);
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
  console.error("mcp-project-planner server running on stdio");
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
