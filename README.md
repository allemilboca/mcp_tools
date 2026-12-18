# web-search-mcp

Local stdio MCP server with two tools:

| Tool | Backend | What it returns |
|---|---|---|
| `web_search` | Brave Search API | Numbered results: title, URL, age, snippet (optional extra snippets). Options: `count`, `freshness` (pd/pw/pm/py), `country` |
| `fetch_url` | Jina Reader (`r.jina.ai`) | Page as clean markdown, capped at `max_chars`. If a page is longer, the result says so, and the model can continue reading with `start_char` |

## Setup

```bash
npm install
npm run build
```

Requires Node 20+.

## Environment

| Var | Required | Default |
|---|---|---|
| `BRAVE_API_KEY` | yes | — |
| `JINA_API_KEY` | no (Reader works without a key, with a much lower rate limit) | — |
| `FETCH_MAX_CHARS` | no | `12000` |

## Add to Claude Code

```bash
claude mcp add web-search --scope user \
  -e BRAVE_API_KEY=xxx \
  -e JINA_API_KEY=yyy \
  -e FETCH_MAX_CHARS=8000 \
  -- node /absolute/path/to/web-search-mcp/dist/index.js
```

Or in `.mcp.json` / any MCP client config:

```json
{
  "mcpServers": {
    "web-search": {
      "command": "node",
      "args": ["/absolute/path/to/web-search-mcp/dist/index.js"],
      "env": {
        "BRAVE_API_KEY": "xxx",
        "JINA_API_KEY": "yyy",
        "FETCH_MAX_CHARS": "8000"
      }
    }
  }
}
```

## Test without an LLM

```bash
BRAVE_API_KEY=xxx JINA_API_KEY=yyy npx @modelcontextprotocol/inspector node dist/index.js
```

## Notes

- stdout carries the MCP protocol. Log only with `console.error`.
- Tune `FETCH_MAX_CHARS` to your model's context. With a 64k-token local model, two or three 12k-character pages (roughly 3k tokens each) plus search results fit comfortably. Allowing 50k characters per fetch does not.
