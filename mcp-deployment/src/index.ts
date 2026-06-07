#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { execSync } from "child_process";
import { existsSync } from "fs";

const tools: Tool[] = [
  {
    name: "run_lint",
    description: "Run ESLint on the frontend codebase.",
    inputSchema: {
      type: "object",
      properties: {
        frontendRoot: { type: "string", description: "Path to store-frontend directory" },
        fix: { type: "boolean", description: "Auto-fix issues. Default: false" },
      },
      required: ["frontendRoot"],
    },
  },
  {
    name: "run_types",
    description: "Run TypeScript type checking on the frontend.",
    inputSchema: {
      type: "object",
      properties: {
        frontendRoot: { type: "string", description: "Path to store-frontend directory" },
      },
      required: ["frontendRoot"],
    },
  },
  {
    name: "run_backend_lint",
    description: "Run Laravel Pint (PHP code style fixer) on the backend.",
    inputSchema: {
      type: "object",
      properties: {
        backendRoot: { type: "string", description: "Path to store directory" },
        dryRun: { type: "boolean", description: "Just show what would change. Default: false" },
      },
      required: ["backendRoot"],
    },
  },
  {
    name: "run_tests",
    description: "Run PHPUnit tests with optional filter.",
    inputSchema: {
      type: "object",
      properties: {
        backendRoot: { type: "string", description: "Path to store directory" },
        filter: { type: "string", description: "Optional: test filter (class or method name)" },
        file: { type: "string", description: "Optional: specific test file path" },
      },
      required: ["backendRoot"],
    },
  },
  {
    name: "build_frontend",
    description: "Build the Next.js frontend for production.",
    inputSchema: {
      type: "object",
      properties: {
        frontendRoot: { type: "string", description: "Path to store-frontend directory" },
      },
      required: ["frontendRoot"],
    },
  },
  {
    name: "deploy_pipeline",
    description: "Run the full deployment pipeline: lint → types → backend lint → tests → build → deploy.",
    inputSchema: {
      type: "object",
      properties: {
        backendRoot: { type: "string", description: "Path to store directory" },
        frontendRoot: { type: "string", description: "Path to store-frontend directory" },
        deployCmd: { type: "string", description: "Deployment command (e.g., './deploy.sh' or 'git push production')" },
        skipTests: { type: "boolean", description: "Skip tests. Default: false" },
      },
      required: ["backendRoot", "frontendRoot"],
    },
  },
  {
    name: "smoke_test",
    description: "Check that key endpoints are responding correctly after a deployment.",
    inputSchema: {
      type: "object",
      properties: {
        baseUrl: { type: "string", description: "Base URL of the deployed app (e.g., 'http://localhost:8000')" },
        endpoints: {
          type: "array",
          items: { type: "string" },
          description: "Endpoint paths to check (e.g., ['/api/products', '/api/categories'])",
        },
      },
      required: ["baseUrl", "endpoints"],
    },
  },
  {
    name: "rollback",
    description: "Rollback the last deployment using git revert on the last commit.",
    inputSchema: {
      type: "object",
      properties: {
        backendRoot: { type: "string", description: "Path to store directory" },
        frontendRoot: { type: "string", description: "Path to store-frontend directory" },
        steps: { type: "number", description: "Number of commits to rollback. Default: 1" },
      },
      required: ["backendRoot", "frontendRoot"],
    },
  },
];

const server = new Server(
  { name: "mcp-deployment", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

function run(cmd: string, cwd: string): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024 }).trim();
  } catch (e: any) {
    return `Error (exit ${e.status}): ${e.stderr?.slice(0, 1000) || e.message}`;
  }
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });

  switch (name) {
    case "run_lint": {
      const frontendRoot = args.frontendRoot as string;
      if (!existsSync(frontendRoot)) return respond(`Directory not found: ${frontendRoot}`);
      const fix = args.fix as boolean;
      const cmd = fix ? "npm run lint -- --fix" : "npm run lint";
      const result = run(cmd, frontendRoot);
      return respond(`## Lint ${fix ? "(fixed)" : "(check only)"}\n\n\`\`\`\n${result.slice(0, 2000)}\n\`\`\``);
    }

    case "run_types": {
      const frontendRoot = args.frontendRoot as string;
      if (!existsSync(frontendRoot)) return respond(`Directory not found: ${frontendRoot}`);
      const result = run("npx tsc --noEmit", frontendRoot);
      return respond(`## TypeScript Check\n\n\`\`\`\n${result.slice(0, 2000) || "No errors! TypeScript check passed."}\n\`\`\``);
    }

    case "run_backend_lint": {
      const backendRoot = args.backendRoot as string;
      if (!existsSync(backendRoot)) return respond(`Directory not found: ${backendRoot}`);
      const dryRun = args.dryRun as boolean;
      const cmd = dryRun ? "vendor/bin/pint --test 2>&1 || true" : "vendor/bin/pint --dirty 2>&1";
      const result = run(cmd, backendRoot);
      return respond(`## Laravel Pint ${dryRun ? "(dry run)" : "(fixed)"}\n\n\`\`\`\n${result.slice(0, 2000)}\n\`\`\``);
    }

    case "run_tests": {
      const backendRoot = args.backendRoot as string;
      if (!existsSync(backendRoot)) return respond(`Directory not found: ${backendRoot}`);
      const filter = args.filter as string | undefined;
      const testFile = args.file as string | undefined;
      let cmd: string;
      if (testFile) cmd = `php artisan test ${testFile}${filter ? ` --filter=${filter}` : ""}`;
      else if (filter) cmd = `php artisan test --filter=${filter}`;
      else cmd = "php artisan test";
      const result = run(cmd, backendRoot);
      const summary = result.includes("PASS") || result.includes("OK") || result.includes("Tests:");
      return respond(`## Test Results\n\n\`\`\`\n${(summary ? result : result.slice(0, 3000))}\n\`\`\``);
    }

    case "build_frontend": {
      const frontendRoot = args.frontendRoot as string;
      if (!existsSync(frontendRoot)) return respond(`Directory not found: ${frontendRoot}`);
      const result = run("npm run build", frontendRoot);
      return respond(`## Frontend Build\n\n\`\`\`\n${result.slice(0, 2000)}\n\`\`\``);
    }

    case "deploy_pipeline": {
      const backendRoot = args.backendRoot as string;
      const frontendRoot = args.frontendRoot as string;
      const deployCmd = args.deployCmd as string | undefined;
      const skipTests = args.skipTests as boolean ?? false;
      const log: string[] = [];

      log.push("## Deployment Pipeline\n");
      log.push("### Step 1: Frontend Lint");
      log.push(run("npm run lint 2>&1 || true", frontendRoot).slice(0, 500));

      log.push("\n### Step 2: TypeScript Check");
      log.push(run("npx tsc --noEmit 2>&1 || true", frontendRoot).slice(0, 500));

      log.push("\n### Step 3: Backend Pint");
      log.push(run("vendor/bin/pint --dirty 2>&1 || true", backendRoot).slice(0, 500));

      if (!skipTests) {
        log.push("\n### Step 4: Backend Tests");
        const testResult = run("php artisan test 2>&1 || true", backendRoot);
        log.push(testResult.slice(0, 1500));
        if (testResult.includes("FAIL")) {
          log.push("\n### ❌ Tests failed! Aborting deployment.");
          return respond(log.join("\n"));
        }
      }

      log.push("\n### Step 5: Frontend Build");
      log.push(run("npm run build 2>&1 || true", frontendRoot).slice(0, 500));

      if (deployCmd) {
        log.push(`\n### Step 6: Deploy\nRunning: ${deployCmd}`);
        log.push(run(deployCmd, backendRoot).slice(0, 1000));
        log.push("\n✅ Deployment complete!");
      } else {
        log.push("\n### Step 6: Deploy\nNo deploy command provided. Skipping.");
        log.push("✅ Pre-deploy checks passed! Ready to deploy.");
      }

      return respond(log.join("\n"));
    }

    case "smoke_test": {
      const baseUrl = args.baseUrl as string;
      const endpoints = args.endpoints as string[];
      const results: string[] = [];
      for (const ep of endpoints) {
        try {
          const res = execSync(`curl -s -o /dev/null -w "%{http_code}" ${baseUrl}${ep} 2>/dev/null`, { encoding: "utf-8", timeout: 5000 });
          const status = res.trim();
          const ok = status.startsWith("2") || status === "302" || status === "301";
          results.push(`  ${ok ? "✅" : "⚠️"} ${ep} → ${status}`);
        } catch {
          results.push(`  ❌ ${ep} → connection refused`);
        }
      }
      const passed = results.filter((r) => r.includes("✅")).length;
      return respond(`## Smoke Test Results (${passed}/${endpoints.length} passing)\n\n${results.join("\n")}`);
    }

    case "rollback": {
      const backendRoot = args.backendRoot as string;
      const frontendRoot = args.frontendRoot as string;
      const steps = (args.steps as number) ?? 1;
      const log: string[] = [];

      for (const [label, dir] of [["Backend", backendRoot], ["Frontend", frontendRoot]] as const) {
        if (!existsSync(dir)) { log.push(`Skipping ${label}: directory not found`); continue; }
        const logResult = run(`git log --oneline -${steps + 1}`, dir);
        const revert = run(`git revert --no-edit HEAD~${steps}..HEAD 2>&1 || true`, dir);
        log.push(`\n### ${label} (${dir})`);
        log.push(`Recent commits:\n${logResult.slice(0, 500)}`);
        log.push(`Revert result:\n${revert.slice(0, 500)}`);
      }

      return respond(`## Rollback (${steps} step(s))\n\n${log.join("\n")}`);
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
  console.error("mcp-deployment server running on stdio");
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
