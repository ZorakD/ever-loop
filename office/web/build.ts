import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { build, type Plugin } from "esbuild";

/**
 * Builds EverLoop Studio as a static website in `office/out` (ready for Vercel):
 * - Same React + Three.js studio UI (`next build` with `output: "export"`)
 * - SharedWorker (`office.js`), boot bridge (`boot.js`), and ServiceWorker (`sw.js`)
 * - Public non-private harness assets (`office.bin`) — NEVER includes `topics/`,
 *   `rules/*.md`, `.env`, `.everloop/`, or `BIBLIA-CONCEPTUAL.md` (those are
 *   restored privately into browser IndexedDB from `ZorakD/ever-loop-results`).
 *
 *   npm --prefix office run web
 *   npm --prefix office run web:start
 */

const WEB = import.meta.dirname;
const OFFICE = dirname(WEB);
const ROOT = dirname(OFFICE);
const OUT = join(OFFICE, "out");
const pretend = process.env.EVERLOOP_PRETEND;

if (!process.argv.includes("--keep-page")) {
  rmSync(OUT, { recursive: true, force: true });
  execFileSync(process.execPath, [join(OFFICE, "node_modules/next/dist/bin/next"), "build"], {
    cwd: OFFICE,
    stdio: "inherit",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_EVERLOOP_WEB: "1" },
  });
}

const index = join(OUT, "index.html");
const page = readFileSync(index, "utf8");
const start = '<head><script src="/boot.js"></script>';
if (!page.includes(start)) writeFileSync(index, page.replace("<head>", start));

const HERE: Record<string, string> = {
  fs: "fs",
  "fs/promises": "fs",
  path: "path",
  crypto: "crypto",
  stream: "stream",
  "stream/promises": "stream",
  http: "http",
  child_process: "child_process",
  net: "small",
  tls: "small",
  os: "small",
  url: "small",
  util: "small",
  "timers/promises": "small",
  readline: "small",
  "readline/promises": "small",
};

const node: Plugin = {
  name: "node",
  setup(b) {
    b.onResolve({ filter: /^(node:.+|fs|path|crypto)$/ }, ({ path, importer }) => {
      const name = HERE[path.replace("node:", "")];
      if (!name) return { errors: [{ text: `${path} is not available in browser bundle (${importer})` }] };
      return { path: join(WEB, "node", `${name}.ts`) };
    });
    if (pretend) b.onResolve({ filter: /^\.\/browser\.ts$/ }, () => ({ path: pretend }));
  },
};

const BUILT = String(Date.now());
await build({
  entryPoints: {
    office: join(WEB, "worker.ts"),
    boot: join(WEB, "boot.ts"),
    sw: join(WEB, "sw.ts"),
  },
  outdir: OUT,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome120", "firefox121", "safari17.4"],
  minify: !pretend,
  keepNames: true,
  legalComments: "linked",
  define: {
    BUILT,
    "import.meta.main": "false",
    global: "globalThis",
    __dirname: '"/"',
    "import.meta.dirname": '"/ever-loop/src"',
    "import.meta.url": '"file:///ever-loop/src/index.ts"',
  },
  plugins: [node],
  absWorkingDir: OFFICE,
  nodePaths: [join(OFFICE, "node_modules"), join(ROOT, "node_modules")],
  logLevel: "warning",
});

// Pack ONLY public repository harness files — NEVER private studio content.
const FORBIDDEN_PUBLIC_PREFIX = /^(topics|rules|\.everloop|builds|\.env|BIBLIA-CONCEPTUAL)/i;
const SKIP = /^(\.venv|__pycache__|\.pytest_cache|\.DS_Store|node_modules|results|cache|data|.*\.pyc)$/;
const PUBLIC_ASSET_PATHS = ["package.json", "configs", "lab.yaml", "prompts", "research", "schemas", "skills"] as const;

const files: Array<[string, Buffer]> = [];
const take = (relPath: string) => {
  if (FORBIDDEN_PUBLIC_PREFIX.test(relPath)) {
    throw new Error(`Security block: refused to pack private path "${relPath}" into public office.bin`);
  }
  if (SKIP.test(basename(relPath)) || !existsSync(join(ROOT, relPath))) return;
  const parentDir = dirname(relPath) === "." ? ROOT : join(ROOT, dirname(relPath));
  const entry = readdirSync(parentDir, { withFileTypes: true }).find((d) => d.name === basename(relPath));
  if (!entry) return;
  if (!entry.isDirectory()) {
    files.push([relPath, readFileSync(join(ROOT, relPath))]);
    return;
  }
  for (const name of readdirSync(join(ROOT, relPath)).sort()) take(`${relPath}/${name}`);
};

for (const relPath of PUBLIC_ASSET_PATHS) take(relPath);

const list = Buffer.from(JSON.stringify(files.map(([p, data]) => [p, data.length])));
const length = Buffer.alloc(4);
length.writeUInt32LE(list.length);
writeFileSync(join(OUT, "office.bin"), gzipSync(Buffer.concat([length, list, ...files.map(([, data]) => data)]), { level: 9 }));
console.log(`EverLoop web build ready in ${OUT} (${files.length} public harness files packed; 0 private files).`);
