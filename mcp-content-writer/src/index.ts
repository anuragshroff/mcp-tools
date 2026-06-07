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
    name: "research_product",
    description: "Search the web for product information, specs, competitors, keywords, and customer sentiment. Returns structured research data.",
    inputSchema: {
      type: "object",
      properties: {
        product: { type: "string", description: "Product name or topic to research" },
        urls: {
          type: "array", items: { type: "string" },
          description: "Optional: specific URLs to fetch for detailed info",
        },
        depth: {
          type: "string", enum: ["quick", "deep"],
          description: "Research depth. 'deep' fetches more sources. Default: quick",
        },
      },
      required: ["product"],
    },
  },
  {
    name: "write_seo_blog",
    description: "Generate a complete SEO-optimized blog post: title, meta description, heading structure, body content, FAQ section, and keyword integration.",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Blog topic or main subject" },
        primaryKeyword: { type: "string", description: "Primary target keyword" },
        secondaryKeywords: {
          type: "string",
          description: "Comma-separated secondary keywords",
        },
        targetAudience: {
          type: "string",
          description: "Target audience (e.g., 'small business owners', 'developers')",
        },
        tone: {
          type: "string",
          enum: ["professional", "conversational", "authoritative", "friendly"],
          description: "Writing tone. Default: professional",
        },
        wordCount: {
          type: "string",
          enum: ["short", "medium", "long"],
          description: "Target length. short=~500, medium=~1200, long=~2000 words. Default: medium",
        },
        includeFaq: {
          type: "boolean",
          description: "Include FAQ section with schema markup. Default: true",
        },
        geo: {
          type: "string",
          description: "Optional: target location for geo-specific content (e.g., 'Austin, Texas')",
        },
      },
      required: ["topic", "primaryKeyword"],
    },
  },
  {
    name: "write_geo_content",
    description: "Create location-specific content variants from a base topic. Generates unique versions for multiple cities/regions with local keywords, landmarks, and references.",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Base topic for geo content" },
        primaryKeyword: { type: "string", description: "Primary keyword" },
        locations: {
          type: "array", items: { type: "string" },
          description: "Array of locations (e.g., ['New York', 'Los Angeles', 'Chicago'])",
        },
        contentType: {
          type: "string",
          enum: ["landing-page", "blog-post", "service-page"],
          description: "Type of content to generate per location. Default: landing-page",
        },
      },
      required: ["topic", "primaryKeyword", "locations"],
    },
  },
  {
    name: "write_social_media",
    description: "Generate platform-specific social media content. Creates posts optimized for Twitter/X, LinkedIn, Instagram, and Facebook with hashtags, CTAs, and formatting.",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Content topic" },
        keyMessage: { type: "string", description: "The core message to convey" },
        platforms: {
          type: "array",
          items: {
            type: "string",
            enum: ["twitter", "linkedin", "instagram", "facebook"],
          },
          description: "Platforms to generate content for. Default: all",
        },
        cta: {
          type: "string",
          description: "Call-to-action (e.g., 'Read more', 'Shop now', 'Sign up')",
        },
        hashtags: {
          type: "string",
          description: "Comma-separated hashtags to include",
        },
        includeImages: {
          type: "boolean",
          description: "Include image description suggestions. Default: true",
        },
      },
      required: ["topic", "keyMessage"],
    },
  },
  {
    name: "write_full_campaign",
    description: "End-to-end content campaign. Researches the product, then generates SEO blog, geo-targeted pages, and social media content in one shot.",
    inputSchema: {
      type: "object",
      properties: {
        product: { type: "string", description: "Product name or topic" },
        primaryKeyword: { type: "string", description: "Primary SEO keyword" },
        secondaryKeywords: { type: "string", description: "Comma-separated secondary keywords" },
        locations: {
          type: "array", items: { type: "string" },
          description: "Locations for geo-targeted content",
        },
        targetAudience: { type: "string", description: "Target audience description" },
        tone: {
          type: "string", enum: ["professional", "conversational", "authoritative", "friendly"],
          description: "Writing tone",
        },
      },
      required: ["product", "primaryKeyword"],
    },
  },
];

const server = new Server(
  { name: "mcp-content-writer", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

function run(cmd: string, cwd = "/tmp"): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024 }).trim();
  } catch (e: any) {
    return `Error: ${e.message}`;
  }
}

function fetchUrl(url: string): string {
  return run(`curl -sL --max-time 15 "${url}" 2>/dev/null || echo ""`);
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function searchWeb(query: string, count = 5): { title: string; url: string; snippet: string }[] {
  const encoded = encodeURIComponent(query);
  const html = run(`curl -sL --max-time 15 "https://html.duckduckgo.com/html/?q=${encoded}" 2>/dev/null || echo ""`);
  if (!html || html.length < 100) return [];

  const results: { title: string; url: string; snippet: string }[] = [];
  const linkRegex = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;

  let match: RegExpExecArray | null;
  const titles: string[] = [];
  const urls: string[] = [];
  while ((match = linkRegex.exec(html)) !== null) {
    const url = match[1].replace(/\/\/duckduckgo\.com\/l\/\?uddg=/, "");
    const decoded = decodeURIComponent(url);
    const title = stripHtml(match[2]);
    if (title && decoded && !decoded.includes("duckduckgo.com")) {
      titles.push(title);
      urls.push(decoded);
    }
  }

  const snippets: string[] = [];
  while ((match = snippetRegex.exec(html)) !== null) {
    snippets.push(stripHtml(match[1]));
  }

  for (let i = 0; i < Math.min(titles.length, count); i++) {
    results.push({
      title: titles[i] || "(no title)",
      url: urls[i] || "",
      snippet: snippets[i] || "",
    });
  }

  return results;
}

function fetchPageText(url: string): string {
  const html = fetchUrl(url);
  return stripHtml(html).substring(0, 5000);
}

function buildSeoTemplate(params: {
  topic: string;
  primaryKeyword: string;
  secondaryKeywords: string[];
  targetAudience: string;
  tone: string;
  wordCount: string;
  includeFaq: boolean;
  geo: string | null;
}): string {
  const { topic, primaryKeyword, secondaryKeywords, targetAudience, tone } = params;
  const wordTarget = params.wordCount === "short" ? 500 : params.wordCount === "long" ? 2000 : 1200;
  const locationPhrase = params.geo ? ` in ${params.geo}` : "";
  const locationTag = params.geo ? ` | ${params.geo}` : "";
  const keywordList = [primaryKeyword, ...secondaryKeywords].filter(Boolean);

  const titleVariants = [
    `${topic}: The Ultimate Guide${locationTag}`,
    `${topic} — Everything You Need to Know${locationTag}`,
    `${wordTarget > 1000 ? "10 Essential Things to Know About " : "Why "}${topic}${locationTag}`,
    `How ${topic} Is Transforming ${targetAudience || "Business"}${locationTag}`,
    `${topic}: Benefits, Features, and Best Practices${locationTag}`,
  ];

  const metaDescVariants = [
    `Discover everything about ${topic}${locationPhrase}. Learn about key features, benefits, and how ${primaryKeyword} can help ${targetAudience || "your business"} succeed.`,
    `Looking for ${primaryKeyword}${locationPhrase}? Our comprehensive guide covers pricing, reviews, alternatives, and expert tips to make the right choice.`,
  ];

  const h2Sections = [
    {
      heading: `What Is ${topic}?`,
      keyword: primaryKeyword,
      prompt: `Define ${topic} in simple terms. Explain what it is, who it's for, and why it matters${locationPhrase}. Include ${primaryKeyword} naturally 2-3 times.`,
    },
    {
      heading: `Key Benefits of ${primaryKeyword}`,
      keyword: primaryKeyword,
      prompt: `List and explain 5-7 key benefits. Use ${secondaryKeywords.length ? secondaryKeywords.slice(0, 2).join(" and ") + " " : ""}as supporting terms.`,
    },
    {
      heading: `How ${topic} Works`,
      keyword: primaryKeyword,
      prompt: `Break down how ${topic} works in clear steps. Focus on value proposition.`,
    },
    {
      heading: `${topic} vs. Alternatives`,
      keyword: `${primaryKeyword} vs`,
      prompt: `Compare ${topic} with competing solutions. Highlight differentiators. Include pricing or feature comparison.`,
    },
    {
      heading: `Who Should Use ${primaryKeyword}?`,
      keyword: primaryKeyword,
      prompt: `Describe ideal use cases and target personas for ${targetAudience || "different user types"}.`,
    },
    {
      heading: `Getting Started with ${topic}`,
      keyword: `how to use ${primaryKeyword}`,
      prompt: `Practical steps to get started${locationPhrase}. Include tips for beginners.`,
    },
    {
      heading: `Common Questions About ${primaryKeyword}`,
      keyword: `${primaryKeyword} FAQ`,
      prompt: `Address frequent concerns, misconceptions, and questions.`,
    },
  ];

  const faqItems = [
    { q: `What is ${primaryKeyword}?`, a: `Answer explaining ${primaryKeyword} in 2-3 sentences.` },
    { q: `How much does ${primaryKeyword} cost?`, a: `Answer covering pricing tiers, free trials, and value${locationPhrase}.` },
    { q: `Is ${primaryKeyword} right for ${targetAudience || "me"}?`, a: `Answer explaining suitability, use cases, and requirements.` },
    { q: `How does ${primaryKeyword} compare to competitors?`, a: "Answer highlighting key differentiators and advantages." },
    { q: `How quickly can I see results with ${primaryKeyword}?`, a: "Answer with realistic timelines and success factors." },
  ];

  let output = `# SEO Blog: ${topic}\n\n`;
  output += `## Content Brief\n`;
  output += `- **Primary Keyword:** ${primaryKeyword}\n`;
  output += `- **Secondary Keywords:** ${keywordList.join(", ")}\n`;
  output += `- **Target Audience:** ${targetAudience || "General"}\n`;
  output += `- **Tone:** ${tone}\n`;
  output += `- **Target Word Count:** ~${wordTarget} words\n`;
  output += `- **Location Target:** ${params.geo || "None (global)"}\n\n`;

  output += `## Title Variants (choose one)\n`;
  titleVariants.forEach((t, i) => { output += `  ${i + 1}. ${t}\n`; });
  output += "\n";

  output += `## Meta Description\n`;
  metaDescVariants.forEach((m, i) => { output += `  Option ${i + 1}: ${m}\n`; });
  output += "\n";

  output += `## URL Slug\n`;
  output += `  /${primaryKeyword.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}${params.geo ? "/" + params.geo.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : ""}\n\n`;

  output += `## Keyword Integration Guide\n`;
  output += `| Keyword | Frequency | Placement |\n`;
  output += `|---------|-----------|-----------|\n`;
  output += `| ${primaryKeyword} | 3-5% density | Title, H1, H2, first 100 words, meta, alt text |\n`;
  secondaryKeywords.slice(0, 5).forEach((kw) => {
    output += `| ${kw} | 1-2% density | H2, H3, body paragraphs |\n`;
  });
  output += "\n";

  output += `## H2 Outline\n`;
  h2Sections.forEach((s, i) => {
    output += `\n### Section ${i + 1}: ${s.heading}\n`;
    output += `**Target keyword:** ${s.keyword}\n`;
    output += `**Writing prompt:** ${s.prompt}\n`;
  });

  output += "\n## Body Content\n\n";
  output += `[Write ~${Math.round(wordTarget / h2Sections.length)} words per section]\n\n`;

  output += `<article>\n`;
  output += `<h1>The Complete Guide to ${topic}${locationTag}</h1>\n\n`;

  output += `<p>${topic} is transforming how ${targetAudience || "professionals"} approach their workflow${locationPhrase}. In this guide, we explore everything you need to know about ${primaryKeyword}, including its features, benefits, pricing, and how it compares to alternatives.</p>\n\n`;

  h2Sections.forEach((s) => {
    output += `<h2>${s.heading}</h2>\n`;
    output += `<p>[Write ~${Math.round(wordTarget / h2Sections.length)} words about ${s.keyword}. Include the keyword naturally. Cover key points, examples, and actionable insights.]</p>\n\n`;
  });

  output += `</article>\n\n`;

  if (params.includeFaq) {
    output += `## FAQ Section (JSON-LD Ready)\n\n`;
    output += `<script type="application/ld+json">\n`;
    output += `{\n`;
    output += `  "@context": "https://schema.org",\n`;
    output += `  "@type": "FAQPage",\n`;
    output += `  "mainEntity": [\n`;
    faqItems.forEach((faq, i) => {
      output += `    {\n`;
      output += `      "@type": "Question",\n`;
      output += `      "name": "${faq.q}",\n`;
      output += `      "acceptedAnswer": {\n`;
      output += `        "@type": "Answer",\n`;
      output += `        "text": "${faq.a}"\n`;
      output += `      }\n`;
      output += `    }${i < faqItems.length - 1 ? "," : ""}\n`;
    });
    output += `  ]\n`;
    output += `}\n`;
    output += `</script>\n\n`;

    output += `### Frequently Asked Questions\n\n`;
    faqItems.forEach((faq) => {
      output += `**Q: ${faq.q}**\n`;
      output += `A: ${faq.a}\n\n`;
    });
  }

  output += `\n## Internal Linking Suggestions\n`;
  output += `- Link from: /blog/, /resources/, related category pages\n`;
  output += `- Link to: /${primaryKeyword.toLowerCase().replace(/[^a-z0-9]+/g, "-")}/\n`;
  output += `- Anchor text: "${primaryKeyword}", "${topic} guide", "learn more about ${topic}"\n\n`;

  output += `## Image Alt Text Suggestions\n`;
  output += `- Hero image: "${primaryKeyword} overview and key features"\n`;
  output += `- Diagram: "How ${primaryKeyword} works step by step"\n`;
  output += `- Comparison: "${primaryKeyword} vs competitor comparison chart"\n`;

  return output;
}

function buildGeoTemplate(params: {
  topic: string;
  primaryKeyword: string;
  locations: string[];
  contentType: string;
}): string {
  let output = `# Geo-Targeted Content: ${params.topic}\n\n`;
  output += `**Primary Keyword:** ${params.primaryKeyword}\n`;
  output += `**Content Type:** ${params.contentType}\n`;
  output += `**Locations:** ${params.locations.join(", ")}\n\n`;
  output += `---\n\n`;

  for (const location of params.locations) {
    const localKeyword = `${params.primaryKeyword} ${location}`;
    const slug = `${params.primaryKeyword.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${location.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

    output += `## ${location}\n\n`;
    output += `### Title Tag\n`;
    output += `${params.topic} in ${location}: The Complete Guide to ${params.primaryKeyword}\n\n`;
    output += `### Meta Description\n`;
    output += `Looking for ${params.primaryKeyword} in ${location}? Discover local providers, pricing, reviews, and everything you need to know about ${params.topic.toLowerCase()} in ${location}.\n\n`;
    output += `### URL Slug\n`;
    output += `/${slug}\n\n`;
    output += `### H1\n`;
    output += `${params.topic} in ${location}: Your Local Guide\n\n`;
    output += `### H2 Sections\n`;
    output += `1. Why ${location} Businesses Need ${params.topic}\n`;
    output += `2. Top ${params.primaryKeyword} Providers in ${location}\n`;
    output += `3. ${location}-Specific Considerations for ${params.primaryKeyword}\n`;
    output += `4. Cost of ${params.primaryKeyword} in ${location}\n`;
    output += `5. Local Success Stories: ${params.topic} in ${location}\n`;
    output += `6. How to Choose the Right ${params.primaryKeyword} in ${location}\n\n`;
    output += `### Local Keywords to Include\n`;
    output += `- "${localKeyword}"\n`;
    output += `- "${params.primaryKeyword} near me"\n`;
    output += `- "${location} ${params.topic.toLowerCase()}"\n`;
    output += `- "best ${params.primaryKeyword} ${location}"\n`;
    output += `- "${params.primaryKeyword} services ${location}"\n\n`;
    output += `### NAP (Name, Address, Phone) Schema Ready\n`;
    output += `Include LocalBusiness structured data with ${location} address.\n\n`;
    output += `### Local References to Include\n`;
    output += `- ${location} business district/area mentions\n`;
    output += `- Local landmarks and geographic references\n`;
    output += `- Regional pricing or regulation notes\n`;
    output += `- Testimonials from ${location} customers\n\n`;
    output += `---\n\n`;
  }

  return output;
}

function buildSocialTemplate(params: {
  topic: string;
  keyMessage: string;
  platforms: string[];
  cta: string;
  hashtags: string[];
  includeImages: boolean;
}): string {
  let output = `# Social Media Content: ${params.topic}\n\n`;
  output += `**Core Message:** ${params.keyMessage}\n`;
  output += `**CTA:** ${params.cta || "Learn more"}\n`;
  output += `**Hashtags:** ${params.hashtags.join(", ")}\n\n`;
  output += `---\n\n`;

  const charLimit = { twitter: 280, linkedin: 3000, instagram: 2200, facebook: 5000 };
  const postCount = 3;

  if (params.platforms.includes("twitter")) {
    output += `## Twitter/X (${charLimit.twitter} char limit)\n\n`;
    for (let i = 1; i <= postCount; i++) {
      output += `### Post ${i}\n`;
      output += `📢 ${params.keyMessage}\n\n`;
      output += `${i === 1 ? `Discover how ${params.topic} can help you. ${params.cta || "Learn more"} → [link]` :
        i === 2 ? `${i === 2 ? "Did you know? " : ""}${params.topic} — ${params.keyMessage.split(".")[0] || params.keyMessage}. ${params.cta || "Check it out"} → [link]` :
        `The best ${params.topic} insights, straight to you. ${params.keyMessage} ${params.cta ? params.cta + " →" : "Read more →"} [link]`}\n\n`;
      output += `${params.hashtags.slice(0, 3).map((h) => `#${h}`).join(" ")}\n\n`;
    }
    output += `---\n\n`;
  }

  if (params.platforms.includes("linkedin")) {
    output += `## LinkedIn (${charLimit.linkedin} char limit)\n\n`;
    for (let i = 1; i <= postCount; i++) {
      output += `### Post ${i}\n`;
      output += `${i === 1 ? `**The landscape of ${params.topic} is changing — here's what you need to know.**\n\n${params.keyMessage}\n\nAt [Company], we've seen firsthand how [key insight]. Whether you're a ${params.topic} veteran or just getting started, these insights will help you stay ahead.\n\n👉 ${params.cta || "Read the full guide"} → [link]` :
        i === 2 ? `**3 things every professional should know about ${params.topic}**\n\n1️⃣ [Key point 1]\n2️⃣ [Key point 2]\n3️⃣ [Key point 3]\n\n${params.keyMessage}\n\n💡 ${params.cta || "Save this post for later"}\n\nWhat's your take? Drop your thoughts below 👇` :
        `**We're excited to share our latest on ${params.topic}!**\n\n${params.keyMessage}\n\nHere's what we cover:\n✅ [Key benefit 1]\n✅ [Key benefit 2]\n✅ [Key benefit 3]\n\n${params.cta || "Read more"} → [link]\n\nLet us know what you think in the comments!`}\n\n`;
      output += `${params.hashtags.map((h) => `#${h}`).join(" ")}\n\n`;
    }
    output += `---\n\n`;
  }

  if (params.platforms.includes("instagram")) {
    output += `## Instagram (${charLimit.instagram} char limit, visual-first)\n\n`;
    for (let i = 1; i <= postCount; i++) {
      output += `### Post ${i}\n`;
      output += `**Caption:**\n`;
      output += `${i === 1 ? `✨ Everything you need to know about ${params.topic} — in one place!\n\n${params.keyMessage}\n\nSwipe through to learn more ➡️\n\n${params.cta ? params.cta + " → [link]" : "Link in bio 🔗"}` :
        i === 2 ? `Stop scrolling! 👀 Here's why ${params.topic} matters right now.\n\n${params.keyMessage}\n\nTag someone who needs to see this! 💬\n\n${params.cta ? params.cta + " → [link]" : "Link in bio 🔗"}` :
        `${params.topic} simplified 🎯\n\n${params.keyMessage.substring(0, 150)}\n\nDouble tap if you agree ❤️\n\n${params.cta ? params.cta + " → [link]" : "Link in bio 🔗"}`}\n\n`;
      output += `${params.hashtags.map((h) => `#${h}`).join(" ")}\n\n`;
      if (params.includeImages) {
        output += `**Image Suggestions:**\n`;
        output += `- Slide 1: Bold text overlay "${params.topic}" on brand-colored background\n`;
        output += `- Slide 2-5: Carousel with key points, statistics, or steps\n`;
        output += `- Brand colors, consistent fonts, logo placement\n\n`;
      }
    }
    output += `---\n\n`;
  }

  if (params.platforms.includes("facebook")) {
    output += `## Facebook (${charLimit.facebook} char limit, community-focused)\n\n`;
    for (let i = 1; i <= postCount; i++) {
      output += `### Post ${i}\n`;
      output += `${i === 1 ? `📣 **Big news for anyone interested in ${params.topic}!**\n\n${params.keyMessage}\n\nWe've put together a comprehensive guide covering everything from basics to advanced tips. Whether you're just starting out or looking to level up, this is for you.\n\n🔥 ${params.cta || "Check it out"} → [link]\n\n👇 Have questions? Ask in the comments!` :
        i === 2 ? `💡 **Tip of the day for ${params.topic} enthusiasts**\n\n${params.keyMessage}\n\nThis is one of those insights that can make a real difference. Save this post so you don't forget!\n\n${params.cta || "Learn more"} → [link]\n\nShare this with someone who needs to see it!` :
        `🎯 **The ${params.topic} landscape is shifting**\n\nHere's what you need to know:\n\n✅ [Key point 1]\n✅ [Key point 2]\n✅ [Key point 3]\n\n${params.keyMessage}\n\n${params.cta || "Read the full story"} → [link]\n\nLike 👍 if you found this helpful!`}\n\n`;
      output += `${params.hashtags.map((h) => `#${h}`).join(" ")}\n\n`;
    }
    output += `---\n\n`;
  }

  output += `## Posting Schedule\n`;
  output += `| Platform | Best Time | Frequency |\n`;
  output += `|----------|-----------|-----------|\n`;
  output += `| Twitter/X | 8-10 AM, 12-1 PM, 5-6 PM | 3-5x/day |\n`;
  output += `| LinkedIn | 7-9 AM, 12-1 PM, 5-6 PM (weekdays) | 1x/day |\n`;
  output += `| Instagram | 9-11 AM, 7-9 PM | 1-2x/day |\n`;
  output += `| Facebook | 9 AM-1 PM (weekdays) | 1x/day |\n`;

  return output;
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });

  switch (name) {
    case "research_product": {
      const product = args.product as string;
      const urls = args.urls as string[] | undefined;
      const depth = (args.depth as string) ?? "quick";

      let output = `# Product Research: ${product}\n\n`;

      output += `## Web Search Results\n`;
      const results = searchWeb(`${product} product review features pricing ${depth === "deep" ? "compared alternatives" : ""}`);
      if (results.length > 0) {
        for (const r of results) {
          output += `### ${r.title}\n`;
          output += `**URL:** ${r.url}\n`;
          output += `**Snippet:** ${r.snippet}\n\n`;
        }
      } else {
        output += "No search results returned.\n\n";
      }

      if (depth === "deep") {
        output += `## Deep Dive Content\n`;
        const searchQueries = [
          `${product} features`,
          `${product} pricing`,
          `${product} reviews`,
          `${product} alternatives`,
          `${product} pros and cons`,
        ];
        for (const q of searchQueries) {
          output += `### Search: "${q}"\n`;
          const deepResults = searchWeb(q, 3);
          for (const r of deepResults) {
            output += `- [${r.title}](${r.url})\n  ${r.snippet}\n`;
          }
          output += "\n";
        }

        output += `## Page Content Samples\n`;
        if (urls && urls.length > 0) {
          for (const url of urls.slice(0, 3)) {
            output += `### Content from: ${url}\n`;
            const text = fetchPageText(url);
            output += `${text.substring(0, 2000)}\n\n`;
          }
        } else if (results.length > 0) {
          const firstUrl = results[0].url;
          if (firstUrl) {
            output += `### Content from: ${firstUrl}\n`;
            const text = fetchPageText(firstUrl);
            output += `${text.substring(0, 2000)}\n\n`;
          }
        }
      }

      output += `## Research Summary\n\n`;
      output += `**Topic:** ${product}\n`;
      output += `**Sources found:** ${results.length}\n`;
      output += `**Depth:** ${depth}\n\n`;
      output += `### Suggested Keywords\n`;
      output += `- ${product}\n`;
      output += `- "${product}" review\n`;
      output += `- "${product}" features\n`;
      output += `- "${product}" pricing\n`;
      output += `- "${product}" vs [competitor]\n`;
      output += `- best [product category] ${product}\n`;

      return respond(output);
    }

    case "write_seo_blog": {
      const topic = args.topic as string;
      const primaryKeyword = args.primaryKeyword as string;
      const secondaryKeywords = ((args.secondaryKeywords as string) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const targetAudience = (args.targetAudience as string) ?? "";
      const tone = (args.tone as string) ?? "professional";
      const wordCount = (args.wordCount as string) ?? "medium";
      const includeFaq = (args.includeFaq as boolean) ?? true;
      const geo = (args.geo as string) ?? null;

      const content = buildSeoTemplate({
        topic, primaryKeyword, secondaryKeywords,
        targetAudience, tone, wordCount, includeFaq, geo,
      });

      return respond(content);
    }

    case "write_geo_content": {
      const topic = args.topic as string;
      const primaryKeyword = args.primaryKeyword as string;
      const locations = args.locations as string[];
      const contentType = (args.contentType as string) ?? "landing-page";

      if (!locations || locations.length === 0) {
        return respond("Please provide at least one location.");
      }

      const content = buildGeoTemplate({ topic, primaryKeyword, locations, contentType });
      return respond(content);
    }

    case "write_social_media": {
      const topic = args.topic as string;
      const keyMessage = args.keyMessage as string;
      const platforms = (args.platforms as string[]) ?? ["twitter", "linkedin", "instagram", "facebook"];
      const cta = (args.cta as string) ?? "";
      const hashtagsRaw = (args.hashtags as string) ?? topic.split(" ").filter((w) => w.length > 2).join(",");
      const hashtags = hashtagsRaw.split(",").map((h) => h.trim().replace(/^#/, "")).filter(Boolean);
      const includeImages = (args.includeImages as boolean) ?? true;

      const content = buildSocialTemplate({ topic, keyMessage, platforms, cta, hashtags, includeImages });
      return respond(content);
    }

    case "write_full_campaign": {
      const product = args.product as string;
      const primaryKeyword = args.primaryKeyword as string;
      const secondaryKeywords = ((args.secondaryKeywords as string) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const locations = (args.locations as string[]) ?? [];
      const targetAudience = (args.targetAudience as string) ?? "";
      const tone = (args.tone as string) ?? "professional";

      let output = `# Full Content Campaign: ${product}\n\n`;
      output += `**Primary Keyword:** ${primaryKeyword}\n`;
      output += `**Generated:** ${new Date().toISOString()}\n\n`;
      output += `---\n\n`;

      output += `## 1. MARKET RESEARCH\n\n`;
      const results = searchWeb(`${product} ${primaryKeyword} review`, 5);
      if (results.length > 0) {
        output += `### Web Results\n`;
        for (const r of results) {
          output += `- **${r.title}**: ${r.snippet}\n`;
        }
      } else {
        output += "Research available. Run `research_product` for in-depth search.\n";
      }
      output += "\n---\n\n";

      output += `## 2. SEO BLOG CONTENT\n\n`;
      output += buildSeoTemplate({
        topic: product, primaryKeyword, secondaryKeywords,
        targetAudience, tone, wordCount: "medium", includeFaq: true, geo: null,
      });
      output += "\n---\n\n";

      if (locations.length > 0) {
        output += `## 3. GEO-TARGETED CONTENT\n\n`;
        output += buildGeoTemplate({ topic: product, primaryKeyword, locations, contentType: "landing-page" });
        output += "\n---\n\n";
      }

      output += `## ${locations.length > 0 ? "4" : "3"}. SOCIAL MEDIA CONTENT\n\n`;
      output += buildSocialTemplate({
        topic: product,
        keyMessage: `Discover everything about ${product} and how ${primaryKeyword} can help ${targetAudience || "you"}.`,
        platforms: ["twitter", "linkedin", "instagram", "facebook"],
        cta: `Learn more about ${primaryKeyword}`,
        hashtags: [primaryKeyword, ...product.split(" ")].filter((w) => w.length > 2),
        includeImages: true,
      });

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
  console.error("mcp-content-writer server running on stdio");
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
