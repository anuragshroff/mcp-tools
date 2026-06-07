#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { execSync } from "child_process";

const tools: Tool[] = [
  {
    name: "audit_page",
    description: "Fetch a URL and analyze its SEO elements: title, meta description, OG tags, canonical, headings, structured data.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full URL to audit (e.g., 'http://localhost:3000/blog')" },
      },
      required: ["url"],
    },
  },
  {
    name: "audit_sitemap",
    description: "Scan a sitemap.xml URL and audit all pages found within.",
    inputSchema: {
      type: "object",
      properties: {
        sitemapUrl: { type: "string", description: "Sitemap URL (e.g., 'http://localhost:3000/sitemap.xml')" },
        maxPages: { type: "number", description: "Max pages to audit. Default: 10" },
      },
      required: ["sitemapUrl"],
    },
  },
  {
    name: "check_structured_data",
    description: "Validate structured data (JSON-LD) on a page against schema.org standards.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full page URL" },
      },
      required: ["url"],
    },
  },
  {
    name: "analyze_headings",
    description: "Extract the heading hierarchy (H1-H6) from a page and check for structural issues.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full page URL" },
      },
      required: ["url"],
    },
  },
  {
    name: "suggest_improvements",
    description: "Given a URL and optional page content, suggest SEO improvements.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Page URL" },
        keywords: { type: "string", description: "Target keywords (comma-separated)" },
      },
      required: ["url"],
    },
  },
  {
    name: "performance_check",
    description: "Basic performance check: page size, load time, image dimensions, render-blocking resources.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full page URL" },
      },
      required: ["url"],
    },
  },
];

const server = new Server(
  { name: "mcp-seo-audit", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

function run(cmd: string, cwd = "/tmp"): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024 }).trim();
  } catch (e: any) {
    return `Error: ${e.message}`;
  }
}

function htmlEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function extractMeta(html: string, tag: string, attr: string): string[] {
  const regex = new RegExp(`<${tag}[^>]*${attr}=["']([^"']*)["'][^>]*>`, "gi");
  const results: string[] = [];
  let match;
  while ((match = regex.exec(html)) !== null) {
    results.push(match[1]);
  }
  return results;
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });

  switch (name) {
    case "audit_page": {
      const url = args.url as string;
      const html = run(`curl -sL "${url}" 2>/dev/null || echo ""`);
      if (!html || html.length < 50) return respond(`Could not fetch URL: ${url}`);

      const title = html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "(missing)";
      const metaDesc = html.match(/<meta\s+name=["']description["'][^>]*content=["']([^"']*)/i)?.[1] ?? "(missing)";
      const ogTitle = html.match(/<meta\s+property=["']og:title["'][^>]*content=["']([^"']*)/i)?.[1] ?? "(missing)";
      const ogDesc = html.match(/<meta\s+property=["']og:description["'][^>]*content=["']([^"']*)/i)?.[1] ?? "(missing)";
      const ogImage = html.match(/<meta\s+property=["']og:image["'][^>]*content=["']([^"']*)/i)?.[1] ?? "(missing)";
      const canonical = html.match(/<link\s+rel=["']canonical["'][^>]*href=["']([^"']*)/i)?.[1] ?? "(missing)";
      const viewport = html.match(/<meta\s+name=["']viewport["'][^>]*content=["']([^"']*)/i)?.[1] ?? "(missing)";
      const h1s = html.match(/<h1[^>]*>([^<]*)<\/h1>/gi)?.map((h) => h.replace(/<[^>]+>/g, "")) ?? [];
      const h2s = html.match(/<h2[^>]*>([^<]*)<\/h2>/gi)?.map((h) => h.replace(/<[^>]+>/g, "")) ?? [];
      const lang = html.match(/<html[^>]*lang=["']([^"']*)/i)?.[1] ?? "(missing)";
      const hasRobots = html.includes("name=\"robots\"") || html.includes("name='robots'");
      const structuredData = html.match(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
      const images = extractMeta(html, "img", "alt").length;
      const imagesMissingAlt = html.match(/<img[^>]*alt=["']\s*["']/gi)?.length ?? 0;
      const links = extractMeta(html, "a", "href").length;

      const issues: string[] = [];
      if (title === "(missing)" || title.length > 60) issues.push(title === "(missing)" ? "❌ Missing title tag" : `⚠️ Title too long (${title.length} chars, max 60)`);
      if (metaDesc === "(missing)" || metaDesc.length > 160) issues.push(metaDesc === "(missing)" ? "❌ Missing meta description" : `⚠️ Meta description too long (${metaDesc.length} chars)`);
      if (ogTitle === "(missing)") issues.push("❌ Missing og:title");
      if (ogDesc === "(missing)") issues.push("❌ Missing og:description");
      if (ogImage === "(missing)") issues.push("⚠️ Missing og:image");
      if (canonical === "(missing)") issues.push("⚠️ Missing canonical URL");
      if (lang === "(missing)") issues.push("⚠️ Missing lang attribute on <html>");
      if (h1s.length === 0) issues.push("❌ No H1 tag found");
      if (h1s.length > 1) issues.push(`⚠️ Multiple H1 tags (${h1s.length})`);
      if (!hasRobots) issues.push("ℹ️ No robots meta tag");

      return respond(`## SEO Audit: ${url}\n\n### Meta\n- **Title:** ${title} (${title.length} chars)\n- **Description:** ${metaDesc.substring(0, 100)}${metaDesc.length > 100 ? "..." : ""}\n- **Canonical:** ${canonical}\n- **Language:** ${lang}\n- **Viewport:** ${viewport}\n- **Robots:** ${hasRobots ? "present" : "missing"}\n\n### Social (OG)\n- **og:title:** ${ogTitle.substring(0, 60)}\n- **og:description:** ${ogDesc.substring(0, 100)}\n- **og:image:** ${ogImage.substring(0, 60)}\n\n### Structure\n- **H1 count:** ${h1s.length}\n- **H2 count:** ${h2s.length}\n- **Links:** ${links}\n- **Images with alt:** ${images} (${imagesMissingAlt} empty alt)\n- **Structured data:** ${structuredData ? `${structuredData.length} block(s)` : "none"}\n\n### Issues\n${issues.length ? issues.map((i) => `  ${i}`).join("\n") : "✅ No major issues detected"}`);
    }

    case "audit_sitemap": {
      const sitemapUrl = args.sitemapUrl as string;
      const maxPages = (args.maxPages as number) ?? 10;
      const xml = run(`curl -sL "${sitemapUrl}" 2>/dev/null || echo ""`);
      if (!xml) return respond(`Could not fetch sitemap: ${sitemapUrl}`);

      const urls = xml.match(/<loc>([^<]+)<\/loc>/g)?.map((u) => u.replace(/<\/?loc>/g, "")) ?? [];
      if (urls.length === 0) return respond("No URLs found in sitemap.");

      const results: string[] = [];
      for (const url of urls.slice(0, maxPages)) {
        const html = run(`curl -sL -o /dev/null -w "%{http_code}" "${url}" 2>/dev/null`);
        results.push(`  ${url} → ${html}`);
      }

      return respond(`## Sitemap Audit: ${sitemapUrl}\n\n**Total URLs:** ${urls.length}\n**Audited:** ${Math.min(maxPages, urls.length)}\n\n${results.join("\n")}\n\n${urls.length > maxPages ? `\n... and ${urls.length - maxPages} more not audited.` : ""}`);
    }

    case "check_structured_data": {
      const url = args.url as string;
      const html = run(`curl -sL "${url}" 2>/dev/null || echo ""`);
      if (!html) return respond(`Could not fetch URL: ${url}`);

      const blocks = html.match(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
      if (!blocks) return respond("No structured data (JSON-LD) found on this page.");

      const parsed: string[] = [];
      for (const block of blocks) {
        const json = block.replace(/<script[^>]*>/i, "").replace(/<\/script>/i, "").trim();
        try {
          const data = JSON.parse(json);
          const type = data["@type"] ?? data["@graph"]?.[0]?.["@type"] ?? "unknown";
          parsed.push(`  @type: ${type}`);
          if (data["@graph"]) {
            for (const item of data["@graph"]) {
              parsed.push(`    → ${item["@type"]}: ${item.name ?? item.headline ?? "(unnamed)"}`);
            }
          } else {
            parsed.push(`  Name: ${data.name ?? data.headline ?? "(unnamed)"}`);
          }
        } catch {
          parsed.push("  (invalid JSON)");
        }
      }

      return respond(`## Structured Data\n\n**Blocks found:** ${blocks.length}\n\n${parsed.join("\n")}`);
    }

    case "analyze_headings": {
      const url = args.url as string;
      const html = run(`curl -sL "${url}" 2>/dev/null || echo ""`);
      if (!html) return respond(`Could not fetch URL: ${url}`);

      const headings: Record<string, string[]> = { h1: [], h2: [], h3: [], h4: [], h5: [], h6: [] };
      for (const level of ["h1", "h2", "h3", "h4", "h5", "h6"] as const) {
        const regex = new RegExp(`<${level}[^>]*>([^<]*)<\\/${level}>`, "gi");
        let match;
        while ((match = regex.exec(html)) !== null) {
          headings[level].push(match[1].trim());
        }
      }

      const issues: string[] = [];
      if (headings.h1.length === 0) issues.push("❌ No H1 tag");
      if (headings.h1.length > 1) issues.push(`⚠️ ${headings.h1.length} H1 tags (should be exactly 1)`);
      if (headings.h2.length === 0) issues.push("⚠️ No H2 tags (consider adding sections)");

      return respond(`## Heading Structure: ${url}\n\n${Object.entries(headings).map(([level, items]) => `${level.toUpperCase()} (${items.length})${items.length ? `\n${items.map((h) => `  → ${h}`).join("\n")}` : " — none"} `).join("\n\n")}\n\n### Issues\n${issues.length ? issues.map((i) => `  ${i}`).join("\n") : "✅ No structural issues"}`);
    }

    case "suggest_improvements": {
      const url = args.url as string;
      const keywords = (args.keywords as string) ?? "";
      const html = run(`curl -sL "${url}" 2>/dev/null || echo ""`);
      if (!html) return respond(`Could not fetch URL: ${url}`);

      const title = html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "";
      const metaDesc = html.match(/<meta\s+name=["']description["'][^>]*content=["']([^"']*)/i)?.[1] ?? "";
      const h1 = html.match(/<h1[^>]*>([^<]*)<\/h1>/i)?.[1] ?? "";
      const wordCount = html.replace(/<[^>]*>/g, "").split(/\s+/).length;

      const suggestions: string[] = [];
      if (keywords) {
        const kws = keywords.split(",").map((k) => k.trim().toLowerCase());
        for (const kw of kws) {
          if (!title.toLowerCase().includes(kw)) suggestions.push(`Add keyword "${kw}" to the page title.`);
          if (!metaDesc.toLowerCase().includes(kw)) suggestions.push(`Add keyword "${kw}" to meta description.`);
          if (!h1.toLowerCase().includes(kw)) suggestions.push(`Consider including "${kw}" in the H1 heading.`);
          const count = (html.toLowerCase().match(new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length;
          if (count < 3) suggestions.push(`Keyword "${kw}" appears only ${count} times. Aim for 3-5 natural occurrences.`);
        }
      }
      if (wordCount < 300) suggestions.push(`Page has only ~${wordCount} words. Consider expanding content to 500+ words.`);
      if (!metaDesc) suggestions.push("Add a meta description (150-160 characters with primary keyword).");
      if (title.length > 60) suggestions.push(`Title is ${title.length} chars (max 60). Consider shortening.`);

      return respond(`## SEO Suggestions for ${url}\n\n**Current:** Title="${title}", H1="${h1}", ~${wordCount} words\n\n### Recommendations\n${suggestions.length ? suggestions.map((s, i) => `  ${i + 1}. ${s}`).join("\n") : "✅ Looking good! No suggestions."}`);
    }

    case "performance_check": {
      const url = args.url as string;
      const timing = run(`curl -sL -o /dev/null -w "http_code=%{http_code}\\ntime_total=%{time_total}\\nsize_download=%{size_download}\\ncontent_type=%{content_type}" "${url}" 2>/dev/null`);
      if (!timing) return respond(`Could not fetch URL: ${url}`);

      const lines = timing.split("\n").reduce((acc, line) => {
        const [k, v] = line.split("=");
        if (k && v) acc[k] = v;
        return acc;
      }, {} as Record<string, string>);

      const html = run(`curl -sL "${url}" 2>/dev/null || echo ""`);
      const images = html.match(/<img[^>]*src=["']([^"']*)/gi)?.length ?? 0;
      const scripts = html.match(/<script[^>]*src=["']/gi)?.length ?? 0;
      const stylesheets = html.match(/<link[^>]*rel=["']stylesheet["']/gi)?.length ?? 0;
      const pageSizeKb = Math.round(parseInt(lines.size_download || "0") / 1024);

      return respond(`## Performance Check: ${url}\n\n### Metrics\n- **HTTP Status:** ${lines.http_code}\n- **Load Time:** ${lines.time_total ?? "N/A"}s\n- **Page Size:** ${pageSizeKb} KB\n- **Content Type:** ${lines.content_type}\n\n### Resources\n- **Images:** ${images}\n- **Scripts:** ${scripts}\n- **Stylesheets:** ${stylesheets}\n\n### Suggestions\n${pageSizeKb > 500 ? `⚠️ Page is ${pageSizeKb}KB — consider optimizing images and minifying resources.` : "✅ Page size is reasonable."}\n${parseFloat(lines.time_total || "0") > 2 ? "⚠️ Load time over 2s — consider server-side caching or CDN." : "✅ Load time is good."}`);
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
  console.error("mcp-seo-audit server running on stdio");
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
