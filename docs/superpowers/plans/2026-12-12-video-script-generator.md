# Video Script Generator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local `vidscript` CLI that turns a YouTube/Instagram/TikTok link into a transcript, key-frame screenshots, a critique, and an improved scene-by-scene script with scene-generator prompts.

**Architecture:** A `vidscript.core` package holds the pipeline steps (fetch → transcribe → frames → analyse → render), run-folder storage and Pydantic data types; it never prints and reports progress through a callback. `vidscript.cli` is a thin argparse layer over it. Each step's output is cached in the run folder, so `rewrite` re-runs only analysis and also resumes an interrupted run.

**Tech Stack:** Python ≥3.12, uv, yt-dlp (Python API), faster-whisper, ffmpeg/ffprobe (subprocess), anthropic SDK (`messages.parse` structured outputs, vision), Pydantic v2, pytest.

**Spec:** `docs/superpowers/specs/2026-12-12-video-script-generator-design.md`

## Global Constraints

- Inputs: YouTube, Instagram, TikTok URLs only; anything else is rejected before a run folder is created.
- Scenes: each scene `end_s - start_s` ≤ 10 s (validator allows ≤ 10.5 for rounding); `end_s > start_s`; scenes numbered 1..N in order.
- Frames: always one at t=0 (the hook); target 12–20 frames; evenly spaced fallback.
- Languages: `voiceover` and `on_screen_text` in the source language; `generator_prompt` and all critique text in English.
- Footage model: AI footage + separate voiceover. `generator_prompt` = one silent shot, concrete subject/action/setting/camera/lighting, duration stated, relevant style/character/setting descriptions restated in full. No spoken lines, lip-sync or audio direction.
- Critique categories, in this order: Hook · Pacing & retention · Message clarity · Visual–speech match · Other. Every point cites a timestamp, says what's weak and what the rewrite changes.
- Model: `claude-opus-5-5` default, override with env `VIDSCRIPT_MODEL`. Client is `anthropic.Anthropic()` zero-arg (picks up `ANTHROPIC_API_KEY` or `ant auth login`).
- Runs dir: `./runs` default, override with `--runs-dir` or env `VIDSCRIPT_RUNS_DIR`. Run id `YYYY-MM-DD_<slug>`.
- `core/` contains no `print`, no `argparse`, no `sys.exit`.
- Source media stays local; nothing is uploaded except frames/transcript to the Claude API.

## Review Focus

1. **Login-walled / private / removed video** (common on Instagram, TikTok) → one clear error naming the platform and suggesting `--cookies-from-browser`; no run folder left behind that looks complete. Tests: Task 3 `test_login_error_suggests_cookies`, Task 8 `test_fetch_failure_removes_run_dir`.
2. **Video with no speech** (music-only, captions absent, Whisper finds nothing) → empty transcript is valid; analysis is told there is no speech and still produces a script. Tests: Task 4 `test_whisper_no_speech_gives_empty_transcript`, Task 7 `test_prompt_states_no_speech`.
3. **Interrupted run** (Ctrl-C mid-pipeline) → no half-written JSON is mistaken for a finished step; `rewrite <run-id>` completes the missing steps. Tests: Task 2 `test_write_is_atomic`, Task 8 `test_rewrite_resumes_missing_steps`.
4. **Long source** (e.g. a 20-minute YouTube video) → frame cap of 20 still holds. Test: Task 5 `test_long_video_capped`.
5. **Model output breaking scene rules** (a 14 s scene, unordered scenes) → one retry with the errors fed back, then a clear `AnalysisError`; nothing invalid is written to `script.json`. Test: Task 7 `test_invalid_script_retried_then_fails`.

---

## File Structure

```
pyproject.toml
src/vidscript/__init__.py
src/vidscript/core/__init__.py
src/vidscript/core/models.py      # Pydantic types + validate_script
src/vidscript/core/runs.py        # Run, RunStore, atomic writes, rewrite archiving
src/vidscript/core/fetch.py       # platform detection, yt-dlp probe/download, FetchError
src/vidscript/core/transcribe.py  # VTT captions parse, faster-whisper fallback
src/vidscript/core/frames.py      # frame-time selection + ffmpeg extraction
src/vidscript/core/analyze.py     # request building, ClaudeAnalyzer, validation/retry
src/vidscript/core/prompts/improve.md
src/vidscript/core/render.py      # critique.md / script.md, format_prompt
src/vidscript/core/pipeline.py    # run_url, rewrite, step caching, Progress
src/vidscript/cli/__init__.py
src/vidscript/cli/main.py         # argparse: run / rewrite / list
tests/...                         # mirrors core/, plus tests/fixtures/
```

---

### Task 1: Project scaffold and data models

**Files:**
- Create: `pyproject.toml`, `.gitignore`, `src/vidscript/__init__.py`, `src/vidscript/core/__init__.py`, `src/vidscript/core/models.py`
- Test: `tests/core/test_models.py`

**Interfaces:**
- Produces (all `pydantic.BaseModel`):
  - `SourceInfo(url: str, platform: Literal["youtube","instagram","tiktok"], title: str, duration_s: float, fetched_at: datetime, video_path: str, caption_path: str | None, caption_lang: str | None)`
  - `TranscriptSegment(start_s: float, end_s: float, text: str)`; `Transcript(language: str | None, source: Literal["captions","whisper"], segments: list[TranscriptSegment])` with property `has_speech: bool`
  - `Frame(t_s: float, path: str)`; `FrameSet(frames: list[Frame])`
  - `CritiquePoint(category: Literal["hook","pacing","clarity","visual_speech","other"], timestamp_s: float, weakness: str, change: str)`; `Critique(verdict: str, points: list[CritiquePoint])`
  - `Character(id: str, description: str)`; `Setting(id: str, description: str)`; `Style(visual_style: str, characters: list[Character], settings: list[Setting])`
  - `Scene(n: int, start_s: float, end_s: float, purpose: str, voiceover: str, visual: str, on_screen_text: str, generator_prompt: str, changed_from_original: str)`
  - `Script(title: str, language: str, target_duration_s: float, summary: str, style: Style, scenes: list[Scene])`
  - `AnalysisResult(critique: Critique, script: Script)`
  - `AnalysisMeta(mode: str, note: str | None, model: str, created_at: datetime)`
  - `validate_script(script: Script) -> list[str]`: human-readable error strings, empty when valid.

- [ ] **Step 1: Scaffold.** `uv init --package --name vidscript` layout under `src/`; deps `anthropic`, `pydantic>=2`, `yt-dlp`, `faster-whisper`; dev dep `pytest`; `[project.scripts] vidscript = "vidscript.cli.main:main"`; pytest marker `live` (deselected by default via `addopts = "-m 'not live'"`). `.gitignore`: `runs/`, `.venv/`, `__pycache__/`.

- [ ] **Step 2: Write failing tests**

```python
def scene(n, s, e): return Scene(n=n, start_s=s, end_s=e, purpose="hook", voiceover="v",
    visual="x", on_screen_text="", generator_prompt="p, 5s", changed_from_original="")

def test_valid_script_has_no_errors():
    assert validate_script(make_script([scene(1,0,6), scene(2,6,15)])) == []

def test_scene_over_10s_rejected():
    errs = validate_script(make_script([scene(1,0,14)]))
    assert any("scene 1" in e and "10" in e for e in errs)

def test_end_before_start_rejected():
    assert validate_script(make_script([scene(1,5,5)]))

def test_scenes_must_be_numbered_in_order():
    assert validate_script(make_script([scene(2,0,5), scene(1,5,10)]))

def test_empty_generator_prompt_rejected():
    s = scene(1,0,5); s.generator_prompt = " "
    assert validate_script(make_script([s]))

def test_transcript_has_speech():
    assert not Transcript(language=None, source="whisper", segments=[]).has_speech

def test_analysis_result_json_roundtrip():
    r = AnalysisResult(critique=Critique(verdict="ok", points=[]), script=make_script([scene(1,0,5)]))
    assert AnalysisResult.model_validate_json(r.model_dump_json()) == r
```

(`make_script` is a test helper building a `Script` with a minimal `Style`.)

- [ ] **Step 3: Run** `uv run pytest tests/core/test_models.py -v` → FAIL (import error).
- [ ] **Step 4: Implement** `models.py`. Scene limit constant `MAX_SCENE_S = 10.0`, tolerance 0.5.
- [ ] **Step 5: Run** tests → PASS.
- [ ] **Step 6: Commit** `git add -- pyproject.toml uv.lock .gitignore src tests && git commit -m "Scaffold vidscript package and data models"`

---

### Task 2: Run store

**Files:**
- Create: `src/vidscript/core/runs.py`
- Test: `tests/core/test_runs.py`

**Interfaces:**
- Consumes: models from Task 1.
- Produces:
  - `slugify(title: str, max_len: int = 40) -> str` (ASCII, lowercase, hyphens; `"video"` if empty)
  - `class Run` with `id: str`, `dir: Path`, and path properties `source_json`, `video`, `transcript_json`, `frames_dir`, `frames_json`, `analysis_json`, `critique_md`, `script_md`, `script_json`, `rewrites_dir`
  - `Run.read_model(path: Path, cls: type[T]) -> T | None` (None if file missing)
  - `Run.write_model(path: Path, obj: BaseModel)` and `Run.write_text(path: Path, text: str)`: atomic (write `<name>.tmp` in same dir, then `os.replace`)
  - `Run.archive_analysis() -> Path | None`: moves existing `analysis.json`, `critique.md`, `script.md`, `script.json` into `rewrites/<NNN>/` (`001`, `002`, …); returns the folder, None if nothing to archive
  - `class RunStore(root: Path)`: `create(title: str, today: date) -> Run` (id `YYYY-MM-DD_<slug>`, suffix `-2`, `-3` on collision), `get(run_id: str) -> Run` (raises `KeyError`), `list() -> list[Run]` newest first, `remove(run: Run)`

- [ ] **Step 1: Write failing tests:** `test_slugify` (`"Hola, ¿qué tal? 🎉"` → `"hola-que-tal"`), `test_create_collision_suffix`, `test_write_is_atomic` (monkeypatch `os.replace` to raise; assert target absent and no partial file read back as valid), `test_read_missing_returns_none`, `test_archive_numbers_increment` (archive twice → `rewrites/001`, `rewrites/002`, originals gone), `test_list_newest_first`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `runs.py`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Add run folder storage".

---

### Task 3: Fetch

**Files:**
- Create: `src/vidscript/core/fetch.py`
- Test: `tests/core/test_fetch.py`

**Interfaces:**
- Produces:
  - `class FetchError(Exception)`
  - `detect_platform(url: str) -> Literal["youtube","instagram","tiktok"]`, raises `FetchError("Unsupported link …")`. Hosts: `youtube.com`, `www.`/`m.` variants, `youtu.be`, `instagram.com`, `tiktok.com`, `vm.tiktok.com`.
  - `probe(url: str, cookies_from_browser: str | None = None) -> dict` — yt-dlp `extract_info(download=False)`.
  - `download(url: str, info: dict, run: Run, cookies_from_browser: str | None = None) -> SourceInfo` — writes `video.mp4` (format `bv*[height<=1080]+ba/b`, merge to mp4) and, when available, one caption file `captions.<lang>.vtt`; writes `source.json`.
- Caption choice: prefer manual subtitles in `info["language"]`; else the single manual subtitle track if exactly one; else auto-captions in `info["language"]`; else none (Whisper later). Never pick a translated auto-caption.
- Error mapping: any yt-dlp `DownloadError` → `FetchError`. If the message mentions login, private, cookies, or rate-limit/429 → message: `"<Platform> wouldn't give us this video (it may be private or need a login). Try --cookies-from-browser firefox."`. Otherwise `"<Platform> download failed: <original>"`.

- [ ] **Step 1: Write failing tests:** `test_detect_platform` (parametrized: `https://youtu.be/abc`, `https://www.youtube.com/shorts/abc`, `https://www.instagram.com/reel/x/`, `https://vm.tiktok.com/x/` → expected), `test_unsupported_url` (`https://vimeo.com/1` raises `FetchError`), `test_login_error_suggests_cookies` (monkeypatch `yt_dlp.YoutubeDL` with a fake whose `extract_info` raises `DownloadError("login required")` → `FetchError` message contains `"--cookies-from-browser"` and `"Instagram"`), `test_caption_choice` (pure helper `choose_captions(info: dict) -> tuple[str, bool] | None` returning `(lang, is_auto)` over sample info dicts), `test_cookies_passed_to_ytdlp` (fake records opts; `cookiesfrombrowser == ("firefox",)`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `fetch.py`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Add live test** `tests/live/test_fetch_live.py::test_youtube_short` marked `@pytest.mark.live`, downloads a known public YouTube Short into `tmp_path`, asserts `video.mp4` exists and `duration_s > 0`. Run once: `uv run pytest -m live tests/live/test_fetch_live.py -v` → PASS.
- [ ] **Step 6: Commit** "Add video fetch with yt-dlp".

---

### Task 4: Transcribe

**Files:**
- Create: `src/vidscript/core/transcribe.py`, `tests/fixtures/sample.vtt`
- Test: `tests/core/test_transcribe.py`

**Interfaces:**
- Consumes: `SourceInfo`, `Transcript`, `TranscriptSegment`.
- Produces:
  - `parse_vtt(text: str) -> list[TranscriptSegment]` — drops styling tags (`<c>`, `<00:00:01.000>`), and collapses YouTube auto-caption rolling duplicates (a cue whose text is a prefix-repeat of the previous cue's text keeps only the new words; drop empty cues).
  - `transcribe(source: SourceInfo, whisper: Callable[[str], tuple[list[TranscriptSegment], str | None]] | None = None) -> Transcript` — captions if `source.caption_path`, else `whisper(video_path)`; default `whisper` is `whisper_transcribe`.
  - `whisper_transcribe(video_path: str, model_size: str = os.environ.get("VIDSCRIPT_WHISPER_MODEL", "small")) -> tuple[list[TranscriptSegment], str | None]` — faster-whisper, `device="auto"`, `compute_type="int8"`, `vad_filter=True`.

- [ ] **Step 1: Write failing tests:** `test_parse_vtt_basic` (fixture with 3 cues → 3 segments, correct start/end/text), `test_parse_vtt_strips_tags_and_rolling_dupes` (auto-caption style fixture → no repeated phrases), `test_captions_preferred_over_whisper` (whisper fake raises if called), `test_whisper_used_without_captions` (fake returns 2 segments, `"es"` → `Transcript(source="whisper", language="es")`), `test_whisper_no_speech_gives_empty_transcript` (fake returns `([], None)` → valid transcript, `has_speech is False`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `transcribe.py`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Add captions parsing and Whisper transcription".

---

### Task 5: Frames

**Files:**
- Create: `src/vidscript/core/frames.py`
- Test: `tests/core/test_frames.py`

**Interfaces:**
- Produces:
  - `select_frame_times(scene_times: list[float], duration_s: float, min_n: int = 12, max_n: int = 20, min_gap: float = 1.0) -> list[float]`
  - `detect_scene_changes(video_path: str, threshold: float = 0.3) -> list[float]` — ffmpeg `-vf "select='gt(scene,THRESH)',showinfo" -f null -`, parse `pts_time:` from stderr.
  - `extract_frames(video_path: str, times: list[float], out_dir: Path) -> FrameSet` — one ffmpeg call per time (`-ss T -i video -frames:v 1 -vf scale='min(1024,iw)':-2 -q:v 3`), filename `f"{t:07.2f}s.jpg"` (e.g. `0012.40s.jpg`).
  - `capture_frames(source: SourceInfo, run: Run) -> FrameSet` — detect → select → extract → write `frames.json` last.

`select_frame_times` algorithm (the tests pin it):
1. `cap = max(1, min(max_n, floor(duration_s / min_gap)))`; `floor_n = min(min_n, cap)`.
2. Start with `[0.0]` + scene times sorted, keeping only those `< duration_s` and ≥ `min_gap` from the last kept time.
3. If more than `cap`: keep `0.0`, then pick `cap - 1` of the rest at evenly spaced indexes.
4. If fewer than `floor_n`: add evenly spaced times `duration_s * i / floor_n` for i in 1..floor_n-1, skipping any within `min_gap` of an existing time, until `floor_n` is reached or candidates run out.
5. Return sorted.

- [ ] **Step 1: Write failing tests:** `test_always_includes_zero`, `test_dedupes_close_scene_changes` (`[0.2, 3.0, 3.4]` → no two within 1.0), `test_fills_to_min_when_few_changes` (`[]`, 60 s → 12 times), `test_caps_at_max` (100 changes, 60 s → 20), `test_long_video_capped` (scene changes every 2 s over 1200 s → exactly 20, first is 0.0), `test_very_short_video` (5 s, `[]` → ≤ 5 times, first 0.0), and an integration test `test_extract_frames_real_ffmpeg` that builds a 6 s clip with `ffmpeg -f lavfi -i testsrc=duration=6:size=640x360:rate=25` into `tmp_path` and asserts `capture`'s JPEGs exist with the expected names.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `frames.py`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Add key-frame capture".

---

### Task 6: Render

**Files:**
- Create: `src/vidscript/core/render.py`
- Test: `tests/core/test_render.py`

**Interfaces:**
- Consumes: `Critique`, `Script`, `Scene`, `Style`.
- Produces:
  - `format_prompt(scene: Scene, style: Style, dialect: str = "generic") -> str` — `"generic"` returns `scene.generator_prompt`; any other value raises `ValueError`. This is the single seam for future per-tool dialects.
  - `render_script_md(script: Script) -> str`
  - `render_critique_md(critique: Critique) -> str`
  - `fmt_ts(seconds: float) -> str` → `"0:12"`, `"1:05"`.

Script layout (exact):
```
# <title>

<summary>
Language: <language> · Target length: <fmt_ts(target)>

## Style
<visual_style>
- **<character id>**: <description>     (one per character, then one per setting)

## Scenes

### Scene 3 · 0:12–0:18 · <purpose>
Voiceover:   "<voiceover>"
On screen:   <visual>
Text:        "<on_screen_text>"     (line omitted when empty)
Tool prompt: "<format_prompt(...)>"
Changed:     <changed_from_original> (line omitted when empty)
```
Scene body lines go inside a fenced ```` ``` ```` block per scene so alignment survives Markdown rendering.

Critique layout: `# Critique`, verdict paragraph, then `## Hook`, `## Pacing & retention`, `## Message clarity`, `## Visual–speech match`, `## Other` in that order (headings with no points omitted), each point `- **<fmt_ts(timestamp)>** — <weakness> → *Rewrite:* <change>`.

- [ ] **Step 1: Write failing tests:** `test_fmt_ts`, `test_scene_block_matches_layout` (exact string for one scene), `test_empty_text_line_omitted`, `test_critique_sections_in_order` (points given out of order → headings in spec order), `test_unknown_dialect_raises`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `render.py`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Add Markdown rendering for critique and script".

---

### Task 7: Analyse (Claude)

**Files:**
- Create: `src/vidscript/core/analyze.py`, `src/vidscript/core/prompts/improve.md`
- Test: `tests/core/test_analyze.py`

**Interfaces:**
- Consumes: `SourceInfo`, `Transcript`, `FrameSet`, `AnalysisResult`, `validate_script`.
- Produces:
  - `class AnalysisError(Exception)`
  - `class Analyzer(Protocol)`: `def request(self, system: str, content: list[dict]) -> AnalysisResult`
  - `class ClaudeAnalyzer(Analyzer)`: `__init__(self, client: anthropic.Anthropic | None = None, model: str = os.environ.get("VIDSCRIPT_MODEL", "claude-opus-5-5"))`; `model` attribute.
  - `build_content(source: SourceInfo, transcript: Transcript, frames: FrameSet, note: str | None) -> list[dict]`
  - `analyze(source, transcript, frames, note: str | None, analyzer: Analyzer, mode: Literal["improve"] = "improve") -> AnalysisResult`

`build_content` order: a text block with metadata (title, platform, duration, transcript language), then the transcript as `[m:ss–m:ss] text` lines (or the literal line `NO SPEECH DETECTED — the source has no spoken words.` when `not transcript.has_speech`), then for each frame a text block `Frame at m:ss` followed by its base64 JPEG image block (`media_type: image/jpeg`), then the steering note block (`Steering note from the user: …`) only when a note is given.

`ClaudeAnalyzer.request`: `client.beta.messages.parse(model=self.model, max_tokens=32000, thinking={"type": "adaptive"}, output_config={"effort": "high"}, betas=["server-side-fallback-2026-07-01"], fallbacks="default", system=system, messages=[{"role": "user", "content": content}], output_format=AnalysisResult)`. Check `stop_reason`: `"refusal"` → `AnalysisError("Claude declined to analyse this video")`; `"max_tokens"` → `AnalysisError("analysis was cut off")`; otherwise return `parsed_output`. If the installed SDK's `parse` rejects `fallbacks`, drop the two fallback arguments and say so in the commit message.

`analyze` loads the system prompt from `prompts/<mode>.md` (via `importlib.resources`), calls `request`, runs `validate_script`; on errors, retries **once**, appending a text block `Your previous script broke these rules; fix them: <errors>`; still invalid → `AnalysisError` listing the errors.

`improve.md` must instruct (wording is the builder's): critique in English by the five categories, every point tied to a timestamp from the transcript or a frame, weakness + what the rewrite changes; same topic, improved; voiceover and on-screen text in the transcript's language; generator prompts in English; AI footage with separate voiceover, so prompts are silent single shots with subject/action/setting/camera/lighting and duration stated, restating style/character/setting descriptions in full; scenes ≤ 10 s, longer beats split; free to add, drop, merge or reorder beats; length close to the original unless the note asks otherwise; speech and visuals must correlate scene by scene; if there's no speech, write a voiceover from what the frames show.

- [ ] **Step 1: Write failing tests** (with a `FakeAnalyzer` that returns queued results and records calls): `test_content_has_frames_in_order` (image blocks follow their `Frame at` labels in time order), `test_prompt_states_no_speech`, `test_note_included_only_when_given`, `test_valid_result_returned`, `test_invalid_script_retried_then_fails` (fake returns a 14 s scene twice → `AnalysisError`, exactly 2 calls, second call's content contains `"scene 1"`), `test_retry_succeeds` (bad then good → good returned), `test_unknown_mode_raises`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `analyze.py` and `prompts/improve.md`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Add Claude analysis and rewrite step".

---

### Task 8: Pipeline

**Files:**
- Create: `src/vidscript/core/pipeline.py`
- Test: `tests/core/test_pipeline.py`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `Progress = Callable[[str, str], None]` — `(step, message)`, steps `"fetch" | "transcribe" | "frames" | "analyze" | "render"`.
  - `@dataclass Steps` holding the step callables (`probe`, `download`, `transcribe`, `capture_frames`, `analyzer: Analyzer`) with real defaults; tests pass fakes.
  - `run_url(url: str, store: RunStore, note: str | None = None, cookies_from_browser: str | None = None, progress: Progress = noop, steps: Steps | None = None, today: date | None = None) -> Run`
  - `rewrite(run_id: str, store: RunStore, note: str | None = None, progress: Progress = noop, steps: Steps | None = None) -> Run`

Behaviour:
- `run_url`: `detect_platform` → `probe` → `store.create(info["title"], today)` → `complete_run(...)`. If `download` raises `FetchError`, `store.remove(run)` and re-raise.
- `complete_run(run, note, force_analysis: bool)` (internal): skip download if `source.json` exists; skip transcribe if `transcript.json` exists; skip frames if `frames.json` exists; analysis runs if `force_analysis` or `script.json` missing. Before a forced analysis, `run.archive_analysis()`. Writes `analysis.json` (`AnalysisMeta`), `script.json`, `script.md`, `critique.md`.
- `rewrite` = `complete_run(store.get(run_id), note, force_analysis=True)`; it therefore also resumes an interrupted run.
- Each step calls `progress(step, …)` once when it starts and once when skipped (`"cached"`).

- [ ] **Step 1: Write failing tests:** `test_run_url_writes_all_outputs`, `test_fetch_failure_removes_run_dir`, `test_unsupported_url_creates_nothing`, `test_rewrite_skips_cached_steps` (download/transcribe/frames fakes raise if called), `test_rewrite_archives_previous` (`rewrites/001/script.json` exists and new `analysis.json.note` is the new note), `test_rewrite_resumes_missing_steps` (run dir with only `source.json` → transcribe, frames, analysis all run), `test_progress_reports_steps`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `pipeline.py`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Add pipeline with cached steps and rewrite".

---

### Task 9: CLI

**Files:**
- Create: `src/vidscript/cli/__init__.py`, `src/vidscript/cli/main.py`
- Test: `tests/cli/test_main.py`

**Interfaces:**
- Consumes: `run_url`, `rewrite`, `RunStore`, `FetchError`, `AnalysisError`.
- Produces: `main(argv: list[str] | None = None) -> int`.

Commands:
```
vidscript run <url> [--note TEXT] [--cookies-from-browser BROWSER] [--runs-dir DIR]
vidscript rewrite <run-id> [--note TEXT] [--runs-dir DIR]
vidscript list [--runs-dir DIR]
```
- Progress printed to stderr as `[fetch] …`. On success print the run folder and the paths of `script.md` and `critique.md` to stdout.
- `FetchError`, `AnalysisError`, `KeyError` (unknown run id: `No run named <id>. Try: vidscript list`) → message to stderr, exit 1. Before `run`, check `shutil.which("ffmpeg")` and `ffprobe`; missing → `ffmpeg is required (sudo pacman -S ffmpeg)`, exit 1.
- `list` columns: run id, platform, title (truncated to 50), `done` if `script.json` exists else `incomplete`.

- [ ] **Step 1: Write failing tests** (monkeypatch `run_url`/`rewrite` in the module): `test_run_prints_paths`, `test_fetch_error_exit_1`, `test_unknown_run_id_message`, `test_list_marks_incomplete`, `test_runs_dir_env_var` (`VIDSCRIPT_RUNS_DIR` used when flag absent), `test_missing_ffmpeg`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `main.py`.
- [ ] **Step 4: Run** `uv run pytest -v` (whole suite) → PASS.
- [ ] **Step 5: Commit** "Add vidscript CLI".

---

### Task 10: End-to-end live check

**Files:**
- Create: `tests/live/test_end_to_end.py`, `README.md`

- [ ] **Step 1: Write** `test_end_to_end` (`@pytest.mark.live`): `main(["run", <public YouTube Short URL>, "--runs-dir", tmp_path])` returns 0; `script.json` validates, `validate_script` is empty, `frames/` has ≥ 1 JPEG, `critique.md` has a `## Hook` heading.
- [ ] **Step 2: Run** `uv run pytest -m live tests/live/test_end_to_end.py -v` (needs network and Claude credentials) → PASS. Read the produced `script.md` and `critique.md` and confirm by eye: prompts are English and silent, voiceover matches source language, critique points cite timestamps.
- [ ] **Step 3: Write** `README.md`: install (`uv sync`, ffmpeg), credentials (`ant auth login`, or `ANTHROPIC_API_KEY`), the three commands, env vars (`VIDSCRIPT_MODEL`, `VIDSCRIPT_RUNS_DIR`, `VIDSCRIPT_WHISPER_MODEL`), the Instagram/TikTok cookies tip.
- [ ] **Step 4: Commit** "Add end-to-end live test and README".
