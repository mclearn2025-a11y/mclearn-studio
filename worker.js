// McLearn Media Studio — Edge API (mclearn-studio.mclearn2025.workers.dev)
// Mclearn code book · McLearn Media LLC

const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
const IMAGE_MODELS = ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"];
const VIDEO_MODELS = ["gemini-omni-1.1-flash", "gemini-omni-flash-preview"];
const FACE_LOCK =
  " | Strict continuity: faces-only reference lock, natural eyes, nose, and ears, NO glasses or eyewear.";
const PERSON_WORDS =
  /\b(man|woman|men|women|person|people|singer|artist|rapper|face|portrait|he|she|him|her|boy|girl|child|kid|crowd|band|mp|michael|choir|couple|family)\b/i;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
    };

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    try {
      // PUBLIC: stored media. File names are random, so links can go straight into <img>/<video>.
      if (url.pathname.startsWith("/media/") && request.method === "GET") {
        return serveMedia(env, decodeURIComponent(url.pathname.slice(7)), request, cors);
      }

      // PUBLIC: one source of truth for label/contact info shown in every app and end-slate.
      if (url.pathname === "/brand" && request.method === "GET") {
        return json(brand(env), 200, { ...cors, "Cache-Control": "public, max-age=300" });
      }

      // Everything below needs the studio token.
      if (!(await authorized(request, env))) {
        return json({ error: "Unauthorized McLearn Studio token" }, 401, cors);
      }

      if (url.pathname === "/health" && request.method === "GET") {
        return json(
          {
            status: "connected",
            studio: "McLearn Media Studio Edge Proxy",
            worker: url.host,
            storage: storageKind(env) === "r2" ? "ready" : storageKind(env) === "kv" ? "ready (KV backup, 25 MB per file — turn on R2 for more)" : "missing",
            database: env.DB ? "ready" : "missing",
            geminiKey: env.GEMINI_API_KEY ? "set" : "missing",
            videosLeftToday: env.DB ? await videosLeft(env) : null,
          },
          200,
          cors
        );
      }

      if (url.pathname === "/generate" && request.method === "POST") {
        const body = await request.json();
        const prompt = String(body.prompt || "").trim();
        if (!prompt) return json({ error: "Prompt is required" }, 400, cors);
        if (!env.GEMINI_API_KEY) return json({ error: "GEMINI_API_KEY secret is not set" }, 500, cors);

        // Face rule only when people are in the shot (or the studio forces it on/off).
        const faceLock = typeof body.faceLock === "boolean" ? body.faceLock : PERSON_WORDS.test(prompt);
        const finalPrompt = faceLock ? prompt + FACE_LOCK : prompt;
        const model = body.model || "gemini-3.1-flash-image";
        const aspectRatio = ["16:9", "9:16", "1:1", "4:3", "3:4", "4:5", "5:4", "21:9"].includes(body.aspectRatio)
          ? body.aspectRatio
          : "16:9";

        // Real face lock: cast photos uploaded to R2 are sent to the model as reference images.
        const refs = await loadReferences(env, body.references);

        if (IMAGE_MODELS.includes(model)) return generateImage(env, url, model, finalPrompt, aspectRatio, faceLock, refs, cors);
        if (VIDEO_MODELS.includes(model)) {
          const videoAspect = aspectRatio === "9:16" ? "9:16" : "16:9"; // Omni supports these two
          return generateVideo(env, url, model, finalPrompt, videoAspect, body.resolution, faceLock, refs, cors);
        }
        return json({ error: `Unsupported model: ${model}`, supported: [...IMAGE_MODELS, ...VIDEO_MODELS] }, 400, cors);
      }

      // Upload cast photos, audio stems or clips straight to R2 (raw file body).
      if (url.pathname === "/upload" && request.method === "POST") {
        return upload(env, url, request, cors);
      }

      // Ready-made project template built from the "Who Am I (Remastered)" Video Engine.
      if (url.pathname === "/presets/who-am-i" && request.method === "GET") {
        return json({ ok: true, preset: WHO_AM_I }, 200, cors);
      }

      if (url.pathname.startsWith("/jobs/") && request.method === "GET") {
        return pollJob(env, url, decodeURIComponent(url.pathname.slice(6)), cors);
      }

      if (url.pathname === "/project" && request.method === "POST") {
        const { projectId = "master", payload } = await request.json();
        if (payload === undefined) return json({ error: "payload is required" }, 400, cors);
        const now = Date.now();
        await env.DB.prepare(
          `INSERT INTO studio_projects (id, payload, updated_at) VALUES (?1, ?2, ?3)
           ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`
        ).bind(String(projectId), JSON.stringify(payload), now).run();
        return json({ ok: true, projectId, syncedAt: now }, 200, cors);
      }

      if (url.pathname === "/project" && request.method === "GET") {
        const projectId = url.searchParams.get("id") || "master";
        const row = await env.DB.prepare(`SELECT payload, updated_at FROM studio_projects WHERE id = ?1`)
          .bind(projectId)
          .first();
        if (!row) return json({ error: "Project not found" }, 404, cors);
        return json({ ok: true, projectId, payload: JSON.parse(row.payload), updatedAt: row.updated_at }, 200, cors);
      }

      if (url.pathname === "/projects" && request.method === "GET") {
        const { results } = await env.DB.prepare(
          `SELECT id, updated_at FROM studio_projects ORDER BY updated_at DESC LIMIT 100`
        ).all();
        return json({ ok: true, projects: results }, 200, cors);
      }

      return json({ error: "Route not found" }, 404, cors);
    } catch (err) {
      return json({ error: err.message || "Server error" }, 500, cors);
    }
  },
};

// ---------- Generation ----------

async function generateImage(env, url, model, prompt, aspectRatio, faceLock, refs, cors) {
  const parts = [...refs.map((r) => ({ inlineData: { mimeType: r.mime, data: r.b64 } })), { text: prompt }];
  const resp = await fetch(`${GEMINI}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio } },
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) return json({ error: "Gemini image request failed", details: data.error || data }, 502, cors);

  const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) return json({ error: "No image returned from Gemini", details: data }, 502, cors);

  const mime = part.inlineData.mimeType || "image/png";
  const key = `keyframes/${Date.now()}-${crypto.randomUUID()}.${mime.includes("jpeg") ? "jpg" : "png"}`;
  await putMedia(env, key, b64ToBytes(part.inlineData.data), mime);
  return json({ ok: true, type: "image", model, faceLock, referencesUsed: refs.length, r2Key: key, mediaUrl: `${url.origin}/media/${key}` }, 200, cors);
}

async function generateVideo(env, url, model, prompt, aspectRatio, resolution, faceLock, refs, cors) {
  requireStorage(env);
  const left = await videosLeft(env);
  if (left <= 0) {
    return json({ error: "Daily video limit reached", limit: dailyLimit(env), resetsAt: "midnight Central" }, 429, cors);
  }

  const request = {
    model,
    input: refs.length
      ? [...refs.map((r) => ({ type: "image", data: r.b64, mime_type: r.mime })), { type: "text", text: prompt }]
      : prompt,
    response_format: {
      type: "video",
      aspect_ratio: aspectRatio,
      ...(["360p", "720p", "1080p", "4k"].includes(resolution) ? { resolution } : {}),
    },
    store: true,
  };

  // Try background (async) mode first; if Google rejects it, fall back to waiting for the clip.
  let resp = await callInteractions(env, { ...request, background: true });
  if (!resp.ok && resp.status === 400) resp = await callInteractions(env, request);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) return json({ error: "Gemini video request failed", details: data.error || data }, 502, cors);

  await countVideo(env); // only charged attempts count against the limit

  const saved = await saveVideoIfReady(env, url, data);
  if (saved) return json({ ok: true, type: "video", status: "completed", jobId: data.id, faceLock, ...saved }, 200, cors);
  return json(
    { ok: true, type: "video_job", status: data.status || "in_progress", jobId: data.id, pollUrl: `${url.origin}/jobs/${data.id}`, faceLock },
    202,
    cors
  );
}

async function pollJob(env, url, jobId, cors) {
  if (!jobId) return json({ error: "Job id is required" }, 400, cors);

  const existing = await env.DB.prepare(`SELECT r2_key FROM video_jobs WHERE id = ?1`).bind(jobId).first();
  if (existing?.r2_key) {
    return json({ ok: true, status: "completed", jobId, r2Key: existing.r2_key, mediaUrl: `${url.origin}/media/${existing.r2_key}` }, 200, cors);
  }

  const resp = await fetch(`${GEMINI}/interactions/${encodeURIComponent(jobId)}`, {
    headers: { "x-goog-api-key": env.GEMINI_API_KEY },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) return json({ error: "Could not check video job", details: data.error || data }, 502, cors);

  const saved = await saveVideoIfReady(env, url, data);
  if (saved) return json({ ok: true, status: "completed", jobId, ...saved }, 200, cors);
  if (data.status === "failed" || data.status === "cancelled") {
    return json({ ok: false, status: data.status, jobId, details: data.error || null }, 200, cors);
  }
  return json({ ok: true, status: data.status || "in_progress", jobId }, 200, cors);
}

// Pulls the clip out of steps[].content[] and stores it in R2.
async function saveVideoIfReady(env, url, data) {
  const video = findVideo(data);
  if (!video) return null;

  let bytes;
  if (video.data) {
    bytes = b64ToBytes(video.data);
  } else if (video.uri) {
    const dl = await fetch(video.uri, { headers: { "x-goog-api-key": env.GEMINI_API_KEY } });
    if (!dl.ok) return null;
    bytes = new Uint8Array(await dl.arrayBuffer());
  } else {
    return null;
  }

  const key = `clips/${Date.now()}-${crypto.randomUUID()}.mp4`;
  await putMedia(env, key, bytes, video.mime_type || "video/mp4");
  if (data.id) {
    await env.DB.prepare(`INSERT OR REPLACE INTO video_jobs (id, r2_key, created_at) VALUES (?1, ?2, ?3)`)
      .bind(data.id, key, Date.now())
      .run();
  }
  return { r2Key: key, mediaUrl: `${url.origin}/media/${key}` };
}

function findVideo(data) {
  for (const step of data?.steps || []) {
    for (const item of step?.content || []) {
      if (item?.type === "video" && (item.data || item.uri)) return item;
    }
  }
  return null;
}

function callInteractions(env, body) {
  return fetch(`${GEMINI}/interactions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify(body),
  });
}

// ---------- Media storage: R2 when it's on, KV backup until then ----------
// R2 is preferred (no file-size cap, streams video). KV needs no card but caps files at 25 MB.
// Reads check R2 first, then KV, so files saved before R2 was turned on keep working.

const KV_MAX = 25 * 1024 * 1024;

function storageKind(env) {
  if (env.MEDIA_BUCKET) return "r2";
  if (env.MEDIA_KV) return "kv";
  return null;
}

function maxFile(env) {
  return storageKind(env) === "r2" ? 50 * 1024 * 1024 : KV_MAX;
}

async function putMedia(env, key, bytes, type) {
  const kind = storageKind(env);
  if (kind === "r2") return env.MEDIA_BUCKET.put(key, bytes, { httpMetadata: { contentType: type } });
  if (kind === "kv") {
    if (bytes.length > KV_MAX) throw new Error("File is over 25 MB — turn on R2 storage for bigger files");
    return env.MEDIA_KV.put(key, bytes, { metadata: { type, size: bytes.length } });
  }
  throw new Error("Media storage is not connected yet");
}

// Returns { size, type, etag, body (stream or bytes), range? } or null.
async function getMedia(env, key, rangeHeaders) {
  if (env.MEDIA_BUCKET) {
    const o = await env.MEDIA_BUCKET.get(key, rangeHeaders ? { range: rangeHeaders } : undefined);
    if (o) return { size: o.size, type: o.httpMetadata?.contentType || "application/octet-stream", etag: o.httpEtag, body: o.body, range: o.range, r2: o };
  }
  if (env.MEDIA_KV) {
    const { value, metadata } = await env.MEDIA_KV.getWithMetadata(key, { type: "arrayBuffer" });
    if (value) return { size: value.byteLength, type: metadata?.type || "application/octet-stream", etag: `"${key.length}-${value.byteLength}"`, bytes: new Uint8Array(value) };
  }
  return null;
}

async function getMediaBytes(env, key) {
  const m = await getMedia(env, key);
  if (!m) return null;
  return { ...m, bytes: m.bytes || new Uint8Array(await m.r2.arrayBuffer()) };
}

function parseRange(h, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(h || "");
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start, end;
  if (m[1] === "") { start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1; }
  else { start = parseInt(m[1], 10); end = m[2] === "" ? size - 1 : Math.min(size - 1, parseInt(m[2], 10)); }
  if (start > end || start >= size) return null;
  return { start, end };
}

async function serveMedia(env, key, request, cors) {
  if (!storageKind(env) || !key || key.includes("..")) return new Response("Not Found", { status: 404, headers: cors });
  const rangeH = request.headers.get("Range");
  const m = await getMedia(env, key, rangeH ? request.headers : null);
  if (!m) return new Response("Not Found", { status: 404, headers: cors });

  const headers = new Headers(cors);
  headers.set("Content-Type", m.type);
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  headers.set("Accept-Ranges", "bytes");
  headers.set("ETag", m.etag);

  // Range support so iPhone/iPad video players can scrub.
  if (m.r2) {
    if (rangeH && m.range) {
      const { offset = 0, length = m.size - offset } = m.range;
      headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${m.size}`);
      headers.set("Content-Length", String(length));
      return new Response(m.body, { status: 206, headers });
    }
    headers.set("Content-Length", String(m.size));
    return new Response(m.body, { headers });
  }
  const r = rangeH ? parseRange(rangeH, m.size) : null;
  if (r) {
    headers.set("Content-Range", `bytes ${r.start}-${r.end}/${m.size}`);
    headers.set("Content-Length", String(r.end - r.start + 1));
    return new Response(m.bytes.slice(r.start, r.end + 1), { status: 206, headers });
  }
  headers.set("Content-Length", String(m.size));
  return new Response(m.bytes, { headers });
}

function requireStorage(env) {
  if (!storageKind(env)) throw new Error("Media storage is not connected yet");
}

const UPLOAD_KINDS = { cast: "cast", audio: "audio", keyframe: "keyframes", clip: "clips" };

async function upload(env, url, request, cors) {
  requireStorage(env);
  const kind = UPLOAD_KINDS[url.searchParams.get("kind") || "cast"];
  if (!kind) return json({ error: "kind must be cast, audio, keyframe or clip" }, 400, cors);
  const type = (request.headers.get("Content-Type") || "").split(";")[0].trim();
  if (!/^(image\/(png|jpeg|webp|heic)|audio\/(mpeg|mp3|wav|x-wav|mp4|x-m4a|aac)|video\/(mp4|webm))$/.test(type)) {
    return json({ error: `File type not allowed: ${type || "unknown"}` }, 415, cors);
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length) return json({ error: "Empty file" }, 400, cors);
  const max = maxFile(env);
  if (bytes.length > max) return json({ error: `File is over ${max / 1048576} MB` }, 413, cors);
  const ext = type.split("/")[1].replace("mpeg", "mp3").replace("x-", "").replace("jpeg", "jpg");
  const key = `${kind}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
  await putMedia(env, key, bytes, type);
  return json({ ok: true, r2Key: key, mediaUrl: `${url.origin}/media/${key}`, bytes: bytes.length, storage: storageKind(env) }, 200, cors);
}

// Up to 3 cast photos from storage, sent as reference images (each must be under 7 MB).
async function loadReferences(env, keys) {
  if (!Array.isArray(keys) || !keys.length) return [];
  requireStorage(env);
  const out = [];
  for (const key of keys.slice(0, 3)) {
    if (typeof key !== "string" || key.includes("..") || !/^(cast|keyframes)\//.test(key)) continue;
    const m = await getMediaBytes(env, key);
    if (!m) throw new Error(`Reference photo not found: ${key}`);
    if (m.size > 7 * 1024 * 1024) throw new Error(`Reference photo too large (max 7 MB): ${key}`);
    if (!m.type.startsWith("image/")) continue;
    out.push({ mime: m.type, b64: bytesToB64(m.bytes) });
  }
  return out;
}

function brand(env) {
  return {
    label: env.LABEL || "McLearn Media LLC",
    artist: env.ARTIST || "MP",
    writerProducer: env.WRITER || "Michael Shun McLaurin",
    phone: env.CONTACT_PHONE || "601-808-9559",
    email: env.CONTACT_EMAIL || "mclearn2025@gmail.com",
    fanPage: env.FAN_URL || "https://mclearn-songs.mclearn2025.workers.dev/mp/",
    endSlate: `${env.LABEL || "McLearn Media LLC"} · ${env.CONTACT_PHONE || "601-808-9559"} · ${env.FAN_URL || "https://mclearn-songs.mclearn2025.workers.dev/mp/"}`,
  };
}

// Five acts + timed on-screen lines from the MP "Who Am I" Video Engine (measured 90.1 BPM, 3:19).
const WHO_AM_I = {
  title: "WHO AM I (REMASTERED) — Official Music Video",
  artist: "MP",
  bpm: 90.1,
  durationSeconds: 199.04,
  character:
    "Michael's own selfie IMG_1174, about 20 years younger, gray kept, crisp lined beard, neat brows, black suit jacket over black shirt, no glasses, his own eyes",
  acts: [
    { title: "ACT I: THE BLUEPRINT CHAMBER", start: 0, end: 13.38, look: "blueprint grid, cold blue, shattering mask" },
    { title: "ACT II: SKYSCRAPER & SINKHOLE", start: 13.38, end: 45, look: "tower over cracked ground, orbiting photo frames" },
    { title: "ACT III: ANCHOR & FIRE IN THE RAIN", start: 45, end: 95, look: "rain, amber fire glow, compass needle" },
    { title: "ACT IV: THE SHADOW CONFRONTATION", start: 95, end: 144, look: "blue vs red split light, bar shadows" },
    { title: "ACT V: THE UNMASKED BREAKOUT", start: 144, end: 199.04, look: "gold particles rising, frames falling away" },
  ],
  cues: [
    { t: 2.2, d: 3, line: "WHO... AM I...", sub: "MP // ARCHITECTURE OF SELF" },
    { t: 9.3, d: 3.6, line: "WHO AM I? TELL ME.", sub: "MCLEARN MEDIA PRESENTS" },
    { t: 14.5, d: 7.5, line: "SKYSCRAPER VISION — FOUNDATION'S IN A SINKHOLE" },
    { t: 22.5, d: 7, line: "GRAND DESIGN LOOKING THROUGH A PINHOLE" },
    { t: 30, d: 7, line: "SERVER FOR THE CITY — BANDWIDTH GETTING THIN" },
    { t: 37.5, d: 7, line: "FIREWALL OF A MAN — LET THE MALWARE IN" },
    { t: 45.5, d: 8.5, line: "I'M THE ANCHOR IN THE WATER — I'M THE FIRE IN THE RAIN", sub: "WHO AM I?" },
    { t: 54.5, d: 8, line: "KING OF EVERY CASTLE BUILT ON SILENCE AND THE PAIN", sub: "WHO AM I?" },
    { t: 63.5, d: 10, line: "SHADOW IN THE MIRROR LOOKING FOR THE SPARK" },
    { t: 96, d: 11, line: "LIQUID ACID DROWNING IN THE POOL OF MY EMOTIONS" },
    { t: 108, d: 10, line: "PAYING HIGH INTEREST — PRINCIPAL IS MISSING" },
    { t: 118, d: 9.5, line: "SENTENCING MY BARS TO A LIFE THAT ISN'T FITTING", sub: "WHO AM I?" },
    { t: 133, d: 10.5, line: "NO, NO, NO — FREEZING IN THE COLD" },
    { t: 144.5, d: 8, line: "I'M THE MARROW IN THE SPINE", sub: "THE ONE THEY CAN'T DEFINE" },
    { t: 152.5, d: 9, line: "THE IDENTITY YOU CAN'T ERASE", sub: "THE MAN BEHIND THE FACE" },
    { t: 170.5, d: 11, line: "WHO AM I?", sub: "MP // MCLEARN MEDIA · 601-808-9559" },
    { t: 185, d: 12, line: "MP", sub: "WHO AM I (REMASTERED) · MCLEARN MEDIA · mclearn-songs.mclearn2025.workers.dev/mp/" },
  ],
};

// ---------- Auth, limits, helpers ----------

async function authorized(request, env) {
  const expected = env.STUDIO_ACCESS_TOKEN;
  if (!expected) return false;
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(token)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

function dailyLimit(env) {
  const n = parseInt(env.DAILY_VIDEO_LIMIT, 10);
  return Number.isFinite(n) && n >= 0 ? n : 10;
}

function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
}

async function videosLeft(env) {
  const row = await env.DB.prepare(`SELECT count FROM video_usage WHERE day = ?1`).bind(today()).first();
  return Math.max(0, dailyLimit(env) - (row?.count || 0));
}

async function countVideo(env) {
  await env.DB.prepare(
    `INSERT INTO video_usage (day, count) VALUES (?1, 1) ON CONFLICT(day) DO UPDATE SET count = count + 1`
  ).bind(today()).run();
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToB64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extra },
  });
}
