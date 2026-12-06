# McLearn Media Studio
Mclearn code book · McLearn Media LLC · Writer & Executive Producer Michael Shun McLaurin · Artist MP

One Cloudflare app: the studio page **and** its secure API.
Live address after deploy: **https://mclearn-studio.mclearn2025.workers.dev**

```
mclearn-studio/
├── worker.js        API: AI keyframes & clips, uploads, cloud sync, brand, presets
├── wrangler.toml    Cloudflare settings (database already created and filled in)
├── public/          Everything here goes live (studio page, help, icons, offline files)
├── preview/         Preview mode only, never deployed: preview-shim.js + a sample clip
├── scripts/
│   ├── strip-preview.mjs   Runs before every deploy; removes any preview code from public/
│   └── build-preview.mjs   Builds the Claude preview copy into dist-preview/
└── README.md
```

## Preview vs. live (automatic)
- **Live:** Cloudflare runs `node scripts/strip-preview.mjs` before every deploy (`[build]` in `wrangler.toml`).
  It deletes any stray `preview-shim.js` / `clip.mp4` in `public/`, removes the preview script tag and anything
  between `<!-- PREVIEW-ONLY:START -->` and `<!-- PREVIEW-ONLY:END -->`, and **stops the deploy** if any preview code is left.
  Nothing to remember: the live app can't ship in simulated mode.
- **Preview:** `node scripts/build-preview.mjs` copies the real page and the real `worker.js` into `dist-preview/`
  and adds the preview shim and banner. That folder is what the Claude preview link shows. It is not committed.

## Already done for you
- D1 database `mclearn_studio_db` created in your Cloudflare account, tables ready.
- KV storage `mclearn-studio-media-kv` created as no-card backup storage (25 MB per file).
- Both IDs filled into `wrangler.toml`. The app deploys and works today without R2.

## Deploy — 5 steps, all from your phone or Chromebook
1. **(Optional, recommended later) R2 storage:** dash.cloudflare.com → **R2 Object Storage** → Enable (free tier; asks for a card). Then tell Claude — it creates the bucket and switches the app over; old files keep working.
2. **GitHub:** create a **private** repo named `mclearn-studio`. Upload `worker.js`, `wrangler.toml`, `README.md`, `.gitignore`, then **Add file → Create new file**, type `public/index.html` as the name (the slash makes the folder) and paste the studio page in. Commit.
3. **Cloudflare:** Workers & Pages → **Create** → **Import a repository** → `mclearn-studio` → Deploy. Leave build command empty; deploy command stays `npx wrangler deploy`.
   If the repo isn't listed: github.com/settings/installations → Cloudflare Workers and Pages → Configure → add `mclearn-studio`.
4. **Secrets:** mclearn-studio → **Settings → Variables and Secrets → Add** (type **Secret**):
   - `GEMINI_API_KEY` — from aistudio.google.com → Get API key
   - `STUDIO_ACCESS_TOKEN` — a long random password (only you know it)
   Then **Deployments → Retry/Redeploy** so the secrets take effect.
5. **Open** https://mclearn-studio.mclearn2025.workers.dev → paste your token → **Save & test**. All three should read ready: Storage, Database, Gemini key.

## Using it
- **Load "Who Am I (Remastered)"** → 5 acts, your real timed lyrics, 90.1 BPM, locked character.
- **Cast & face lock** → add IMG_1174 (or any photo you have rights to); tick it on a shot.
- **Generate** = AI keyframe. Switch a shot to **AI video clip (Omni)** for motion (counts toward the daily limit).
- **Use my own image/clip** → put your existing keyframes or Gemini clips on any shot (free).
- **Choose song** → saved to storage so every device has it.
- **Cloud save / Cloud load** with project ID `who-am-i-master` to move between iPhone, iPad and Chromebook.
- **Record video** → plays the whole song in real time with lyrics and the McLearn Media end-slate, then **Save video**.

## What the studio does (December 2026)
- **Step-by-step layout:** Home dashboard → Song → Type & look → Scenes → Voice & words → Finish & post → How to use (`help.html`).
- **Home:** self-ticking checklist, My projects (open/remove), System check, Problems log with fixes and a copyable report.
- **Song & lyrics:** drop-zone upload, tap-along lyric timing, tap tempo.
- **Scenes:** AI keyframes with face lock, 12 styles, 1–4 choices, AI video clips, your own media, camera motion, 6 transitions, beat-snapped cuts, script to scenes, **screenplay import** (Fountain `.fountain` and Final Draft `.fdx`: INT./EXT. headings become scenes, each character gets their own voice, parentheticals become delivery notes), **shot-list export** (CSV for Sheets / Excel / Numbers).
- **Voice & words:** 30 AI voices, Make all voices, auto-fit scenes to narration, 5 caption styles incl. word pop, voice-over captions, on-screen text cards.
- **Look:** 6 color looks, 9 video types (music video, lyric video, TikTok, Reels, Facebook feed, promo, story, cinematic film, visualizer), 5 shapes incl. **2.39:1 cinema widescreen** (pictures made at 21:9, clips trimmed to fit).
- **Finish & post:** platform checker (TikTok, Instagram Reels, Facebook Reels, YouTube Shorts, YouTube, X) with Reshape / Trim to fit, cover maker, 1080p/720p recording, captions for every platform incl. YouTube chapters and X length check.
- **Install & offline:** installs to the iPhone/iPad home screen or Chromebook shelf (`manifest.webmanifest`, icons in `public/icons/`). `public/sw.js` keeps a copy of the studio so it opens with no internet; it is network-first (updates show right away) and never caches AI, storage or project routes.
- **Safety nets:** undo/redo, plain-language errors, screen kept awake while recording, cost prompts before bulk AI work.

## Video types (Studio → "What are you making?")
Full music video · Lyric video · TikTok short (15/30/60 s) · Facebook/Instagram Reel (15–90 s) · Facebook feed post (4:5) · Release promo/ad (auto voice-over script) · Story/short film (narration) · Cinematic film (2.39:1 widescreen, screenplays) · Audio visualizer (square, music-reactive bars).
Each sets the shape, length, shot plan, lyric look, hook text and end-card length. Song, lyrics, cast and voice-overs carry over.

**Short-form tools:** hook text (first 3 s), start the song at any time or lyric line, TikTok/Reels safe-zone guides (never recorded), post-caption writer for TikTok / Facebook / Instagram / YouTube Shorts with your fan link.

**Image choices:** 12 styles (cinematic, photoreal, illustrated poster, comic, anime-inspired, watercolor, oil, noir, neon, vintage 35mm, 3D, minimal) and 1–4 choices per shot — tap the one you want. Each choice is a separate Gemini image.

**Voice-overs:** `POST /voice` — Gemini 3.8 Flash TTS, 30 voices, delivery presets (radio announcer, warm narrator, movie trailer, hype, calm, whisper, custom). Placed on the timeline, mixed into recordings, music lowers automatically while a voice speaks.

## Settings (wrangler.toml → [vars])
| Setting | Default | Meaning |
|---|---|---|
| DAILY_VIDEO_LIMIT | 10 | Max AI video jobs per day (Central time) |
| CONTACT_PHONE / CONTACT_EMAIL / FAN_URL / LABEL / ARTIST / WRITER | McLearn values | Shown on the studio and every end-slate (`GET /brand`) |

## API
| Route | Token | Purpose |
|---|---|---|
| GET /health | yes | Status + videos left today |
| POST /generate | yes | `{prompt, model, aspectRatio, resolution, faceLock, references, variations}` (1–4 image choices) |
| GET /jobs/:id | yes | Checks a video; saves finished clip to storage |
| POST /upload?kind=cast\|audio\|keyframe\|clip\|voice | yes | Raw file → storage (50 MB R2 / 25 MB KV) |
| POST /voice | yes | `{text, voice, style}` → WAV voice-over |
| GET/POST /project, GET /projects | yes | Cloud sync |
| GET /presets/who-am-i | yes | Who Am I template |
| GET /brand | no | Label & contact info |
| GET /media/... | no | Stored images/clips/audio (random names) |

Models: `gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image`, `gemini-omni-1.1-flash`, `gemini-omni-flash-preview`. AI video is 16:9 or 9:16 only.

## Honest limits
- Tested with stand-ins for Google and Cloudflare (27 API checks + 18 browser checks, Chrome desktop and iPhone-size screen). The first real AI video will confirm whether Google accepts background mode; if not, the app waits for the clip instead — both paths are built.
- Recording runs in real time (a 3:19 song takes 3:19). iPhone/iPad save MP4; Chromebook saves MP4 or WebM depending on Chrome version.
- Google charges for each keyframe and clip on your Gemini key; the daily video limit caps clip spending.
