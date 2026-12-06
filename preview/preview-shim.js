// McLearn Media Studio — PREVIEW MODE (Mclearn code book)
// Lives in preview/, never in public/, so Cloudflare never ships it.
// `node scripts/build-preview.mjs` puts it next to a copy of the page in dist-preview/.
// Runs the real worker.js inside the browser with simulated storage, database and AI,
// so the real studio page can be tested before the Cloudflare deploy. Nothing leaves this device.
(() => {
  "use strict";
  const HOST = "https://preview.mclearn-studio.local";
  const TOKEN = "preview";
  window.__STUDIO_API = HOST;
  try { localStorage.setItem("mclearn.studio.token", TOKEN); localStorage.removeItem("mclearn.studio.project"); } catch {}

  if (crypto.subtle && !crypto.subtle.timingSafeEqual) {
    crypto.subtle.timingSafeEqual = (a, b) => {
      a = new Uint8Array(a); b = new Uint8Array(b);
      if (a.length !== b.length) return false;
      let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
      return d === 0;
    };
  }

  // ---- simulated Cloudflare: KV media storage + D1 database (memory only) ----
  const kvs = new Map();
  const kv = {
    async put(k, v, o) { kvs.set(k, { v: new Uint8Array(v).slice(), m: (o && o.metadata) || {} }); },
    async getWithMetadata(k) { const x = kvs.get(k); return x ? { value: x.v.buffer.slice(0), metadata: x.m } : { value: null, metadata: null }; },
  };
  const T = { p: new Map(), u: new Map(), j: new Map() };
  const DB = { prepare(sql) { return {
    a: [], bind(...a) { this.a = a; return this; },
    async run() { const a = this.a;
      if (sql.startsWith("DELETE") && sql.includes("studio_projects")) T.p.delete(a[0]);
      else if (sql.includes("studio_projects")) T.p.set(a[0], { payload: a[1], updated_at: a[2] });
      else if (sql.includes("video_usage")) T.u.set(a[0], (T.u.get(a[0]) || 0) + 1);
      else if (sql.includes("video_jobs")) T.j.set(a[0], { r2_key: a[1] }); },
    async first() { const a = this.a;
      if (sql.includes("FROM studio_projects")) return T.p.get(a[0]) || null;
      if (sql.includes("FROM video_usage")) { const c = T.u.get(a[0]); return c == null ? null : { count: c }; }
      if (sql.includes("FROM video_jobs")) return T.j.get(a[0]) || null; return null; },
    async all() { return { results: [...T.p].map(([id, r]) => { let p = {}; try { p = JSON.parse(r.payload); } catch {}
      return { id, updated_at: r.updated_at, title: p.title || null, type: p.type || null }; }).sort((x, y) => String(y.updated_at).localeCompare(String(x.updated_at))) }; },
  }; } };
  const env = {
    DB, MEDIA_KV: kv, GEMINI_API_KEY: "preview", STUDIO_ACCESS_TOKEN: TOKEN, DAILY_VIDEO_LIMIT: "10",
    LABEL: "McLearn Media LLC", ARTIST: "MP", WRITER: "Michael Shun McLaurin",
    CONTACT_PHONE: "601-808-9559", CONTACT_EMAIL: "mclearn2025@gmail.com", FAN_URL: "https://mclearn-songs.mclearn2025.workers.dev/mp/",
  };

  // ---- simulated Gemini: labeled placeholder art (uses your face photo if you tick one) ----
  const realFetch = window.fetch.bind(window);
  const toB64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  async function placeholder(prompt, aspect, ref) {
    const [aw, ah] = (aspect || "16:9").split(":").map(Number); const W = 1280, H = Math.round(W * ah / aw);
    const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
    const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, "#8a3a1a"); gr.addColorStop(.55, "#2a1a12"); gr.addColorStop(1, "#0d0b0a");
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.strokeStyle = "rgba(243,226,210,.12)"; g.lineWidth = 1; for (let x = 0; x < W; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); } for (let y = 0; y < H; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    let top = H * .2;
    if (ref) { const img = await loadImg(ref); if (img) { const r = Math.min(W, H) * .17, cx = W / 2, cy = H * .3;
      g.save(); g.beginPath(); g.arc(cx, cy, r, 0, 7); g.clip(); const k = Math.max(2 * r / img.naturalWidth, 2 * r / img.naturalHeight);
      g.drawImage(img, cx - img.naturalWidth * k / 2, cy - img.naturalHeight * k / 2, img.naturalWidth * k, img.naturalHeight * k); g.restore();
      g.strokeStyle = "#c45d34"; g.lineWidth = 6; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke();
      g.fillStyle = "#f3e2d2"; g.font = "600 22px sans-serif"; g.textAlign = "center"; g.fillText("Face reference received", cx, cy + r + 34); top = cy + r + 70; } }
    g.textAlign = "center"; g.fillStyle = "#fff"; g.font = "800 40px sans-serif"; g.fillText("PREVIEW PLACEHOLDER", W / 2, top);
    g.fillStyle = "rgba(243,226,210,.85)"; g.font = "500 24px sans-serif";
    const words = String(prompt).split(" "); let line = "", y = top + 48, lines = 0;
    for (const w of words) { const t = line ? line + " " + w : w; if (g.measureText(t).width > W * .8) { g.fillText(line, W / 2, y); y += 32; line = w; if (++lines > 4) { line = "…"; break; } } else line = t; }
    if (line) g.fillText(line, W / 2, y);
    g.fillStyle = "rgba(243,226,210,.6)"; g.font = "500 20px sans-serif"; g.fillText("Real Gemini artwork appears in the live app", W / 2, H - 36);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    return toB64(new Uint8Array(await blob.arrayBuffer()));
  }
  const jobs = new Map(); let clipB64 = null;
  async function fakeGemini(url, init) {
    const u = String(url);
    if (u.includes("-tts:generateContent")) {
      // Simulated voice: soft tones paced like speech (real Gemini voices need the live app + your key).
      const b = JSON.parse(init.body); const words = String(b.contents[0].parts[0].text || "").split(/\s+/).filter(Boolean).length;
      const secs = Math.min(30, Math.max(1, words * 0.36)), rate = 24000, n = Math.floor(secs * rate), pcm = new Int16Array(n);
      for (let i = 0; i < n; i++) { const w = Math.floor(i / (rate * 0.36)), ph = (i % (rate * 0.36)) / (rate * 0.36), env = ph < 0.75 ? Math.sin(Math.PI * ph / 0.75) : 0;
        pcm[i] = Math.round(Math.sin(2 * Math.PI * (180 + (w % 5) * 22) * i / rate) * env * 5000); }
      await new Promise((r) => setTimeout(r, 700));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: toB64(new Uint8Array(pcm.buffer)) } }] } }] }), { headers: { "Content-Type": "application/json" } });
    }
    if (u.includes(":generateContent")) {
      const b = JSON.parse(init.body); const parts = b.contents[0].parts;
      const text = (parts.find((p) => p.text) || {}).text || ""; const ref = parts.find((p) => p.inlineData);
      const data = await placeholder(text, b.generationConfig && b.generationConfig.imageConfig && b.generationConfig.imageConfig.aspectRatio, ref && `data:${ref.inlineData.mimeType};base64,${ref.inlineData.data}`);
      await new Promise((r) => setTimeout(r, 900));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data, mimeType: "image/png" } }] } }] }), { headers: { "Content-Type": "application/json" } });
    }
    if (/\/interactions$/.test(u)) { const id = "preview-" + Date.now().toString(36); jobs.set(id, Date.now());
      return new Response(JSON.stringify({ id, status: "in_progress" }), { headers: { "Content-Type": "application/json" } }); }
    const m = u.match(/\/interactions\/([^?]+)/);
    if (m) { const id = decodeURIComponent(m[1]); const t0 = jobs.get(id) || 0;
      if (Date.now() - t0 < 8000) return new Response(JSON.stringify({ id, status: "in_progress" }), { headers: { "Content-Type": "application/json" } });
      if (!clipB64) clipB64 = toB64(new Uint8Array(await (await realFetch("clip.mp4")).arrayBuffer()));
      return new Response(JSON.stringify({ id, status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: clipB64 }] }] }), { headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  }

  // ---- route the page's API calls to the real worker code ----
  const workerP = import("./worker.js").then((m) => m.default);
  const blobUrls = new Map();
  function mediaBlobUrl(key) {
    if (blobUrls.has(key)) return blobUrls.get(key);
    const x = kvs.get(key); if (!x) return null;
    const url = URL.createObjectURL(new Blob([x.v], { type: x.m.type || "application/octet-stream" }));
    blobUrls.set(key, url); return url;
  }
  function rewrite(o) {
    if (typeof o === "string") { const m = o.startsWith(HOST + "/media/") && o.slice(HOST.length + 7); return m ? (mediaBlobUrl(decodeURIComponent(m)) || o) : o; }
    if (Array.isArray(o)) return o.map(rewrite);
    if (o && typeof o === "object") { const r = {}; for (const k in o) r[k] = rewrite(o[k]); return r; }
    return o;
  }
  window.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.includes("generativelanguage.googleapis.com")) return fakeGemini(url, init);
    if (!url.startsWith(HOST)) return realFetch(input, init);
    const worker = await workerP;
    const req = new Request(url, { method: init.method || "GET", headers: init.headers, body: init.body });
    const res = await worker.fetch(req, env);
    if (!(res.headers.get("Content-Type") || "").includes("application/json")) return res;
    const data = rewrite(await res.json());
    return new Response(JSON.stringify(data), { status: res.status, headers: { "Content-Type": "application/json" } });
  };
})();
