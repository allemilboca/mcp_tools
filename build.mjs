#!/usr/bin/env node
// Bundles every MCP server in src/<name>/index.ts into a standalone dist/<name>.js.
// Dependencies are inlined, so each output runs without node_modules.
// Usage: node build.mjs [name ...]   (no names = build all)
import { build } from "esbuild";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SRC = "src";
const IGNORE = new Set(["shared"]); // folders holding shared code, not servers

const all = readdirSync(SRC, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !IGNORE.has(d.name))
  .map((d) => d.name)
  .filter((name) => existsSync(join(SRC, name, "index.ts")));

const requested = process.argv.slice(2);
const unknown = requested.filter((n) => !all.includes(n));
if (unknown.length) {
  console.error(`Unknown server(s): ${unknown.join(", ")}. Available: ${all.join(", ")}`);
  process.exit(1);
}
const targets = requested.length ? requested : all;

await Promise.all(
  targets.map((name) =>
    build({
      entryPoints: [join(SRC, name, "index.ts")],
      outfile: join("dist", `${name}.js`),
      bundle: true,
      platform: "node",
      target: "node24",
      format: "esm",
      minify: true,
      // Some bundled deps are CommonJS and call require(); provide it in the ESM output.
      banner: {
        js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
      },
      logLevel: "info",
    })
  )
);
