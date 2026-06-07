#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { execSync } from "child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { join, relative } from "path";

const tools: Tool[] = [
  {
    name: "analyze_source",
    description: "Read a source file and summarize its structure (class, methods, routes, validation) for test generation.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root" },
        file: { type: "string", description: "Relative path to source file (e.g., 'app/Http/Controllers/Api/BlogController.php')" },
      },
      required: ["root", "file"],
    },
  },
  {
    name: "generate_test",
    description: "Generate a PHPUnit test file for a given source file (controller, service, or model).",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root" },
        file: { type: "string", description: "Source file to generate test for" },
        overwrite: { type: "boolean", description: "Overwrite existing test file. Default: false" },
      },
      required: ["root", "file"],
    },
  },
  {
    name: "run_test",
    description: "Run a specific test file or method.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root" },
        filter: { type: "string", description: "Test method or class filter (e.g., 'BlogController' or 'test_can_create_post')" },
        file: { type: "string", description: "Optional: specific test file path" },
      },
      required: ["root", "filter"],
    },
  },
  {
    name: "list_existing_tests",
    description: "List all existing test files grouped by type (Feature/Unit).",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root" },
        filter: { type: "string", description: "Optional: filter by keyword (e.g., 'payment', 'order')" },
      },
      required: ["root"],
    },
  },
  {
    name: "suggest_tests_for_feature",
    description: "Given a feature area, suggest what tests should be written and check what already exists.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root" },
        feature: { type: "string", description: "Feature area (e.g., 'blog', 'payouts', 'orders')" },
      },
      required: ["root", "feature"],
    },
  },
];

const server = new Server(
  { name: "mcp-test-generator", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

function run(cmd: string, cwd: string): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024 }).trim();
  } catch (e: any) {
    return `Error: ${e.message}`;
  }
}

function toPascalCase(str: string): string {
  return str.replace(/[-_]\w/g, (m) => m[1].toUpperCase()).replace(/^[a-z]/, (m) => m.toUpperCase());
}

function toCamelCase(str: string): string {
  return str.replace(/[-_]\w/g, (m) => m[1].toUpperCase());
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });
  const root = args.root as string;

  switch (name) {
    case "analyze_source": {
      const fileRel = args.file as string;
      const fullPath = join(root, fileRel);
      if (!existsSync(fullPath)) return respond(`File not found: ${fullPath}`);
      const content = readFileSync(fullPath, "utf-8");
      const lines = content.split("\n");

      const classMatch = content.match(/(class\s+\w+)/);
      const namespace = content.match(/namespace\s+([^;]+)/)?.[1] ?? "";
      const methods = lines.filter((l) => l.match(/function\s+(public|protected|private)?\s*function\s+(\w+)/));
      const routeMatch = content.match(/use\s+(Illuminate\\Support\\Facades\\Route|Route)\s*;/);
      const modelUsage = content.match(/use\s+App\\Models\\(\w+)/g)?.map((m) => m.replace(/^use\s+App\\Models\\/, "")) ?? [];

      return respond(`## Source: ${fileRel}\n\n**Class:** ${classMatch?.[1] ?? "(unknown)"}\n**Namespace:** ${namespace}\n**Uses Models:** ${modelUsage.join(", ") || "none"}\n\n**Methods:**\n${methods.map((m) => `  ${m.trim()}`).join("\n") || "  (none)"}\n\n**Lines:** ${lines.length}\n\n### Raw\n\`\`\`php\n${content}\n\`\`\``);
    }

    case "generate_test": {
      const fileRel = args.file as string;
      const fullPath = join(root, fileRel);
      if (!existsSync(fullPath)) return respond(`File not found: ${fullPath}`);
      const overwrite = (args.overwrite as boolean) ?? false;
      const content = readFileSync(fullPath, "utf-8");

      // Parse the source to determine test type
      const isController = fileRel.includes("Controller");
      const isService = fileRel.includes("Service");
      const isModel = fileRel.includes("Models/");
      const className = content.match(/(?:final\s+)?(?:class\s+)(\w+)/)?.[1] ?? "UnknownClass";
      const namespace = content.match(/namespace\s+([^;]+)/)?.[1] ?? "App";
      const testNamespace = namespace.replace("App\\", "Tests\\Unit\\");
      const testClassName = `${className}Test`;
      const testPath = isController
        ? `tests/Feature/${className}Test.php`
        : `tests/Unit/${className}Test.php`;

      const fullTestPath = join(root, testPath);
      if (existsSync(fullTestPath) && !overwrite) {
        return respond(`Test already exists at ${testPath}. Use overwrite: true to replace.`);
      }

      const methods = content.match(/(?:public|protected|private)\s+function\s+(\w+)/g)?.map((m) => m.match(/function\s+(\w+)/)![1]) ?? [];

      let testMethods = "";
      if (isController) {
        testMethods = methods
          .filter((m) => !m.startsWith("__"))
          .map((m) => `    public function test_${toCamelCase(m)}_works(): void\n    {\n        \$response = \$this->getJson(route('some.route'));\n        \$response->assertStatus(200);\n    }\n`)
          .join("\n");
        if (!testMethods) {
          testMethods = `    public function test_index_returns_successful_response(): void\n    {\n        \$response = \$this->getJson(route('some.route'));\n        \$response->assertStatus(200);\n    }\n\n    public function test_store_creates_record(): void\n    {\n        \$response = \$this->postJson(route('some.route.store'), []);\n        \$response->assertStatus(201);\n    }\n\n    public function test_show_returns_record(): void\n    {\n        \$response = \$this->getJson(route('some.route.show', 1));\n        \$response->assertStatus(200);\n    }\n\n    public function test_update_modifies_record(): void\n    {\n        \$response = \$this->putJson(route('some.route.update', 1), []);\n        \$response->assertStatus(200);\n    }\n\n    public function test_destroy_removes_record(): void\n    {\n        \$response = \$this->deleteJson(route('some.route.destroy', 1));\n        \$response->assertStatus(200);\n    }\n`;
        }
      } else if (isService) {
        testMethods = `    public function test_service_initializes(): void\n    {\n        \$service = new \\${namespace}\\${className}();\n        \$this->assertInstanceOf(\\${namespace}\\${className}::class, \$service);\n    }\n`;
      } else {
        testMethods = `    public function test_model_has_correct_fillable(): void\n    {\n        \$model = new \\${namespace}\\${className}();\n        \$this->assertIsArray(\$model->getFillable());\n    }\n`;
      }

      const testContent = `<?php

namespace Tests\\Feature;

use Tests\\TestCase;

class ${testClassName} extends TestCase
{
${testMethods}}
`;

      writeFileSync(fullTestPath, testContent);
      return respond(`Test created at ${testPath}\n\n\`\`\`php\n${testContent}\n\`\`\``);
    }

    case "run_test": {
      const filter = args.filter as string;
      const testFile = args.file as string | undefined;
      const cmd = testFile
        ? `php artisan test --filter=${filter} ${testFile}`
        : `php artisan test --filter=${filter}`;
      const result = run(cmd, root);
      return respond(`## Test Results\n\n\`\`\`\n${result.slice(0, 3000)}\n\`\`\``);
    }

    case "list_existing_tests": {
      const filter = args.filter as string | undefined;
      const featureDir = join(root, "tests/Feature");
      const unitDir = join(root, "tests/Unit");

      let featureTests: string[] = [];
      let unitTests: string[] = [];

      if (existsSync(featureDir)) featureTests = readdirSync(featureDir, { recursive: true }).filter((f) => (f as string).endsWith("Test.php")) as string[];
      if (existsSync(unitDir)) unitTests = readdirSync(unitDir, { recursive: true }).filter((f) => (f as string).endsWith("Test.php")) as string[];

      if (filter) {
        const lower = filter.toLowerCase();
        featureTests = featureTests.filter((t) => t.toLowerCase().includes(lower));
        unitTests = unitTests.filter((t) => t.toLowerCase().includes(lower));
      }

      return respond(`## Existing Tests\n\n**Feature (${featureTests.length})**\n${featureTests.map((t) => `  ${t}`).join("\n")}\n\n**Unit (${unitTests.length})**\n${unitTests.map((t) => `  ${t}`).join("\n")}`);
    }

    case "suggest_tests_for_feature": {
      const feature = args.feature as string;
      const lower = feature.toLowerCase();
      const featureDir = join(root, "tests/Feature");
      const existing: string[] = [];
      if (existsSync(featureDir)) {
        const all = readdirSync(featureDir, { recursive: true }) as string[];
        existing.push(...all.filter((t) => t.toLowerCase().includes(lower) && t.endsWith("Test.php")));
      }

      const suggestions = [
        `test_${lower}_index_returns_paginated_results`,
        `test_${lower}_store_creates_new_record`,
        `test_${lower}_store_validates_required_fields`,
        `test_${lower}_show_returns_single_record`,
        `test_${lower}_show_returns_404_for_missing`,
        `test_${lower}_update_modifies_record`,
        `test_${lower}_update_validates_fields`,
        `test_${lower}_destroy_removes_record`,
        `test_${lower}_destroy_returns_404_for_missing`,
        `test_${lower}_requires_authentication`,
        `test_${lower}_requires_authorization_role`,
      ];

      return respond(`## Test Suggestions for "${feature}"\n\n**Already exists (${existing.length}):**\n${existing.length ? existing.map((t) => `  ${t}`).join("\n") : "  none"}\n\n**Suggested tests to write:**\n${suggestions.map((s) => `  - ${s}`).join("\n")}\n\n**Tip:** Run \`generate_test\` with the controller file to auto-create a test scaffold.`);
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
  console.error("mcp-test-generator server running on stdio");
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
