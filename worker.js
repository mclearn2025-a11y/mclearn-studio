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
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
    };

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    try {
      await migrate(env);
      // PUBLIC: stored media. File names are random, so links can go straight into <img>/<video>.
      if (url.pathname.startsWith("/media/") && request.method === "GET") {
        return await serveMedia(env, decodeURIComponent(url.pathname.slice(7)), request, cors);
      }

      // PUBLIC: one source of truth for label/contact info shown in every app and end-slate.
      if (url.pathname === "/brand" && request.method === "GET") {
        return json(brand(env), 200, { ...cors, "Cache-Control": "public, max-age=300" });
      }

      // PUBLIC: invite-only creator beta (join with an invite link, then sign in).
      if (url.pathname === "/auth/invite" && request.method === "GET") return await inviteInfo(env, url, cors);
      // Shared from a phone's share menu before the studio's offline helper was installed: open the studio with a tip.
      if (url.pathname === "/share-target" && request.method === "POST") return new Response(null, { status: 303, headers: { Location: "/?shared=nosw" } });
      if (url.pathname === "/auth/accept" && request.method === "POST") return await acceptInvite(env, await readJson(request), cors);
      if (url.pathname === "/auth/login" && request.method === "POST") return await login(env, await readJson(request), cors);

      // Everything below needs the owner's studio token or a creator's sign-in.
      const who = await identify(request, env);
      if (!who) return json({ error: "Unauthorized McLearn Studio token" }, 401, cors);
      if (who.role === "paused") return json({ error: "Your beta access is paused. Contact McLearn Media." }, 403, cors);
      env = { ...env, WHO: who };

      if (url.pathname === "/auth/logout" && request.method === "POST") {
        if (who.role === "creator") await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?1`).bind(who.tokenHash).run();
        return json({ ok: true }, 200, cors);
      }
      if (url.pathname === "/me" && request.method === "GET") return await me(env, cors);
      if (url.pathname === "/me/brand" && request.method === "POST") return await saveBrand(env, await readJson(request), cors);
      if (url.pathname.startsWith("/admin/")) {
        if (who.role !== "owner") return json({ error: "Only the studio owner can do that" }, 403, cors);
        return await admin(env, url, request, cors);
      }
      if (url.pathname === "/transcribe" && request.method === "POST") return await transcribe(env, await readJson(request), cors);
      if (url.pathname === "/assist" && request.method === "POST") return await assist(env, await readJson(request), cors);
      if (url.pathname === "/translate" && request.method === "POST") return await translate(env, await readJson(request), cors);
      if (url.pathname === "/focus" && request.method === "POST") return await focusPoints(env, await readJson(request), cors);
      if (url.pathname === "/highlights" && request.method === "POST") return await highlights(env, await readJson(request), cors);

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
            role: who.role,
            ...(who.role === "creator" ? { name: who.name, leftToday: await leftToday(env) } : {}),
          },
          200,
          cors
        );
      }

      if (url.pathname === "/generate" && request.method === "POST") {
        const body = await readJson(request);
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

        if (IMAGE_MODELS.includes(model)) {
          const deny = await allowance(env, "image", Math.min(4, Math.max(1, parseInt(body.variations, 10) || 1)));
          if (deny) return json(deny, 429, cors);
          return await generateImage(env, url, model, finalPrompt, aspectRatio, faceLock, refs, cors, body.variations);
        }
        if (VIDEO_MODELS.includes(model)) {
          const deny = await allowance(env, "clip");
          if (deny) return json(deny, 429, cors);
          const videoAspect = ["9:16", "4:5", "3:4", "1:1"].includes(aspectRatio) ? "9:16" : "16:9"; // Omni makes 16:9 or 9:16; square/portrait crop from 9:16
          return await generateVideo(env, url, model, finalPrompt, videoAspect, body.resolution, faceLock, refs, cors);
        }
        return json({ error: `Unsupported model: ${model}`, supported: [...IMAGE_MODELS, ...VIDEO_MODELS] }, 400, cors);
      }

      // AI voice-over (Gemini TTS) -> WAV saved to storage.
      if (url.pathname === "/voice" && request.method === "POST") {
        const deny = await allowance(env, "voice");
        if (deny) return json(deny, 429, cors);
        return await voiceOver(env, url, await readJson(request), cors);
      }

      // Upload cast photos, audio stems or clips straight to R2 (raw file body).
      if (url.pathname === "/upload" && request.method === "POST") {
        return await upload(env, url, request, cors);
      }

      // Ready-made project template built from the "Who Am I (Remastered)" Video Engine.
      if (url.pathname === "/presets/who-am-i" && request.method === "GET" && who.role === "owner") {
        return json({ ok: true, preset: WHO_AM_I }, 200, cors);
      }

      if (url.pathname.startsWith("/jobs/") && request.method === "GET") {
        return await pollJob(env, url, decodeURIComponent(url.pathname.slice(6)), cors);
      }

      if (url.pathname === "/project" && request.method === "POST") {
        const { projectId = "master", payload, baseUpdatedAt, force } = await readJson(request);
        if (payload === undefined) return json({ error: "payload is required" }, 400, cors);
        if (!/^[\w-]{1,80}$/.test(String(projectId))) return json({ error: "Save names can use letters, numbers and dashes" }, 400, cors);
        const text = JSON.stringify(payload);
        if (text.length > 900000) return json({ error: "This project is too big to save to the cloud (over 900 KB)" }, 413, cors);
        // Two devices: refuse to overwrite a copy saved elsewhere since this device last synced (unless told to).
        if (typeof baseUpdatedAt === "number" && !force) {
          const cur = await env.DB.prepare(`SELECT updated_at FROM studio_projects WHERE id = ?1`).bind(projectKey(env, projectId)).first();
          if (cur && cur.updated_at > baseUpdatedAt) return json({ error: "This project was saved from another device", conflict: true, updatedAt: cur.updated_at }, 409, cors);
        }
        const now = Date.now();
        await env.DB.prepare(
          `INSERT INTO studio_projects (id, payload, updated_at) VALUES (?1, ?2, ?3)
           ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`
        ).bind(projectKey(env, projectId), text, now).run();
        return json({ ok: true, projectId, syncedAt: now, updatedAt: now }, 200, cors);
      }

      if (url.pathname === "/project" && request.method === "GET") {
        const projectId = url.searchParams.get("id") || "master";
        const row = await env.DB.prepare(`SELECT payload, updated_at FROM studio_projects WHERE id = ?1`)
          .bind(projectKey(env, projectId))
          .first();
        if (!row) return json({ error: "Project not found" }, 404, cors);
        return json({ ok: true, projectId, payload: JSON.parse(row.payload), updatedAt: row.updated_at }, 200, cors);
      }

      if (url.pathname === "/projects" && request.method === "GET") {
        const cols = `updated_at, json_extract(payload, '$.title') AS title, json_extract(payload, '$.type') AS type`;
        const pre = projectKey(env, "");
        const { results } = pre
          ? await env.DB.prepare(`SELECT substr(id, ?2) AS id, ${cols} FROM studio_projects WHERE substr(id, 1, ?3) = ?1 ORDER BY updated_at DESC LIMIT 100`)
              .bind(pre, pre.length + 1, pre.length).all()
          : await env.DB.prepare(`SELECT id, ${cols} FROM studio_projects WHERE substr(id, 1, 2) != 'c:' ORDER BY updated_at DESC LIMIT 100`).all();
        return json({ ok: true, projects: results }, 200, cors);
      }

      // Remove a saved project from the cloud list (its media files stay in storage).
      if (url.pathname === "/project" && request.method === "DELETE") {
        const projectId = url.searchParams.get("id");
        if (!projectId) return json({ error: "Project id is required" }, 400, cors);
        await env.DB.prepare(`DELETE FROM studio_projects WHERE id = ?1`).bind(projectKey(env, projectId)).run();
        return json({ ok: true, removed: projectId }, 200, cors);
      }

      return json({ error: "Route not found" }, 404, cors);
    } catch (err) {
      // Planned errors carry a status and a plain message. Anything else is a bug: log it, but never show code details.
      if (!err.status) console.error("studio error:", (err && err.stack) || err);
      return json({ error: err.status ? err.message : "Something went wrong in the studio. Please try again in a moment." }, err.status || 500, cors);
    }
  },
};

// ---------- Generation ----------

// One or more image choices (variations 1–4). Each choice is a separate Gemini image request.
async function generateImage(env, url, model, prompt, aspectRatio, faceLock, refs, cors, variations = 1) {
  requireStorage(env);
  const n = Math.min(4, Math.max(1, parseInt(variations, 10) || 1));
  const results = await Promise.allSettled(Array.from({ length: n }, (_, i) =>
    oneImage(env, url, model, n > 1 ? `${prompt} (Take ${i + 1} of ${n}: vary the composition, angle and framing.)` : prompt, aspectRatio, refs)));
  const options = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
  if (!options.length) {
    const why = results[0].reason;
    return json({ error: why?.message || "No image returned from Gemini", details: why?.details }, 502, cors);
  }
  const failed = results.length - options.length;
  await charge(env, "image", options.length);
  return json({ ok: true, type: "image", model, faceLock, referencesUsed: refs.length, ...options[0], options, failed }, 200, cors);
}

async function oneImage(env, url, model, prompt, aspectRatio, refs) {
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
  if (!resp.ok) throw Object.assign(new Error("Gemini image request failed"), { status: 502, details: data.error || data });
  const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) throw Object.assign(new Error("No image returned from Gemini"), { status: 502, details: data });
  const mime = part.inlineData.mimeType || "image/png";
  const key = mediaKey(env, "keyframes", mime.includes("jpeg") ? "jpg" : "png");
  await putMedia(env, key, b64ToBytes(part.inlineData.data), mime);
  return { r2Key: key, mediaUrl: `${url.origin}/media/${key}` };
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
  await charge(env, "clip");

  // Remember who started this clip so only they can check on it.
  if (data.id) await env.DB.prepare(`INSERT OR REPLACE INTO job_owners (id, owner, created_at) VALUES (?1, ?2, ?3)`).bind(String(data.id), whoKey(env), Date.now()).run();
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
  if (!/^[\w.:\/-]{1,200}$/.test(jobId)) return json({ error: "That isn't a clip job from this studio" }, 400, cors);
  // Only the person who started a clip can check on it (jobs from before this rule: the studio owner only).
  const own = await env.DB.prepare(`SELECT owner FROM job_owners WHERE id = ?1`).bind(jobId).first();
  if (own ? own.owner !== whoKey(env) : env.WHO?.role === "creator") return json({ error: "Clip job not found" }, 404, cors);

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

  const key = mediaKey(env, "clips", "mp4");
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
  return storageKind(env) === "r2" ? 95 * 1024 * 1024 : KV_MAX; // a Worker request tops out at 100 MB
}

async function putMedia(env, key, bytes, type) {
  const kind = storageKind(env);
  const who = env.WHO;
  if (who?.role === "creator" && who.storage + bytes.length > storageMax(env)) {
    throw Object.assign(new Error(`Your storage is full (${Math.round(storageMax(env) / 1048576)} MB). Delete old projects or ask McLearn Media for more room.`), { status: 413 });
  }
  if (kind === "r2") await env.MEDIA_BUCKET.put(key, bytes, { httpMetadata: { contentType: type } });
  else if (kind === "kv") {
    if (bytes.length > KV_MAX) throw Object.assign(new Error("File is over 25 MB — turn on R2 storage for bigger files"), { status: 413 });
    await env.MEDIA_KV.put(key, bytes, { metadata: { type, size: bytes.length } });
  } else throw Object.assign(new Error("Media storage is not connected yet"), { status: 503 });
  if (who?.role === "creator") {
    await env.DB.prepare(`UPDATE creators SET storage_bytes = storage_bytes + ?2 WHERE id = ?1`).bind(who.id, bytes.length).run();
    who.storage += bytes.length;
  }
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
  headers.set("X-Content-Type-Options", "nosniff"); // never let a browser treat a stored file as a page
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  headers.set("Cross-Origin-Resource-Policy", "cross-origin");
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
  if (!storageKind(env)) throw Object.assign(new Error("Media storage is not connected yet"), { status: 503 });
}

const UPLOAD_KINDS = { cast: "cast", audio: "audio", keyframe: "keyframes", clip: "clips", voice: "voice", logo: "logos" };

async function upload(env, url, request, cors) {
  requireStorage(env);
  const kind = UPLOAD_KINDS[url.searchParams.get("kind") || "cast"];
  if (!kind) return json({ error: "kind must be cast, audio, keyframe, clip, voice or logo" }, 400, cors);
  const type = (request.headers.get("Content-Type") || "").split(";")[0].trim();
  if (!/^(image\/(png|jpeg|webp|heic)|audio\/(mpeg|mp3|wav|x-wav|mp4|x-m4a|aac)|video\/(mp4|webm|quicktime))$/.test(type)) {
    return json({ error: `File type not allowed: ${type || "unknown"}` }, 415, cors);
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length) return json({ error: "Empty file" }, 400, cors);
  const max = maxFile(env);
  if (bytes.length > max) return json({ error: `File is over ${max / 1048576} MB` }, 413, cors);
  const ext = type.split("/")[1].replace("mpeg", "mp3").replace("x-", "").replace("jpeg", "jpg").replace("quicktime", "mov");
  const key = mediaKey(env, kind, ext);
  await putMedia(env, key, bytes, type);
  return json({ ok: true, r2Key: key, mediaUrl: `${url.origin}/media/${key}`, bytes: bytes.length, storage: storageKind(env) }, 200, cors);
}

// Up to 3 cast photos from storage, sent as reference images (each must be under 7 MB).
async function loadReferences(env, keys) {
  if (!Array.isArray(keys) || !keys.length) return [];
  requireStorage(env);
  const out = [];
  for (const key of keys.slice(0, 3)) {
    const pre = ownPrefix(env);
    if (typeof key !== "string" || key.includes("..") || !key.startsWith(pre) || !/^(cast|keyframes)\//.test(key.slice(pre.length))) continue;
    const m = await getMediaBytes(env, key);
    if (!m) throw Object.assign(new Error(`Reference photo not found: ${key}`), { status: 404 });
    if (m.size > 7 * 1024 * 1024) throw Object.assign(new Error(`Reference photo too large (max 7 MB): ${key}`), { status: 413 });
    if (!m.type.startsWith("image/")) continue;
    out.push({ mime: m.type, b64: bytesToB64(m.bytes) });
  }
  return out;
}

// ---------- Voice-over ----------
const TTS_MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];
const VOICES = ["Zephyr","Puck","Charon","Kore","Fenrir","Leda","Orus","Aoede","Callirrhoe","Autonoe","Enceladus","Iapetus","Umbriel","Algieba","Despina","Erinome","Algenib","Rasalgethi","Laomedeia","Achernar","Alnilam","Schedar","Gacrux","Pulcherrima","Achird","Zubenelgenubi","Vindemiatrix","Sadachbia","Sadaltager","Sulafat"];

async function voiceOver(env, url, body, cors) {
  requireStorage(env);
  if (!env.GEMINI_API_KEY) return json({ error: "GEMINI_API_KEY secret is not set" }, 500, cors);
  const text = String(body.text || "").trim();
  if (!text) return json({ error: "Voice-over text is required" }, 400, cors);
  if (text.length > 2000) return json({ error: "Voice-over text is over 2,000 characters — split it into parts" }, 400, cors);
  const voice = VOICES.includes(body.voice) ? body.voice : "Charon";
  const model = TTS_MODELS.includes(body.model) ? body.model : "gemini-3.8-flash-tts";
  const style = String(body.style || "").trim().slice(0, 300);
  const part = { text };
  if (style) part.speech_metadata = { style };

  const resp = await fetch(`${GEMINI}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [part] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { voice } } },
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) return json({ error: "Gemini voice request failed", details: data.error || data }, 502, cors);
  const audio = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!audio) return json({ error: "No audio returned from Gemini", details: data }, 502, cors);

  let bytes = b64ToBytes(audio.data);
  // Unary replies are WAV; if raw 16-bit PCM comes back instead, wrap it so every player can use it.
  if (!(bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46)) bytes = pcmToWav(bytes, 24000);
  const seconds = wavSeconds(bytes);
  await charge(env, "voice");
  const key = mediaKey(env, "voice", "wav");
  await putMedia(env, key, bytes, "audio/wav");
  return json({ ok: true, type: "voice", voice, model, seconds, r2Key: key, mediaUrl: `${url.origin}/media/${key}` }, 200, cors);
}

function pcmToWav(pcm, rate) {
  const out = new Uint8Array(44 + pcm.length), v = new DataView(out.buffer);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  w(0, "RIFF"); v.setUint32(4, 36 + pcm.length, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, pcm.length, true);
  out.set(pcm, 44); return out;
}

function wavSeconds(b) {
  try {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let rate = 24000, bytesPerSec = 48000, off = 12;
    while (off + 8 <= b.length) {
      const id = String.fromCharCode(b[off], b[off + 1], b[off + 2], b[off + 3]), size = v.getUint32(off + 4, true);
      if (id === "fmt ") { rate = v.getUint32(off + 12, true); bytesPerSec = v.getUint32(off + 16, true) || rate * 2; }
      if (id === "data") return Math.round(((size && size !== 0xffffffff ? Math.min(size, b.length - off - 8) : b.length - off - 8) / bytesPerSec) * 100) / 100;
      off += 8 + size + (size % 2);
    }
  } catch {}
  return Math.round(((b.length - 44) / 48000) * 100) / 100;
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

// ---------- Creators: invite-only beta (Mclearn code book) ----------
// The owner signs in with STUDIO_ACCESS_TOKEN. Creators join from an invite link the owner makes,
// set a password, and get their own projects, storage and daily AI allowance.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS studio_projects (id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS video_jobs (id TEXT PRIMARY KEY, r2_key TEXT, created_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS job_owners (id TEXT PRIMARY KEY, owner TEXT NOT NULL, created_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS video_usage (day TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS creators (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pass_hash TEXT, pass_salt TEXT,
     status TEXT NOT NULL DEFAULT 'invited', limits TEXT, storage_bytes INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_seen INTEGER)`,
  `CREATE TABLE IF NOT EXISTS invites (code_hash TEXT PRIMARY KEY, creator_id TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, creator_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS creator_usage (creator_id TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (creator_id, day, kind))`,
  `CREATE TABLE IF NOT EXISTS brands (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS login_fails (email TEXT PRIMARY KEY, count INTEGER NOT NULL, since INTEGER NOT NULL)`,
];
const migrated = new WeakMap();
function migrate(env) {
  if (!env.DB) return Promise.resolve();
  let done = migrated.get(env.DB);
  if (!done) {
    done = env.DB.batch(SCHEMA.map((q) => env.DB.prepare(q))).catch((e) => { migrated.delete(env.DB); throw e; });
    migrated.set(env.DB, done);
  }
  return done;
}

const SESSION_MS = 60 * 24 * 3600 * 1000, INVITE_MS = 14 * 24 * 3600 * 1000;
const enc = new TextEncoder();
async function sha256hex(s) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken(n = 32) {
  return bytesToB64(crypto.getRandomValues(new Uint8Array(n))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomHex(n = 12) { return [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join(""); }
async function sameSecret(a, b) {
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(x, y);
}
async function hashPassword(pw, saltB64) {
  const salt = saltB64 ? b64ToBytes(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  return { hash: bytesToB64(new Uint8Array(bits)), salt: bytesToB64(salt) };
}
const cleanEmail = (e) => String(e || "").trim().toLowerCase().slice(0, 120);
const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const cleanText = (v, n) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

async function identify(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  if (env.STUDIO_ACCESS_TOKEN && !token.startsWith("ms_") && await sameSecret(token, env.STUDIO_ACCESS_TOKEN)) return { role: "owner", id: "owner" };
  if (!token.startsWith("ms_") || !env.DB) return null;
  const tokenHash = await sha256hex(token);
  const row = await env.DB.prepare(
    `SELECT c.id, c.email, c.name, c.status, c.limits, c.storage_bytes, c.last_seen FROM sessions s JOIN creators c ON c.id = s.creator_id
     WHERE s.token_hash = ?1 AND s.expires_at > ?2`
  ).bind(tokenHash, Date.now()).first();
  if (!row) return null;
  if (row.status === "paused") return { role: "paused" };
  if (row.status !== "active") return null;
  if (!row.last_seen || Date.now() - row.last_seen > 3600000) await env.DB.prepare(`UPDATE creators SET last_seen = ?2 WHERE id = ?1`).bind(row.id, Date.now()).run();
  return { role: "creator", id: row.id, email: row.email, name: row.name, limits: parseLimits(row.limits), storage: row.storage_bytes || 0, tokenHash };
}

async function newSession(env, creatorId) {
  const token = "ms_" + randomToken(32), now = Date.now();
  await env.DB.prepare(`INSERT INTO sessions (token_hash, creator_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)`)
    .bind(await sha256hex(token), creatorId, now, now + SESSION_MS).run();
  await env.DB.prepare(`DELETE FROM sessions WHERE expires_at < ?1`).bind(now).run();
  return token;
}

async function findInvite(env, code) {
  if (!code || String(code).length < 20 || !env.DB) return null;
  return env.DB.prepare(
    `SELECT i.code_hash, i.expires_at, i.used_at, c.id, c.email, c.name, c.status, c.pass_hash FROM invites i JOIN creators c ON c.id = i.creator_id WHERE i.code_hash = ?1`
  ).bind(await sha256hex(String(code))).first();
}
const inviteGone = (inv) => !inv || inv.used_at || inv.expires_at < Date.now() || inv.status === "paused";

async function inviteInfo(env, url, cors) {
  const inv = await findInvite(env, url.searchParams.get("code"));
  if (inviteGone(inv)) return json({ error: "This invite link was already used or has expired. Ask McLearn Media for a new one." }, 410, cors);
  return json({ ok: true, email: inv.email, name: inv.name, reset: !!inv.pass_hash }, 200, cors);
}

async function acceptInvite(env, body, cors) {
  const inv = await findInvite(env, body.code);
  if (inviteGone(inv)) return json({ error: "This invite link was already used or has expired. Ask McLearn Media for a new one." }, 410, cors);
  const name = cleanText(body.name, 60) || inv.name, password = String(body.password || "");
  if (password.length < 10) return json({ error: "Use a password of at least 10 characters" }, 400, cors);
  if (password.length > 200) return json({ error: "That password is too long" }, 400, cors);
  if (body.agree !== true) return json({ error: "Please agree to the beta terms to join" }, 400, cors);
  const { hash, salt } = await hashPassword(password);
  await env.DB.batch([
    env.DB.prepare(`UPDATE creators SET name = ?2, pass_hash = ?3, pass_salt = ?4, status = 'active' WHERE id = ?1`).bind(inv.id, name, hash, salt),
    env.DB.prepare(`UPDATE invites SET used_at = ?2 WHERE code_hash = ?1`).bind(inv.code_hash, Date.now()),
    env.DB.prepare(`DELETE FROM sessions WHERE creator_id = ?1`).bind(inv.id),
  ]);
  return json({ ok: true, token: await newSession(env, inv.id), creator: { name, email: inv.email } }, 200, cors);
}

async function login(env, body, cors) {
  if (!env.DB) return json({ error: "The studio database isn't connected yet" }, 503, cors);
  const email = cleanEmail(body.email), password = String(body.password || "");
  if (!okEmail(email) || !password) return json({ error: "Enter your email and password" }, 400, cors);
  const now = Date.now();
  const fails = await env.DB.prepare(`SELECT count, since FROM login_fails WHERE email = ?1`).bind(email).first();
  if (fails && now - fails.since < 15 * 60000 && fails.count >= 8) return json({ error: "Too many tries. Wait 15 minutes and try again." }, 429, cors);
  const c = await env.DB.prepare(`SELECT id, name, status, pass_hash, pass_salt FROM creators WHERE email = ?1`).bind(email).first();
  let good = false;
  if (c?.pass_hash) good = await sameSecret((await hashPassword(password, c.pass_salt)).hash, c.pass_hash);
  else await hashPassword(password); // same work either way, so timing doesn't reveal who has an account
  if (!good) {
    await env.DB.prepare(`INSERT INTO login_fails (email, count, since) VALUES (?1, 1, ?2) ON CONFLICT(email) DO UPDATE SET
      count = CASE WHEN ?2 - since > 900000 THEN 1 ELSE count + 1 END, since = CASE WHEN ?2 - since > 900000 THEN ?2 ELSE since END`).bind(email, now).run();
    return json({ error: "That email and password don't match" }, 401, cors);
  }
  if (c.status === "paused") return json({ error: "Your beta access is paused. Contact McLearn Media." }, 403, cors);
  if (c.status !== "active") return json({ error: "Finish joining with your invite link first" }, 403, cors);
  await env.DB.prepare(`DELETE FROM login_fails WHERE email = ?1`).bind(email).run();
  return json({ ok: true, token: await newSession(env, c.id), creator: { name: c.name, email } }, 200, cors);
}

// Daily AI allowance per creator (the owner has none, apart from the studio-wide video limit).
const LIMIT_KINDS = {
  image: ["CREATOR_DAILY_IMAGES", 25, "AI pictures"],
  clip: ["CREATOR_DAILY_CLIPS", 2, "AI video clips"],
  voice: ["CREATOR_DAILY_VOICES", 20, "AI voices"],
  caption: ["CREATOR_DAILY_CAPTIONS", 6, "auto-captions"],
  assist: ["CREATOR_DAILY_ASSISTS", 30, "AI edits"],
};
const zeroUse = () => Object.fromEntries(Object.keys(LIMIT_KINDS).map((k) => [k, 0]));
function parseLimits(t) {
  try {
    const o = JSON.parse(t || "{}"), out = {};
    for (const k of Object.keys(LIMIT_KINDS)) if (Number.isInteger(o[k]) && o[k] >= 0) out[k] = o[k];
    return out;
  } catch { return {}; }
}
function limitFor(env, kind, own = env.WHO?.limits || {}) {
  if (Number.isInteger(own[kind])) return own[kind];
  const [v, d] = LIMIT_KINDS[kind], n = parseInt(env[v], 10);
  return Number.isFinite(n) && n >= 0 ? n : d;
}
async function usedToday(env, id) {
  const { results } = await env.DB.prepare(`SELECT kind, count FROM creator_usage WHERE creator_id = ?1 AND day = ?2`).bind(id, today()).all();
  const used = zeroUse();
  for (const r of results || []) if (r.kind in used) used[r.kind] = r.count;
  return used;
}
async function leftToday(env) {
  const used = await usedToday(env, env.WHO.id), left = {};
  for (const k of Object.keys(LIMIT_KINDS)) left[k] = Math.max(0, limitFor(env, k) - used[k]);
  return left;
}
async function allowance(env, kind, n = 1) {
  if (env.WHO?.role !== "creator") return null;
  const max = limitFor(env, kind), left = Math.max(0, max - (await usedToday(env, env.WHO.id))[kind]);
  if (left >= n) return null;
  const what = LIMIT_KINDS[kind][2];
  return { error: left ? `Only ${left} of today's ${max} free ${what} left. Ask for fewer at once.` : `You've used today's ${max} free ${what}. More tomorrow (resets at midnight Central).`, kind, limit: max, left };
}
async function charge(env, kind, n = 1) {
  if (env.WHO?.role !== "creator" || n <= 0) return;
  await env.DB.prepare(`INSERT INTO creator_usage (creator_id, day, kind, count) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(creator_id, day, kind) DO UPDATE SET count = count + excluded.count`).bind(env.WHO.id, today(), kind, n).run();
}

const ownPrefix = (env) => (env.WHO?.role === "creator" ? `u/${env.WHO.id}/` : "");
const mediaKey = (env, folder, ext) => `${ownPrefix(env)}${folder}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
const whoKey = (env) => (env.WHO?.role === "creator" ? `c:${env.WHO.id}` : "owner");
const projectKey = (env, id) => (env.WHO?.role === "creator" ? `c:${env.WHO.id}:${id}` : String(id));
function storageMax(env) {
  const mb = parseInt(env.CREATOR_STORAGE_MB, 10);
  return (Number.isFinite(mb) && mb > 0 ? mb : storageKind(env) === "r2" ? 2048 : 100) * 1048576;
}

// Brand kit: what goes on the watermark, end card, cover and post captions.
function cleanBrand(b, env) {
  b = b && typeof b === "object" ? b : {};
  const link = cleanText(b.link, 200), pre = ownPrefix(env), logoKey = String(b.logo?.r2Key || "");
  return {
    name: cleanText(b.name, 60),
    tagline: cleanText(b.tagline, 80),
    handle: cleanText(b.handle, 40),
    link: /^https?:\/\/\S+$/i.test(link) ? link : "",
    contact: cleanText(b.contact, 100),
    color: /^#[0-9a-f]{6}$/i.test(b.color || "") ? b.color : "",
    watermark: b.watermark !== false,
    logo: logoKey && !logoKey.includes("..") && logoKey.startsWith(pre) && /^logos\//.test(logoKey.slice(pre.length))
      && /^https?:\/\/[^\s]+$/.test(String(b.logo.url || "")) && String(b.logo.url).endsWith(`/media/${logoKey}`)
      ? { r2Key: logoKey, url: cleanText(b.logo.url, 400) } : null,
  };
}
function defaultBrand(env) {
  if (env.WHO?.role !== "creator") {
    const b = brand(env);
    return { name: b.label, tagline: `RECORD LABEL · ARTIST ${b.artist}`, handle: b.artist, link: b.fanPage, contact: `${b.phone} · ${b.email}`, color: "", watermark: true, logo: null };
  }
  return { name: env.WHO.name, tagline: "", handle: "", link: "", contact: "", color: "", watermark: true, logo: null };
}
async function loadBrand(env) {
  const row = env.DB ? await env.DB.prepare(`SELECT data FROM brands WHERE id = ?1`).bind(env.WHO.id).first() : null;
  if (!row) return { ...defaultBrand(env), saved: false };
  try { return { ...defaultBrand(env), ...JSON.parse(row.data), saved: true }; } catch { return { ...defaultBrand(env), saved: false }; }
}
async function saveBrand(env, body, cors) {
  const b = cleanBrand(body.brand, env);
  if (!b.name) return json({ error: "Add a name for your brand" }, 400, cors);
  await env.DB.prepare(`INSERT INTO brands (id, data, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`)
    .bind(env.WHO.id, JSON.stringify(b), Date.now()).run();
  return json({ ok: true, brand: { ...b, saved: true } }, 200, cors);
}

async function me(env, cors) {
  const who = env.WHO, out = { ok: true, role: who.role, brand: await loadBrand(env) };
  if (who.role === "creator") {
    const used = await usedToday(env, who.id), limits = {};
    for (const k of Object.keys(LIMIT_KINDS)) limits[k] = limitFor(env, k);
    Object.assign(out, { name: who.name, email: who.email, limits, used, storage: { used: who.storage, max: storageMax(env) } });
  }
  return json(out, 200, cors);
}

async function admin(env, url, request, cors) {
  const path = url.pathname;
  if (path === "/admin/creators" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT id, email, name, status, limits, storage_bytes, created_at, last_seen FROM creators ORDER BY created_at DESC LIMIT 500`
    ).all();
    const { results: use } = await env.DB.prepare(`SELECT creator_id, kind, count FROM creator_usage WHERE day = ?1`).bind(today()).all();
    const defaults = {};
    for (const k of Object.keys(LIMIT_KINDS)) defaults[k] = limitFor(env, k, {});
    const creators = (results || []).map((c) => {
      const own = parseLimits(c.limits), used = zeroUse();
      for (const u of use || []) if (u.creator_id === c.id && u.kind in used) used[u.kind] = u.count;
      const limits = {};
      for (const k of Object.keys(LIMIT_KINDS)) limits[k] = limitFor(env, k, own);
      return { id: c.id, email: c.email, name: c.name, status: c.status, limits, custom: own, used, storage: c.storage_bytes, createdAt: c.created_at, lastSeen: c.last_seen };
    });
    return json({ ok: true, creators, defaults, storageMax: storageMax({ ...env, WHO: null }) }, 200, cors);
  }
  if (path === "/admin/invite" && request.method === "POST") {
    const body = await readJson(request), email = cleanEmail(body.email), name = cleanText(body.name, 60);
    if (!okEmail(email)) return json({ error: "Enter the creator's email address" }, 400, cors);
    let c = await env.DB.prepare(`SELECT id, name, status, pass_hash FROM creators WHERE email = ?1`).bind(email).first();
    if (!c) {
      if (!name) return json({ error: "Enter the creator's name" }, 400, cors);
      c = { id: randomHex(12), name, status: "invited", pass_hash: null };
      await env.DB.prepare(`INSERT INTO creators (id, email, name, status, created_at) VALUES (?1, ?2, ?3, 'invited', ?4)`).bind(c.id, email, name, Date.now()).run();
    } else if (name && name !== c.name) {
      await env.DB.prepare(`UPDATE creators SET name = ?2 WHERE id = ?1`).bind(c.id, name).run();
      c.name = name;
    }
    const code = randomToken(24), expires = Date.now() + INVITE_MS;
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM invites WHERE creator_id = ?1 AND used_at IS NULL`).bind(c.id),
      env.DB.prepare(`INSERT INTO invites (code_hash, creator_id, expires_at) VALUES (?1, ?2, ?3)`).bind(await sha256hex(code), c.id, expires),
    ]);
    return json({ ok: true, link: `${url.origin}/?invite=${code}`, expiresAt: expires, reset: !!c.pass_hash, creator: { id: c.id, email, name: c.name, status: c.status } }, 200, cors);
  }
  if (path === "/admin/creator" && request.method === "POST") {
    const body = await readJson(request), id = String(body.id || "");
    const c = await env.DB.prepare(`SELECT id, status FROM creators WHERE id = ?1`).bind(id).first();
    if (!c) return json({ error: "Creator not found" }, 404, cors);
    if (body.status !== undefined) {
      if (!["active", "paused"].includes(body.status)) return json({ error: "status must be active or paused" }, 400, cors);
      if (body.status === "active" && c.status === "invited") return json({ error: "They haven't joined yet. Send their invite link." }, 400, cors);
      await env.DB.prepare(`UPDATE creators SET status = ?2 WHERE id = ?1`).bind(id, body.status).run();
      if (body.status === "paused") await env.DB.prepare(`DELETE FROM sessions WHERE creator_id = ?1`).bind(id).run();
    }
    if (body.limits !== undefined) {
      const lim = {};
      for (const k of Object.keys(LIMIT_KINDS)) {
        const n = body.limits?.[k];
        if (n === null || n === "" || n === undefined) continue;
        const v = parseInt(n, 10);
        if (!Number.isFinite(v) || v < 0 || v > 1000) return json({ error: `${LIMIT_KINDS[k][2]} must be a number from 0 to 1000` }, 400, cors);
        lim[k] = v;
      }
      await env.DB.prepare(`UPDATE creators SET limits = ?2 WHERE id = ?1`).bind(id, JSON.stringify(lim)).run();
    }
    return json({ ok: true }, 200, cors);
  }
  if (path === "/admin/creator" && request.method === "DELETE") {
    const id = url.searchParams.get("id") || "";
    const c = await env.DB.prepare(`SELECT id FROM creators WHERE id = ?1`).bind(id).first();
    if (!c) return json({ error: "Creator not found" }, 404, cors);
    const pre = `c:${id}:`;
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM sessions WHERE creator_id = ?1`).bind(id),
      env.DB.prepare(`DELETE FROM invites WHERE creator_id = ?1`).bind(id),
      env.DB.prepare(`DELETE FROM creator_usage WHERE creator_id = ?1`).bind(id),
      env.DB.prepare(`DELETE FROM brands WHERE id = ?1`).bind(id),
      env.DB.prepare(`DELETE FROM studio_projects WHERE substr(id, 1, ?2) = ?1`).bind(pre, pre.length),
      env.DB.prepare(`DELETE FROM creators WHERE id = ?1`).bind(id),
    ]);
    const filesRemoved = await deletePrefix(env, `u/${id}/`);
    return json({ ok: true, removed: id, filesRemoved }, 200, cors);
  }
  return json({ error: "Route not found" }, 404, cors);
}

// Best effort: remove a removed creator's files from R2 and the KV backup.
async function deletePrefix(env, prefix) {
  let n = 0;
  try {
    if (env.MEDIA_BUCKET?.list) {
      let cursor;
      do {
        const page = await env.MEDIA_BUCKET.list({ prefix, cursor });
        const keys = page.objects.map((o) => o.key);
        if (keys.length) { await env.MEDIA_BUCKET.delete(keys); n += keys.length; }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
    }
    if (env.MEDIA_KV?.list) {
      let cursor;
      do {
        const page = await env.MEDIA_KV.list({ prefix, cursor });
        for (const k of page.keys) { await env.MEDIA_KV.delete(k.name); n++; }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
    }
  } catch {}
  return n;
}

// ---------- Auto-captions and lyric timing (Gemini listens to the audio) ----------
const LISTEN_MODELS = ["gemini-3.8-flash", "gemini-3.7-flash"];
const LINES_SCHEMA = {
  type: "OBJECT",
  properties: {
    language: { type: "STRING" },
    lines: { type: "ARRAY", items: { type: "OBJECT", properties: { start: { type: "NUMBER" }, end: { type: "NUMBER" }, text: { type: "STRING" } }, required: ["start", "end", "text"] } },
  },
  required: ["lines"],
};
async function transcribe(env, body, cors) {
  requireStorage(env);
  if (!env.GEMINI_API_KEY) return json({ error: "GEMINI_API_KEY secret is not set" }, 500, cors);
  const key = String(body.r2Key || ""), pre = ownPrefix(env);
  if (!key || key.includes("..") || !key.startsWith(pre) || !/^(audio|clips|voice)\//.test(key.slice(pre.length))) {
    return json({ error: "Add the song or clip to your storage first, then try again" }, 400, cors);
  }
  const deny = await allowance(env, "caption");
  if (deny) return json(deny, 429, cors);
  const m = await getMediaBytes(env, key);
  if (!m) return json({ error: "That song or clip wasn't found in your storage" }, 404, cors);
  const mime = { "audio/mp3": "audio/mpeg", "audio/x-wav": "audio/wav", "audio/x-m4a": "audio/m4a", "video/quicktime": "video/mov" }[m.type] || m.type;
  const media = m.size <= 15 * 1048576
    ? { inlineData: { mimeType: mime, data: bytesToB64(m.bytes) } }
    : { fileData: { mimeType: mime, fileUri: await sendToGemini(env, m.bytes, mime) } };
  const mode = body.mode === "captions" ? "captions" : "lyrics", known = cleanLyrics(body.lyrics);
  const ask = mode === "lyrics"
    ? (known
      ? `These are the lyrics of this song, in order:\n"""\n${known}\n"""\nListen to the song and find when each lyric line is sung. Return every line, using exactly the wording above, with the second it starts and the second it ends, measured from the very start of the file. If a line is sung more than once, include each time it is sung.`
      : `Listen to this song and write down every sung lyric line in order, with the second it starts and the second it ends, measured from the very start of the file. Break lines at natural phrase breaks, about 4 to 9 words each. Skip instrumental parts. Write words as they are sung.`)
    : `Write captions for all the speech in this recording, in order, with the second each caption starts and ends, measured from the very start of the file. Keep each caption short: at most 7 words and 42 characters. Leave out filler sounds like um and uh.`;
  let data, model, lastErr;
  for (model of LISTEN_MODELS) {
    const resp = await fetch(`${GEMINI}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [media, { text: ask + "\nTimes are decimal seconds (for example 12.4). Answer only with JSON." }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: LINES_SCHEMA, temperature: 0 },
      }),
    });
    data = await resp.json().catch(() => ({}));
    if (resp.ok) { lastErr = null; break; }
    lastErr = data.error || data;
    if (resp.status !== 404) break;
  }
  if (lastErr) return json({ error: "Gemini couldn't listen to that file", details: lastErr }, 502, cors);
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  let parsed;
  try { parsed = JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim()); } catch { parsed = null; }
  const lines = cleanLines(parsed?.lines);
  if (!lines.length) return json({ error: mode === "lyrics" ? "No sung words were found in that song" : "No speech was found in that clip" }, 422, cors);
  await charge(env, "caption");
  return json({ ok: true, mode, model, language: cleanText(parsed.language, 20), lines }, 200, cors);
}
function cleanLyrics(t) {
  return String(t || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 300).join("\n").slice(0, 12000);
}
function cleanLines(raw) {
  const sec = (v) => typeof v === "number" ? v : typeof v === "string" ? (v.includes(":") ? v.split(":").reduce((a, x) => a * 60 + parseFloat(x || 0), 0) : parseFloat(v)) : NaN;
  const out = [];
  for (const l of (Array.isArray(raw) ? raw : []).slice(0, 800)) {
    const text = cleanText(l?.text, 200);
    let s = sec(l?.start), e = sec(l?.end);
    if (!text || !Number.isFinite(s) || s < 0 || s > 36000) continue;
    if (!Number.isFinite(e) || e <= s) e = s + Math.min(6, 0.35 * text.split(" ").length + 0.8);
    out.push({ start: Math.round(s * 100) / 100, end: Math.round(e * 100) / 100, text });
  }
  out.sort((a, b) => a.start - b.start);
  for (let i = 0; i < out.length - 1; i++) if (out[i].end > out[i + 1].start) out[i].end = out[i + 1].start;
  return out.filter((x) => x.end - x.start >= 0.2);
}
// Files over 15 MB go through Gemini's file upload instead of inside the request.
async function sendToGemini(env, bytes, mime) {
  const start = await fetch("https://generativelanguage.googleapis.com/upload/v1beta/files", {
    method: "POST",
    headers: {
      "x-goog-api-key": env.GEMINI_API_KEY, "X-Goog-Upload-Protocol": "resumable", "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(bytes.length), "X-Goog-Upload-Header-Content-Type": mime, "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: "mclearn-studio" } }),
  });
  const up = start.headers.get("x-goog-upload-url");
  if (!start.ok || !up) throw Object.assign(new Error("Couldn't send the file to Gemini"), { status: 502 });
  const fin = await fetch(up, { method: "POST", headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" }, body: bytes });
  let file = (await fin.json().catch(() => ({}))).file;
  if (!fin.ok || !file?.uri) throw Object.assign(new Error("Gemini didn't accept the file"), { status: 502 });
  for (let i = 0; i < 20 && file.state === "PROCESSING"; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    file = await (await fetch(`${GEMINI}/${file.name}`, { headers: { "x-goog-api-key": env.GEMINI_API_KEY } })).json();
  }
  if (file.state === "FAILED") throw Object.assign(new Error("Gemini couldn't read that file"), { status: 502 });
  return file.uri;
}

// ---------- Edit by typing: a plain request becomes checked edit steps ----------
const ASSIST_OPS = ["set_project", "set_scene", "set_all_scenes", "add_scene", "delete_scene", "add_text", "add_sticker", "set_layer", "delete_layer", "add_voice", "set_post_caption"];
const STEP_FIELDS = {
  scene: "INTEGER", layer: "INTEGER", after: "INTEGER", title: "STRING", prompt: "STRING", text: "STRING", voice: "STRING", sticker: "STRING", font: "STRING", color: "STRING", bg: "STRING",
  anim: "STRING", motion: "STRING", trans: "STRING", look: "STRING", style: "STRING", capStyle: "STRING", capPos: "STRING", lyricMode: "STRING", aspect: "STRING", hook: "STRING",
  length: "NUMBER", start: "NUMBER", end: "NUMBER", x: "NUMBER", y: "NUMBER", size: "NUMBER", vol: "NUMBER", opacity: "NUMBER", slateSecs: "NUMBER", sound: "BOOLEAN",
};
const ASSIST_SCHEMA = {
  type: "OBJECT",
  properties: {
    reply: { type: "STRING" },
    steps: { type: "ARRAY", items: { type: "OBJECT", properties: { op: { type: "STRING", enum: ASSIST_OPS },
      ...Object.fromEntries(Object.entries(STEP_FIELDS).map(([k, t]) => [k, { type: t }])) }, required: ["op"] } },
  },
  required: ["reply", "steps"],
};
// Caption and lyric translation: one line in, one line out, same order. Uses one AI edit from the daily allowance.
const LANGS = { es: "Spanish", "es-MX": "Mexican Spanish", pt: "Brazilian Portuguese", fr: "French", ht: "Haitian Creole", de: "German", it: "Italian",
  zh: "Simplified Chinese", ja: "Japanese", ko: "Korean", hi: "Hindi", ar: "Arabic", tl: "Tagalog", vi: "Vietnamese", sw: "Swahili", yo: "Yoruba", en: "English" };
async function translate(env, body, cors) {
  if (!env.GEMINI_API_KEY) return json({ error: "GEMINI_API_KEY secret is not set" }, 500, cors);
  const to = LANGS[body.to] ? body.to : null;
  if (!to) return json({ error: "Pick a language to translate into" }, 400, cors);
  const lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 400).map((x) => cleanText(x, 200));
  if (!lines.length || !lines.some(Boolean)) return json({ error: "There are no captions or lyrics to translate yet" }, 400, cors);
  const deny = await allowance(env, "assist");
  if (deny) return json(deny, 429, cors);
  const lyrics = body.kind === "lyrics";
  const prompt = `Translate these ${lyrics ? "song lyric lines" : "video captions"} into ${LANGS[to]}.
Rules:
- Return exactly ${lines.length} lines, in the same order: line N of your answer translates line N below. Never merge, split, skip or add lines. An empty line stays empty.
- Keep each line short enough to read on screen. Use natural, everyday ${LANGS[to]} a native speaker would say, not word-for-word.
${lyrics ? "- These are lyrics: carry the meaning and feeling; don't force rhymes.\n" : ""}- Keep names of people, places, brands, songs and "McLearn Media" exactly as written. Keep hashtags and @handles unchanged.
- If a line is already in ${LANGS[to]}, return it as it is.
Lines (JSON array): ${JSON.stringify(lines)}`;
  let data, lastErr;
  for (const model of LISTEN_MODELS) {
    const resp = await fetch(`${GEMINI}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.2,
        responseSchema: { type: "OBJECT", properties: { lines: { type: "ARRAY", items: { type: "STRING" } } }, required: ["lines"] } } }),
    });
    data = await resp.json().catch(() => ({}));
    if (resp.ok) { lastErr = null; break; }
    lastErr = data.error || data;
    if (resp.status !== 404) break;
  }
  if (lastErr) return json({ error: "Gemini couldn't translate right now. Try again in a minute.", details: lastErr }, 502, cors);
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  let out; try { out = JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim()); } catch { out = null; }
  const got = out && Array.isArray(out.lines) ? out.lines.map((x) => cleanText(typeof x === "string" ? x : "", 200)) : null;
  if (!got || got.length !== lines.length) return json({ error: "The translation came back incomplete. Try again." }, 502, cors);
  await charge(env, "assist");
  return json({ ok: true, to, language: LANGS[to], lines: got }, 200, cors);
}

// Make shorts: from the timed words of a video, pick up to 3 moments that stand on their own. One AI edit.
async function highlights(env, body, cors) {
  if (!env.GEMINI_API_KEY) return json({ error: "GEMINI_API_KEY secret is not set" }, 500, cors);
  const dur = +body.duration, L = [15, 30, 60].includes(+body.length) ? +body.length : 30;
  if (!(dur > 0 && dur <= 7200)) return json({ error: "The video's length didn't come through. Try again." }, 400, cors);
  const num2 = (v) => Math.round(Math.min(dur, Math.max(0, +v || 0)) * 100) / 100;
  const cues = (Array.isArray(body.cues) ? body.cues : []).slice(0, 600).map((c) => ({ a: num2(c && c.a), b: num2(c && c.b), text: cleanText(c && c.text, 200) })).filter((c) => c.text && c.b > c.a);
  if (!cues.length) return json({ error: "Add lyrics, voice-overs or auto-captions first, so AI knows what's said" }, 400, cors);
  const scenes = (Array.isArray(body.scenes) ? body.scenes : []).slice(0, 80).map((x) => ({ a: num2(x && x.a), b: num2(x && x.b), title: cleanText(x && x.title, 60) }));
  const deny = await allowance(env, "assist");
  if (deny) return json(deny, 429, cors);
  const prompt = `You are a short-form video editor for TikTok, Instagram Reels and YouTube Shorts. From this ${cleanText(body.kind, 20) || "video"}'s timed words, pick up to 3 moments that each work as a stand-alone short of about ${L} seconds (between ${Math.round(L * .6)} and ${Math.round(L * 1.3)} seconds).
Rules:
- Each moment starts where a line starts and ends where a line ends, so no one is cut off mid-sentence.
- The first 3 seconds should hook a viewer who is scrolling; the moment must make sense without the rest of the video.
- For songs, favor the chorus or the most memorable lines. For talking videos, favor a complete point, story or punchline.
- Moments must not overlap. Best moment first. Fewer than 3 is fine if the video doesn't have more good ones.
- For each: start and end in seconds (video time), an on-screen hook title of at most 8 words, and one short sentence on why it works.
Video title: ${cleanText(body.title, 120)}
Video length: ${dur} seconds
Scenes: ${JSON.stringify(scenes)}
Timed words (a = start, b = end, in seconds): ${JSON.stringify(cues)}`;
  let data, lastErr;
  for (const model of LISTEN_MODELS) {
    const resp = await fetch(`${GEMINI}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.3,
        responseSchema: { type: "OBJECT", properties: { clips: { type: "ARRAY", items: { type: "OBJECT", properties: { start: { type: "NUMBER" }, end: { type: "NUMBER" }, title: { type: "STRING" }, why: { type: "STRING" } }, required: ["start", "end", "title", "why"] } } }, required: ["clips"] } } }),
    });
    data = await resp.json().catch(() => ({}));
    if (resp.ok) { lastErr = null; break; }
    lastErr = data.error || data;
    if (resp.status !== 404) break;
  }
  if (lastErr) return json({ error: "Gemini couldn't look for moments right now. Try again in a minute.", details: lastErr }, 502, cors);
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  let out; try { out = JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim()); } catch { out = null; }
  if (!out || !Array.isArray(out.clips)) return json({ error: "The AI's answer couldn't be read. Try again." }, 502, cors);
  // keep only sensible, in-range, non-overlapping picks of roughly the asked length
  const clips = [];
  for (const c of out.clips) {
    const ra = +(c && c.start), rb = +(c && c.end);
    if (!Number.isFinite(ra) || !Number.isFinite(rb) || ra < -0.5 || rb > dur + 0.5) continue; // outside the video: the AI misread it
    const a = num2(ra), b = num2(rb), len = b - a;
    if (!(len >= L * .5 && len <= L * 1.6) || clips.some((x) => a < x.end && b > x.start)) continue;
    clips.push({ start: a, end: b, title: cleanText(c.title, 60) || "Short", why: cleanText(c.why, 160) });
    if (clips.length === 3) break;
  }
  if (clips.length) await charge(env, "assist"); // nothing usable: no charge
  return json({ ok: true, clips }, 200, cors);
}

// Smart reframe: where is the main subject in each picture? Up to 12 small frames per call; one AI edit.
async function focusPoints(env, body, cors) {
  if (!env.GEMINI_API_KEY) return json({ error: "GEMINI_API_KEY secret is not set" }, 500, cors);
  const frames = Array.isArray(body.frames) ? body.frames : [];
  if (!frames.length) return json({ error: "No scenes to frame" }, 400, cors);
  if (frames.length > 12) return json({ error: "Up to 12 scenes at a time" }, 400, cors);
  for (const f of frames) {
    if (!f || typeof f.data !== "string" || f.data.length > 400000 || !/^[A-Za-z0-9+/]+=*$/.test(f.data) || !["image/jpeg", "image/png"].includes(f.mime)) return json({ error: "One of the scene pictures couldn't be read. Try again." }, 400, cors);
  }
  const deny = await allowance(env, "assist");
  if (deny) return json(deny, 429, cors);
  const n = frames.length, parts = [{ text: `You help a video editor crop pictures to a new shape without cutting off what matters. For each of the ${n} pictures below, in order, find the main subject: if there are people, the face and upper body of the person who is speaking or most central; otherwise the main object or action. Return the center of that subject as x and y, from 0 (left or top edge) to 1 (right or bottom edge). If there's no clear subject, return x 0.5, y 0.5 and found false. Return exactly ${n} answers, one per picture, in the same order.` }];
  frames.forEach((f, i) => parts.push({ text: `Picture ${i + 1}:` }, { inlineData: { mimeType: f.mime, data: f.data } }));
  let data, lastErr;
  for (const model of LISTEN_MODELS) {
    const resp = await fetch(`${GEMINI}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json", temperature: 0,
        responseSchema: { type: "OBJECT", properties: { points: { type: "ARRAY", items: { type: "OBJECT", properties: { x: { type: "NUMBER" }, y: { type: "NUMBER" }, found: { type: "BOOLEAN" } }, required: ["x", "y", "found"] } } }, required: ["points"] } } }),
    });
    data = await resp.json().catch(() => ({}));
    if (resp.ok) { lastErr = null; break; }
    lastErr = data.error || data;
    if (resp.status !== 404) break;
  }
  if (lastErr) return json({ error: "Gemini couldn't look at the scenes right now. Try again in a minute.", details: lastErr }, 502, cors);
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  let out; try { out = JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim()); } catch { out = null; }
  if (!out || !Array.isArray(out.points) || out.points.length !== n) return json({ error: "The AI's answer didn't match the scenes. Try again." }, 502, cors);
  // Accept 0–1, or Gemini's 0–1000 box scale if it slips into it (decided per point), and keep every answer inside the frame.
  const fix = (v, k) => (Number.isFinite(+v) ? Math.min(1, Math.max(0, +v / k)) : 0.5);
  const points = out.points.map((p) => { if (!p || p.found === false) return { x: 0.5, y: 0.5, found: false };
    const k = Math.max(+p.x || 0, +p.y || 0) > 1 ? 1000 : 1; return { x: fix(p.x, k), y: fix(p.y, k), found: true }; });
  await charge(env, "assist");
  return json({ ok: true, points }, 200, cors);
}

async function assist(env, body, cors) {
  if (!env.GEMINI_API_KEY) return json({ error: "GEMINI_API_KEY secret is not set" }, 500, cors);
  const ask = cleanText(body.request, 600);
  if (!ask) return json({ error: "Type what you want to change" }, 400, cors);
  const deny = await allowance(env, "assist");
  if (deny) return json(deny, 429, cors);
  const project = JSON.stringify(body.project || {}).slice(0, 30000);
  const allowed = {};
  for (const [k, v] of Object.entries(body.allowed || {}).slice(0, 20)) if (Array.isArray(v)) allowed[cleanText(k, 30)] = v.slice(0, 60).map((x) => cleanText(x, 40));
  const prompt = `You are the editing assistant inside McLearn Media Studio, a video app for creators. Turn the creator's request into edit steps for their project.
Rules:
- Use only these operations: ${ASSIST_OPS.join(", ")}. Use only the allowed values listed below for looks, styles, motions, transitions, caption styles, positions, lyric modes, shapes, stickers, fonts, animations, aspects and voices.
- Scenes and layers are numbered from 1 exactly as listed in the project. Times are seconds from the start of the video; "playhead" is where the creator is now.
- Positions: x and y go from 0 (left/top) to 1 (right/bottom); 0.5 is the center. Text size is a share of the frame height (0.03 small to 0.12 huge). Sticker size is 0.1 to 0.5.
- "length" on set_scene or set_all_scenes changes how long scenes last; later scenes move to follow.
- You can't make new AI pictures, clips or voices, upload files, record or post. If asked, say in the reply which button to tap instead (for example "Make all missing pictures" in Scenes) and add no steps for it.
- If the request is unclear or impossible, return no steps and ask one short question in the reply.
- Keep the reply to one or two short, friendly sentences in plain words.
Allowed values: ${JSON.stringify(allowed)}
Project: ${project}
Request: ${ask}`;
  let data, model, lastErr;
  for (model of LISTEN_MODELS) {
    const resp = await fetch(`${GEMINI}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", responseSchema: ASSIST_SCHEMA, temperature: 0.2 } }),
    });
    data = await resp.json().catch(() => ({}));
    if (resp.ok) { lastErr = null; break; }
    lastErr = data.error || data;
    if (resp.status !== 404) break;
  }
  if (lastErr) return json({ error: "Gemini couldn't work out the edits", details: lastErr }, 502, cors);
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  let out;
  try { out = JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim()); } catch { out = null; }
  if (!out) return json({ error: "Gemini's answer couldn't be read. Try saying it another way." }, 502, cors);
  const steps = (Array.isArray(out.steps) ? out.steps : []).filter((x) => x && ASSIST_OPS.includes(x.op)).slice(0, 40).map((x) => {
    const st = { op: x.op };
    for (const [k, t] of Object.entries(STEP_FIELDS)) {
      const v = x[k];
      if (v === undefined || v === null) continue;
      if (t === "STRING" && typeof v === "string") st[k] = cleanText(v, k === "prompt" || k === "text" ? 400 : 80);
      if ((t === "NUMBER" || t === "INTEGER") && Number.isFinite(+v)) st[k] = t === "INTEGER" ? Math.round(+v) : +v;
      if (t === "BOOLEAN" && typeof v === "boolean") st[k] = v;
    }
    return st;
  });
  await charge(env, "assist");
  return json({ ok: true, model, reply: cleanText(out.reply, 300), steps }, 200, cors);
}

// ---------- Limits, helpers ----------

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

// Read a JSON request body safely: broken, empty or non-object bodies are a 400 with a plain message, not a crash.
async function readJson(request) {
  let v;
  try { v = await request.json(); } catch { throw Object.assign(new Error("The studio couldn't read that request. Refresh the page and try again."), { status: 400 }); }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw Object.assign(new Error("That request was missing its details. Refresh the page and try again."), { status: 400 });
  return v;
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    // private answers (accounts, projects) are never stored by browsers or proxies; /brand sets its own cache time
    headers: { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", ...extra },
  });
}
