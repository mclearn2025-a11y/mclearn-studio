// McLearn Media Studio — deploy guard (Mclearn code book)
// Runs automatically before every Cloudflare deploy (wrangler.toml → [build] command).
// Makes sure nothing from preview mode can ship to the live app:
//   1. deletes any preview-shim.js or clip.mp4 sample that landed in public/
//   2. removes <script src="preview-shim.js"></script> from every page
//   3. removes anything between <!-- PREVIEW-ONLY:START --> and <!-- PREVIEW-ONLY:END -->
// Then it checks the result and stops the deploy if any preview code is still there.
import { readdirSync, readFileSync, writeFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const PUBLIC = join(ROOT, "public");
const SHIM_TAG = /[ \t]*<script\b[^>]*\bsrc=["'][^"']*preview-shim\.js["'][^>]*>\s*<\/script>[ \t]*\r?\n?/gi;
const BLOCK = /[ \t]*<!--\s*PREVIEW-ONLY:START\s*-->[\s\S]*?<!--\s*PREVIEW-ONLY:END\s*-->[ \t]*\r?\n?/g;
const PREVIEW_FILES = new Set(["preview-shim.js", "clip.mp4", "worker.js"]); // worker.js belongs at the repo root, never in public/

const changes = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    const rel = p.slice(PUBLIC.length + 1);
    if (dir === PUBLIC && PREVIEW_FILES.has(name)) { rmSync(p); changes.push(`removed public/${rel}`); continue; }
    if (!/\.html?$/i.test(name)) continue;
    const before = readFileSync(p, "utf8");
    const after = before.replace(BLOCK, "").replace(SHIM_TAG, "");
    if (after !== before) { writeFileSync(p, after); changes.push(`cleaned public/${rel}`); }
  }
}
walk(PUBLIC);

// Final check: fail the deploy rather than ship a page that would run in simulated mode.
const leftovers = [];
function check(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { check(p); continue; }
    if (!/\.(html?|js)$/i.test(name)) continue;
    const s = readFileSync(p, "utf8");
    if (/preview-shim\.js|preview\.mclearn-studio\.local|PREVIEW-ONLY/.test(s)) leftovers.push(p.slice(ROOT.length));
  }
}
check(PUBLIC);

if (leftovers.length) {
  console.error("Deploy stopped: preview code is still in " + leftovers.join(", ") + ". Remove it and deploy again.");
  process.exit(1);
}
console.log(changes.length ? "Preview cleanup: " + changes.join("; ") : "Preview cleanup: nothing to remove — live files are clean.");
