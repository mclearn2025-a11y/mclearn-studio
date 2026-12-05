# McLearn Media Studio
Mclearn code book · McLearn Media LLC · Writer & Executive Producer Michael Shun McLaurin · Artist MP

One Cloudflare app: the studio page **and** its secure API.
Live address after deploy: **https://mclearn-studio.mclearn2025.workers.dev**

```
mclearn-studio/
├── worker.js        API: AI keyframes & clips, uploads, cloud sync, brand, presets
├── wrangler.toml    Cloudflare settings (database already created and filled in)
├── public/
│   └── index.html   The studio page
└── README.md
```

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

## Video types (Studio → "What are you making?")
Full music video · Lyric video · TikTok short (15/30/60 s) · Facebook/Instagram Reel (15–90 s) · Facebook feed post (4:5) · Release promo/ad (auto voice-over script) · Story/short film (narration) · Audio visualizer (square, music-reactive bars).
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
