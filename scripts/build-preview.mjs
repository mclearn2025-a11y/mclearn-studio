// McLearn Media Studio — build the preview copy (Mclearn code book)
// Usage: node scripts/build-preview.mjs
// Makes dist-preview/: the real studio page and the real worker.js, plus preview-shim.js,
// which stands in for Cloudflare storage, the database and Gemini so the page runs on its own.
// Nothing in public/ is changed, so the live app never carries preview code.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const OUT = join(ROOT, "dist-preview");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
cpSync(join(ROOT, "public"), OUT, { recursive: true });
cpSync(join(ROOT, "worker.js"), join(OUT, "worker.js"));
cpSync(join(ROOT, "preview", "preview-shim.js"), join(OUT, "preview-shim.js"));
// Optional sample clip that simulated AI video jobs return.
if (existsSync(join(ROOT, "preview", "clip.mp4"))) cpSync(join(ROOT, "preview", "clip.mp4"), join(OUT, "clip.mp4"));
// The service worker and install files do nothing inside a preview frame.
for (const f of ["sw.js"]) rmSync(join(OUT, f), { force: true });

const BANNER = `<!-- PREVIEW-ONLY:START -->
<div role="note" style="background:#c45d34;color:#fff;padding:10px max(3vw,14px);font-size:.85rem;line-height:1.4">
<strong>Preview mode.</strong> This is the real studio app, but AI art, voices, video and cloud storage are simulated on your device, and nothing is saved when you close the page. Voices play as tones here; in the live app they're real Gemini voices.</div>
<!-- PREVIEW-ONLY:END -->`;

const page = join(OUT, "index.html");
let html = readFileSync(page, "utf8");
if (!/<head[^>]*>/i.test(html) || !/<body[^>]*>/i.test(html)) throw new Error("index.html needs <head> and <body> tags");
// The shim must load before the studio script (end of <body>) so it catches the first API calls.
html = html.replace(/<\/head>/i, `<!-- PREVIEW-ONLY:START --><script src="preview-shim.js"></script><!-- PREVIEW-ONLY:END -->\n</head>`);
html = html.replace(/<body([^>]*)>/i, `<body$1>\n${BANNER}`);
writeFileSync(page, html);
console.log("Preview built in dist-preview/ — index.html, worker.js, preview-shim.js" + (existsSync(join(OUT, "clip.mp4")) ? ", clip.mp4" : " (no sample clip: AI video jobs will show an error in preview)"));
