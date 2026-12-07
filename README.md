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
- **Step 1 → "your released songs" → Who Am I (Remastered)** → 5 acts, your real timed lyrics, 90.1 BPM. Loads only when you choose it, and adds no person: faces come only from cast photos you upload and tick per scene.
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
- **Creator beta (invite-only):** the owner signs in with `STUDIO_ACCESS_TOKEN` and invites creators from Home → Creators. A creator joins from a one-time link (14 days), sets a password (PBKDF2), and gets their own projects (`c:<id>:` in D1), files (`u/<id>/` in storage), brand kit and a free daily AI allowance (`CREATOR_DAILY_*` in wrangler.toml; per-creator override in the app). Owner can pause, reset or remove creators. Tables are created by the Worker itself on first request. Beta terms: `public/terms.html`.
- **Brand kit:** name, handle, tagline, link, contact line, accent color, logo and corner-mark switch, saved per account (`/me/brand`), used by the corner mark, end card, cover and post captions.
- **Your own clips:** add up to 40 clips/photos at once to build the timeline, keep each clip's sound (with loudness and auto-ducking of the song), split at the playhead, set where a clip starts. iPhone .mov accepted.
- **AI listening (`/transcribe`, Gemini 3.8 Flash with 3.7 Flash fallback):** times song lyrics (matching pasted lyrics or writing them down) and writes timed captions for clips; files over 15 MB go through Gemini file upload.
- **Layers (Step 4):** photo/clip picture-in-picture, text (5 fonts, color, box/pill/brand background, outline) and stickers (SUBSCRIBE, FOLLOW, LINK IN BIO, OUT NOW, SAVE THE DATE, arrow, circle, star, heart, emoji) with timing, motion (pop, fade, slide, pulse), opacity, tilt, order; drag to move and corner-drag to resize on the preview. Clip layers play in sync with their own sound.
- **Green screen:** green/blue/picked-color keying with strength and edge softness (with spill removal); **AI background removal** for photos (Gemini places the subject on pure green, then the studio keys it).
- **Templates:** 8 built-in layouts (song teaser, talking head, reaction PiP, event promo, quote/scripture card, before & after, product ad, YouTube intro) plus save-your-own (device + account, stored as `template--*` projects).
- **Type to edit (`/assist`):** plain requests become whitelisted edit steps (scenes, timing, looks, captions, text, stickers, layers, voice lines, post caption), applied as one Undo step; never spends on AI media. Creator allowance `CREATOR_DAILY_ASSISTS` (30).
- **Install & offline:** installs to the iPhone/iPad home screen or Chromebook shelf (`manifest.webmanifest`, icons in `public/icons/`). `public/sw.js` keeps a copy of the studio so it opens with no internet; it is network-first (updates show right away) and never caches AI, storage or project routes.
- **Safety nets:** undo/redo, plain-language errors, screen kept awake while recording, cost prompts before bulk AI work.
- **Five-round audit (December 2026), added along the way:**
  - *Round 1:* every saved project is repaired on load (`fixProject`), security headers (`public/_headers`), share sheet, `.srt` captions file, posting reminder (`.ics`), copy caption.
  - *Round 2:* cloud auto-backup with a two-device guard (`baseUpdatedAt`, 409 + "Open the newer copy / Keep mine"), save-failure warning, recording pauses when you leave the app, beat finder (tempo + first beat from the song).
  - *Round 3:* safe body reading on every route (`readJson`), no internal errors shown, clip jobs private to whoever started them (`job_owners`), **Remove pauses** (on-device silence cutting with everything rippled), **Translate** captions and lyrics (`/translate`, 17 languages, separate translated `.srt`), arrow-key layer nudging and position sliders, beat lines on the timeline.
  - *Round 4:* **Smart reframe** (per-scene focus point + `/focus` AI subject finding, 12 scenes per AI edit), **Share to McLearn Studio** from the Chromebook/Android share menu (`share_target`), sign-in fallback for iOS before 15.4, verified offline use.
  - *Round 5:* master **safety limiter** + soft ceiling (recordings never distort), **sound level meter**, **Clear voice** for talking clips (rumble cut, clarity, leveling), **Make shorts** (`/highlights`: AI picks stand-alone moments; one tap trims a new project and backs up the full one first), clips no longer replay their sound past their end, clips start the video when the scene plan is untouched, posting platform follows the type, Auto-captions listen once per clip even when it's cut into pieces.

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
| GET/POST /project, GET /projects | yes | Cloud sync (`baseUpdatedAt` guards two-device overwrites: 409 when the cloud copy is newer; `force` to keep yours) |
| POST /translate | yes | `{to, kind, lines[]}` → the same number of lines in that language (one AI edit) |
| POST /focus | yes | `{frames:[{data, mime}]}` (up to 12) → main-subject focus points for reframing (one AI edit) |
| POST /highlights | yes | `{duration, length, cues[], scenes[]}` → up to 3 stand-alone short moments (one AI edit; free if none usable) |
| POST /share-target | no | Share-menu fallback before the offline helper is installed (redirects with a tip) |
| GET /presets/who-am-i | yes | Who Am I template |
| GET /brand | no | Label & contact info |
| GET /media/... | no | Stored images/clips/audio (random names) |

Models: `gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image`, `gemini-omni-1.1-flash`, `gemini-omni-flash-preview`. AI video is 16:9 or 9:16 only.

## Honest limits
- Tested with stand-ins for Google and Cloudflare: about 800 automatic checks across 35 suites (Chrome desktop and iPhone-size screen), 600 hostile server requests, and real recordings measured with ffmpeg (limiter, Clear voice, clip sound). Real AI quality (translation, framing, short picks) can only be confirmed with your Gemini key.
- Frame-rate on real phones can't be measured on the test machine (no graphics chip); the app's own drawing code was profiled and isn't the bottleneck. Check playback smoothness on your iPhone and Chromebook.
- Share to McLearn Studio works on Chromebook and Android once installed; iPhone/iPad don't allow web apps in the share menu.
- Clear voice is a sound filter (rumble cut, clarity, leveling), not AI noise removal. The first real AI video will confirm whether Google accepts background mode; if not, the app waits for the clip instead — both paths are built.
- Recording runs in real time (a 3:19 song takes 3:19). iPhone/iPad save MP4; Chromebook saves MP4 or WebM depending on Chrome version.
- Google charges for each keyframe and clip on your Gemini key; the daily video limit caps clip spending.
