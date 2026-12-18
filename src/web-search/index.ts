#!/usr/bin/env node
/**
 * web-search-mcp — a small stdio MCP server exposing two tools:
 *   web_search  → Brave Search API (results list: title, url, snippet)
 *   fetch_url   → Jina Reader (page → clean markdown, truncated to a char budget)
 *
 * Env:
 *   BRAVE_API_KEY      required
 *   JINA_API_KEY       optional (Reader works keyless at a much lower rate limit)
 *   FETCH_MAX_CHARS    optional default budget for fetch_url (default 12000)
 *
 * NOTE: stdout is the MCP protocol channel. Log only to stderr.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BRAVE_API_KEY = process.env.BRAVE_API_KEY;
const JINA_API_KEY = process.env.JINA_API_KEY;
const DEFAULT_MAX_CHARS = Number(process.env.FETCH_MAX_CHARS ?? 12000);
const HTTP_TIMEOUT_MS = 30_000;

if (!BRAVE_API_KEY) {
  console.error("[web-search-mcp] BRAVE_API_KEY is not set — web_search will fail.");
}

// ---------- helpers ----------

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });

/** Brave returns snippets with <strong> highlight tags and HTML entities; strip them for the LLM. */
function cleanSnippet(s: string | undefined): string {
  if (!s) return "";
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

async function httpError(res: Response, service: string): Promise<string> {
  const body = (await res.text().catch(() => "")).slice(0, 300);
  if (res.status === 401 || res.status === 403) return `${service}: authentication failed (${res.status}). Check the API key.`;
  if (res.status === 429) return `${service}: rate limited (429). Wait a moment and retry, or reduce request frequency.`;
  return `${service}: HTTP ${res.status} ${res.statusText}. ${body}`;
}

// ---------- Brave ----------

interface BraveWebResult {
  title: string;
  url: string;
  description?: string;
  age?: string;
  extra_snippets?: string[];
}

async function braveSearch(args: {
  query: string;
  count: number;
  freshness?: string;
  country?: string;
  extra_snippets: boolean;
}): Promise<ToolResult> {
  if (!BRAVE_API_KEY) return fail("BRAVE_API_KEY is not configured on the MCP server.");

  const params = new URLSearchParams({ q: args.query, count: String(args.count) });
  if (args.freshness) params.set("freshness", args.freshness);
  if (args.country) params.set("country", args.country);
  if (args.extra_snippets) params.set("extra_snippets", "true");

  const res = await fetch(`https://api.search.brave.com/res/v1/web/search?${params}`, {
    headers: {
      Accept: "application/json",
      "X-Subscription-Token": BRAVE_API_KEY,
    },
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!res.ok) return fail(await httpError(res, "Brave Search"));

  const data = (await res.json()) as { web?: { results?: BraveWebResult[] } };
  const results = data.web?.results ?? [];
  if (results.length === 0) return ok(`No web results for "${args.query}".`);

  const lines = results.map((r, i) => {
    const parts = [`${i + 1}. ${cleanSnippet(r.title)}`, `   URL: ${r.url}`];
    if (r.age) parts.push(`   Age: ${r.age}`);
    const desc = cleanSnippet(r.description);
    if (desc) parts.push(`   ${desc}`);
    for (const extra of r.extra_snippets ?? []) parts.push(`   • ${cleanSnippet(extra)}`);
    return parts.join("\n");
  });

  return ok(
    `Search results for "${args.query}":\n\n${lines.join("\n\n")}\n\n` +
      `Use fetch_url on a result URL to read the full page.`
  );
}

// ---------- Jina Reader ----------

async function jinaFetch(args: { url: string; max_chars: number; start_char: number }): Promise<ToolResult> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-Return-Format": "markdown",
    "X-Retain-Images": "none",
  };
  if (JINA_API_KEY) headers.Authorization = `Bearer ${JINA_API_KEY}`;

  const res = await fetch("https://r.jina.ai/", {
    method: "POST",
    headers,
    body: JSON.stringify({ url: args.url }),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS * 2),
  });
  if (!res.ok) return fail(await httpError(res, "Jina Reader"));

  const json = (await res.json()) as {
    data?: { title?: string; url?: string; content?: string };
  };
  const content = json.data?.content ?? "";
  if (!content.trim()) return fail(`Jina Reader returned no content for ${args.url}.`);

  const total = content.length;
  const start = Math.min(args.start_char, total);
  const end = Math.min(start + args.max_chars, total);
  const slice = content.slice(start, end);

  const header =
    `Title: ${json.data?.title ?? "(none)"}\n` +
    `URL: ${json.data?.url ?? args.url}\n` +
    `Characters ${start}–${end} of ${total}\n\n`;
  const footer =
    end < total
      ? `\n\n[Truncated. Call fetch_url again with start_char=${end} to continue reading.]`
      : "";

  return ok(header + slice + footer);
}

// ---------- server ----------

const server = new McpServer({ name: "web-search-mcp", version: "1.0.0" });

server.registerTool(
  "web_search",
  {
    title: "Web search (Brave)",
    description:
      "Search the web with Brave Search. Returns a numbered list of results with title, URL, " +
      "age and a short snippet. Use for current events, facts that may have changed, docs, prices, etc. " +
      "Snippets are short — call fetch_url on the most relevant URLs to read the actual page.",
    inputSchema: {
      query: z.string().min(1).describe("Search query, ideally 2–8 words."),
      count: z.number().int().min(1).max(20).default(5).describe("Number of results (1–20). Default 5."),
      freshness: z
        .enum(["pd", "pw", "pm", "py"])
        .optional()
        .describe("Limit to results from the past day (pd), week (pw), month (pm) or year (py)."),
      country: z
        .string()
        .length(2)
        .optional()
        .describe("2-letter country code to localize results, e.g. 'SE' or 'US'."),
      extra_snippets: z
        .boolean()
        .default(false)
        .describe("Include up to 5 extra snippets per result (more context, more tokens)."),
    },
  },
  async (args) => {
    try {
      return await braveSearch(args);
    } catch (e) {
      return fail(`web_search failed: ${(e as Error).message}`);
    }
  }
);

server.registerTool(
  "fetch_url",
  {
    title: "Read a web page (Jina Reader)",
    description:
      "Fetch a web page and return its main content as clean markdown (navigation, ads and images stripped). " +
      "Output is capped at max_chars; if the page is longer, the result says so and you can page through " +
      "with start_char. Works for HTML pages and PDFs.",
    inputSchema: {
      url: z.string().url().describe("Absolute http(s) URL to read."),
      max_chars: z
        .number()
        .int()
        .min(500)
        .max(100_000)
        .default(DEFAULT_MAX_CHARS)
        .describe(`Maximum characters to return. Default ${DEFAULT_MAX_CHARS}.`),
      start_char: z
        .number()
        .int()
        .min(0)
        .default(0)
        .describe("Offset to start reading from, for continuing a truncated page."),
    },
  },
  async (args) => {
    try {
      return await jinaFetch(args);
    } catch (e) {
      return fail(`fetch_url failed: ${(e as Error).message}`);
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("[web-search-mcp] running on stdio");
