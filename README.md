# mcp-tools

A collection of local stdio MCP servers. Each server is bundled into one standalone file in `dist/`. All dependencies are inlined, so you can copy that file anywhere and run it with `node`, without `node_modules`.

| Server | Output | Tools |
|---|---|---|
| [web-search](#web-search) | `dist/web-search.js` | `web_search`, `fetch_url` |

## Build

```bash
npm install
npm run build              # type-check, then bundle every server
node build.mjs web-search  # bundle a single server (no type-check)
```

Requires Node 24+. With nvm, run `nvm use` in this folder to pick up the version from `.nvmrc`.

## Adding a server

1. Create `src/<name>/index.ts`, starting with `#!/usr/bin/env node`.
2. Run `npm run build`. `build.mjs` finds every `src/*/index.ts` on its own and writes `dist/<name>.js`.
3. Optionally add a `bin` entry in `package.json` and a section in this README.

Put code that several servers share in `src/shared/`. It is inlined into each bundle that imports it, and it is never built as a server.

---

## web-search

Two tools:

| Tool | Backend | What it returns |
|---|---|---|
| `web_search` | Brave Search API | Numbered results: title, URL, age, snippet (optional extra snippets). Options: `count`, `freshness` (pd/pw/pm/py), `country` |
| `fetch_url` | Jina Reader (`r.jina.ai`) | Page as clean markdown, capped at `max_chars`. If a page is longer, the result says so, and the model can continue reading with `start_char` |

### Environment

| Var | Required | Default |
|---|---|---|
| `BRAVE_API_KEY` | yes | — |
| `JINA_API_KEY` | no (Reader works without a key, with a much lower rate limit) | — |
| `FETCH_MAX_CHARS` | no | `12000` |

### Add to Claude Code

```bash
claude mcp add web-search --scope user \
  -e BRAVE_API_KEY=xxx \
  -e JINA_API_KEY=yyy \
  -e FETCH_MAX_CHARS=8000 \
  -- node /absolute/path/to/mcp-tools/dist/web-search.js
```

Or in `.mcp.json` / any MCP client config:

```json
{
  "mcpServers": {
    "web-search": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-tools/dist/web-search.js"],
      "env": {
        "BRAVE_API_KEY": "xxx",
        "JINA_API_KEY": "yyy",
        "FETCH_MAX_CHARS": "8000"
      }
    }
  }
}
```

### Test without an LLM

```bash
BRAVE_API_KEY=xxx JINA_API_KEY=yyy npx @modelcontextprotocol/inspector node dist/web-search.js
```

### Notes

- stdout carries the MCP protocol. Log only with `console.error`.
- Tune `FETCH_MAX_CHARS` to your model's context. With a 64k-token local model, two or three 12k-character pages (roughly 3k tokens each) plus search results fit comfortably. Allowing 50k characters per fetch does not.
