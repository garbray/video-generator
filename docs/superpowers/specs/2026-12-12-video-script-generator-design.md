# Video Script Generator — Design

Date: 2026-12-12
Status: draft, awaiting approval

## Intent

Take a short-form video that exists (YouTube, Instagram, TikTok), understand
what it says and shows, critique it, and write a better version of it on the
same topic: a scene-by-scene script where speech, visuals and on-screen text
correlate, with each scene also expressed as a prompt for an AI scene
generator (Veo, Kling, Runway, Sora-style tools).

The user's goal is making their own content: start from a video that works,
learn why, and produce an improved version. Generating the video itself is
**out of scope for now**; the script is the deliverable, but it must be ready
to hand to a scene generator.

Source requirements: `docs/prd/requirements.md`.

## Goals

- Input: one video URL (YouTube, Instagram, TikTok), plus an optional free-text
  steering note (e.g. "make it funnier", "aim it at beginners").
- Output, per run:
  1. **Breakdown of the original**: transcript (timestamped), screenshots of key
     moments, and a critique.
  2. **New script**, scene by scene, same topic, improved.
  3. **Scene-generator prompts**, one per scene.
- Critique judged by short-form criteria: hook in the first 2–3 seconds,
  pacing / retention, one clear message, visuals reinforcing speech. Each
  critique point says what is weak *and* what the rewrite changes about it.
- Spoken lines and on-screen text stay in the source video's language.
  Generator prompts are always in English (scene generators work best with
  English prompts). The critique is in English. *(my call)*
- The rewrite may add, drop, merge or reorder beats freely; scenes don't map
  one-to-one to the original. `changed_from_original` is free-text commentary;
  the critique carries the precise links to the original's timestamps. Target
  length stays close to the original's unless the note asks otherwise; the
  model sets `target_duration_s`. *(my call)*
- Every run is saved and can be revisited; the rewrite step can be re-run on a
  saved run with a different note without re-downloading or re-transcribing.
- Exports a human-readable document and a structured file.

## Non-goals (for now)

- Calling any video-generation tool or producing video.
- Template mode (reuse the original's structure on the user's own topic) —
  planned next; the design must leave room for it (see Architecture).
- A web UI — planned later on the same core.
- Multiple users, accounts, hosting.
- Tool-specific prompt dialects (one generic scene-generator prompt style now).
- Long-form optimisation. Videos over ~3 minutes are accepted but not the focus.

## Anti-goals

- A script where speech and visuals are written independently and merely sit
  side by side. The correlation between what's said and what's shown is the
  point.
- A critique that's generic praise or advice not tied to specific moments of
  this video.
- Scene prompts that a scene generator can't act on (abstract, multi-shot, or
  longer than a generator clip).
- Core logic tangled into the CLI so the later web UI needs a rewrite.

## Constraints

- Runs locally on the user's Linux machine, single user.
- Instagram and TikTok downloads are the least reliable step (login walls,
  anti-bot). Failures must be reported clearly, with the option to use browser
  cookies; YouTube is the reliable path.
- Scene generators make clips of roughly 5–10 seconds, so each scene in the
  script is at most ~10 seconds; longer beats are split.
- Personal use of downloaded content; the tool stores source media locally
  only.

## Approaches considered

- **A. Python CLI only.** Fastest to build; outputs are files the user reviews
  side by side. Weak for reviewing visual work.
- **B. Local web app.** Best review experience (critique next to screenshots,
  per-scene editing, progress). 2–3× the work of A.
- **C. Pipeline core + thin CLI now, web UI later on the same core.** ← **chosen**

Chosen because it produces real scripts from real links soonest, which is how
we find out whether the critique and rewrite are any good (the hardest part),
while keeping the web UI and template mode cheap to add later.

## Design

### How the user meets it

```
vidscript run <url> [--note "aim it at beginners"] [--cookies-from-browser firefox]
vidscript rewrite <run-id> --note "make it funnier"   # re-run only critique+rewrite
vidscript list                                        # past runs
```

Each run writes a folder, e.g. `runs/2026-12-12_<slug>/`:

```
source.json          url, platform, title, duration, fetched-at
video.mp4            downloaded source (local only)
transcript.json      timestamped segments, language, source (captions|whisper)
frames/              screenshots of key moments, named by timestamp
critique.md
script.md            human-readable scene-by-scene script
script.json          structured script (schema below)
rewrites/            earlier critique/script versions when `rewrite` is re-run
```

### Pipeline (each step a separate core function; results cached in the run folder)

1. **Fetch**: download with yt-dlp; record metadata. Platform captions are
   fetched too when available.
2. **Transcribe**: use platform captions if present; otherwise transcribe the
   audio locally with Whisper (faster-whisper). Output timestamped segments
   and detected language.
3. **Capture frames**: ffmpeg scene-change detection, plus a frame at the
   very start (the hook). Capped to a sensible number (~12–20) for
   short-form; evenly spaced fallback if scene detection finds too few.
4. **Analyse + rewrite**: Claude (vision) gets the transcript, the frames with
   their timestamps, metadata, and the optional note. It returns the critique
   and the new script as structured output matching the schema.
5. **Render**: write `critique.md` and `script.md` from the structured result.

A step is skipped if its output already exists in the run folder (this is what
makes `rewrite` cheap).

### Script structure (`script.json`)

```
{
  "title": "...",
  "language": "es",
  "target_duration_s": 45,
  "summary": "one-line message of the video",
  "style": {                               // shared look, repeated into every prompt
    "visual_style": "warm, natural light, handheld, 9:16",
    "characters": [{"id": "host", "description": "..."}],
    "settings": [{"id": "desk", "description": "..."}]
  },
  "scenes": [
    {
      "n": 3,
      "start_s": 12, "end_s": 18,          // ≤ ~10 s per scene
      "purpose": "hook | setup | point | payoff | cta | ...",
      "voiceover": "Most people get this wrong…",
      "visual": "close-up, hands typing, warm desk lamp",
      "on_screen_text": "MISTAKE #1",
      "generator_prompt": "Close-up of hands typing on a laptop, warm lamp light, shallow depth of field, 6s",
      "changed_from_original": "original opened with a 4s intro; hook moved to first line"
    }
  ]
}
```

`script.md` renders the same content in the readable form:

```
Scene 3 · 0:12–0:18
Voiceover:   "Most people get this wrong…"
On screen:   close-up, hands typing, warm desk lamp
Text:        "MISTAKE #1"
Tool prompt: "Close-up of hands typing on a laptop, warm lamp light, shallow depth of field, 6s"
```

**Footage model (user's decision):** every scene is AI-generated footage with
a separate voiceover laid on top. Generator prompts describe silent visuals
only: no spoken lines, no lip-sync or audio direction, no on-camera speaker
talking. When the source is a talking-head video, the rewrite turns it into
voiceover plus illustrative footage. The `style` block keeps clips visually
consistent; each `generator_prompt` restates the relevant style, character and
setting descriptions in full, because every clip is generated independently.
The structure leaves room to add on-camera speaker scenes later.

The script fields other than `generator_prompt` are tool-neutral.
`generator_prompt` follows one generic scene-generator style: a single shot,
concrete subject/action/setting/camera/lighting, duration stated. Prompt
formatting lives behind one function so per-tool dialects can be added later.

### Critique structure (`critique.md`)

- One-paragraph verdict.
- Points under: Hook · Pacing & retention · Message clarity · Visual–speech
  match · Other. Each point cites the timestamp/frame it refers to, says what's
  weak, and what the rewrite does about it.

### Architecture

- `core/` — the pipeline steps, run-folder storage, and data types (source,
  transcript, frames, critique, script). No CLI or printing in here; progress
  is reported through a callback so a web UI can stream it later.
- `cli/` — argument parsing and console output only.
- The analyse/rewrite step takes a **mode** parameter (`improve` now;
  `template` later, which will add a user-topic input). Prompts per mode live
  in their own files.

## Decisions made by me (not explicitly by the user)

- Python; yt-dlp, faster-whisper (local), ffmpeg, Anthropic SDK.
- A shared `style` block (look, recurring characters, settings) in the script.
- Claude does the analysis and rewrite, reading screenshots as images. Default
  model: the latest Opus; configurable.
- API key from environment variable `ANTHROPIC_API_KEY`.
- Run folders under `./runs/` by default, configurable.
- Scene length cap ~10 s; frame count ~12–20.
- CLI command name `vidscript`.

## Left to the builder

- Package layout details, dependency management (uv/poetry), test approach.
- Exact frame-selection thresholds and the Whisper model size.
- Prompt wording for the analysis step, as long as output matches the schema
  and the critique rules above.
- How `rewrite` names and keeps earlier versions.
