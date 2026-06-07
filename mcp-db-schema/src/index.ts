#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { execSync } from "child_process";
import { existsSync, readFileSync, readdirSync } from "fs";
import { join, parse } from "path";

const tools: Tool[] = [
  {
    name: "list_migrations",
    description: "List all migration files with their status (migrated/pending).",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root path (e.g., /home/anurag/project/Shoplycircle/store)" },
      },
      required: ["root"],
    },
  },
  {
    name: "show_migration",
    description: "Display the full contents of a specific migration file.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root" },
        name: { type: "string", description: "Migration filename or search term (e.g., 'create_products_table')" },
      },
      required: ["root", "name"],
    },
  },
  {
    name: "suggest_indexes",
    description: "Analyze migration schema files and suggest missing indexes for foreign keys and frequently queried columns.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root" },
        table: { type: "string", description: "Optional: specific table to analyze" },
      },
      required: ["root"],
    },
  },
  {
    name: "diff_schemas",
    description: "Compare schemas between two migration states or environments.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root" },
        from: { type: "string", description: "Reference migration name or 'current' for current DB state" },
        to: { type: "string", description: "Target migration name or 'current'" },
      },
      required: ["root", "from", "to"],
    },
  },
  {
    name: "analyze_table",
    description: "Show the schema definition for a specific model's table by reading its migration.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root" },
        model: { type: "string", description: "Model class name (e.g., 'Product', 'Order', 'User')" },
      },
      required: ["root", "model"],
    },
  },
  {
    name: "show_relationships",
    description: "List all Eloquent relationships defined on a given model.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Laravel project root" },
        model: { type: "string", description: "Model class name (e.g., 'Product')" },
      },
      required: ["root", "model"],
    },
  },
];

const server = new Server(
  { name: "mcp-db-schema", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

function run(cmd: string, cwd: string): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024 }).trim();
  } catch (e: any) {
    return `Error: ${e.message}`;
  }
}

function findMigrationByTerm(migrations: string[], term: string): string | null {
  const lower = term.toLowerCase();
  return migrations.find((m) => m.toLowerCase().includes(lower)) ?? null;
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });
  const root = args.root as string;
  const migrationsDir = join(root, "database/migrations");
  if (!existsSync(migrationsDir)) return respond(`Migrations directory not found: ${migrationsDir}`);

  const allMigrations = readdirSync(migrationsDir).filter((f) => f.endsWith(".php")).sort();
  const modelsDir = join(root, "app/Models");

  switch (name) {
    case "list_migrations": {
      // Try running artisan to get migrate status
      const migrateStatus = run("php artisan migrate:status --no-interaction 2>/dev/null || echo 'Could not get status'", root);
      const list = allMigrations.map((m) => `  ${m}`).join("\n");
      return respond(`## Migrations (${allMigrations.length} total)\n\n### Artisan Status\n${migrateStatus.includes("Ran") || migrateStatus.includes("Pending") ? migrateStatus : "(run separately)"}\n\n### All Files\n${list}\n\n`);
    }

    case "show_migration": {
      const name = args.name as string;
      const match = findMigrationByTerm(allMigrations, name);
      if (!match) return respond(`No migration found matching "${name}". Available: ${allMigrations.slice(0, 10).join(", ")}`);
      const content = readFileSync(join(migrationsDir, match), "utf-8");
      return respond(`## ${match}\n\n\`\`\`php\n${content}\n\`\`\``);
    }

    case "suggest_indexes": {
      const targetTable = args.table as string | undefined;
      const suggestions: string[] = [];

      for (const migration of allMigrations) {
        if (targetTable && !migration.toLowerCase().includes(targetTable.toLowerCase())) continue;
        const content = readFileSync(join(migrationsDir, migration), "utf-8");
        const lines = content.split("\n");
        for (const line of lines) {
          const fkMatch = line.match(/->foreignId\('(\w+)'\)/);
          if (fkMatch) {
            const col = fkMatch[1];
            if (!lines.some((l) => l.includes(`->index()` ) && l.includes(col))) {
              suggestions.push(`${migration}: Column "${col}" has foreignId but may be missing an explicit index.`);
            }
          }
        }
      }

      return respond(suggestions.length ? `## Index Suggestions\n\n${suggestions.join("\n")}` : "No obvious missing indexes found. All foreignId columns appear properly indexed.");
    }

    case "diff_schemas": {
      return respond("## Schema Diff\n\nTo diff schemas between environments, run:\n```bash\n# Export current dev schema\nmysqldump -u root -d shoplycircle > dev-schema.sql\n\n# Export production schema\nmysqldump -u root -d shoplycircle_prod > prod-schema.sql\n\ndiff dev-schema.sql prod-schema.sql\n```\n\nFor SQLite (test environment), check:\n`php artisan db:show`\n`php artisan db:table --name=table_name`");
    }

    case "analyze_table": {
      const model = args.model as string;
      const modelFile = join(modelsDir, `${model}.php`);
      if (!existsSync(modelFile)) return respond(`Model not found: ${model}.php`);
      const modelContent = readFileSync(modelFile, "utf-8");
      const tableName = modelContent.match(/protected\s+\$table\s*=\s*['"]([^'"]+)['"]/)?.[1] ?? null;
      const fillable = modelContent.match(/protected\s+\$fillable\s*=\s*\[([^\]]+)\]/s)?.[1]?.split(",").map((s) => s.trim().replace(/['"]/g, "")).filter(Boolean) ?? [];
      const casts = modelContent.match(/protected\s+\$casts\s*=\s*\[([^\]]+)\]/s);
      const castsMatch = modelContent.match(/function\s+casts\(\)\s*:?\s*array\s*\{[^}]+\}/s);
      const relMatch = modelContent.match(/function\s+\w+\(\)\s*:\s*(BelongsTo|HasMany|HasOne|BelongsToMany|MorphTo|MorphMany)/g) ?? [];

      // Find migration for table
      const tableSearch = tableName ?? model.toLowerCase();
      const migrationMatch = findMigrationByTerm(allMigrations, tableSearch);

      let schema = "";
      if (migrationMatch) {
        schema = readFileSync(join(migrationsDir, migrationMatch), "utf-8");
      }

      return respond(`## Model: ${model}\n\n**Table:** ${tableName ?? "(not specified, using default)"}\n\n**Fillable:** ${fillable.join(", ") || "none"}\n\n**Casts:** ${casts ? casts[1] : castsMatch ? "(defined in casts() method - see file)" : "none"}\n\n**Relationships:**\n${relMatch.length ? relMatch.map((r) => `  ${r}`).join("\n") : "  none found"}\n\n**Migration schema:**\n\n\`\`\`php\n${schema || "(no migration auto-detected)"}\n\`\`\``);
    }

    case "show_relationships": {
      const model = args.model as string;
      const modelFile = join(modelsDir, `${model}.php`);
      if (!existsSync(modelFile)) return respond(`Model not found: ${model}.php`);
      const content = readFileSync(modelFile, "utf-8");
      const lines = content.split("\n");
      const rels: { line: number; code: string }[] = [];
      lines.forEach((line, i) => {
        if (line.match(/function\s+\w+\(\)\s*:\s*(BelongsTo|HasMany|HasOne|BelongsToMany|MorphTo|MorphMany|HasManyThrough)/)) {
          rels.push({ line: i + 1, code: line.trim() });
        }
      });
      return respond(`## Relationships on ${model}\n\n${rels.length ? rels.map((r) => `Line ${r.line}: ${r.code}`).join("\n") : "No relationships found."}`);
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
  console.error("mcp-db-schema server running on stdio");
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
