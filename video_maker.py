"""
video_maker.py
Generates an Australian English voiceover + word-level timestamps with edge-tts,
synthesizes subtle broadcast whoosh/pop sound effects, and renders a 1080x1920
(9:16 vertical, 30fps) motion-graphics infographic video using Remotion.
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import math
import os
import random
import shutil
import struct
import subprocess
import wave
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import edge_tts
import requests
from PIL import Image

from broll_fetcher import (
    DEFAULT_ROTATION_STATE_FILE,
    DEFAULT_USED_BROLL_FILE,
    fetch_broll_clip,
    select_reel_template_and_motion,
)
from media_fallback import (
    VISUAL_MODE_EDITORIAL,
    VISUAL_MODE_REFERENCE,
    VISUAL_MODE_STOCK,
    resolve_reel_visuals,
)
from news_fetcher import BROWSER_HEADERS

MAX_VOICEOVER_SECONDS = 55.5  # Guarantees total Reel <= 58s including 2s CTA outro

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent
REMOTION_DIR = BASE_DIR / "remotion_studio"

DEFAULT_TTS_VOICE = "en-AU-WilliamNeural"
FALLBACK_TTS_VOICE = "en-AU-NatashaNeural"
DEFAULT_TTS_RATE = "+2%"


def _find_binary(name: str) -> str:
    """Locate a CLI binary on PATH, with Windows fallbacks for WinGet / Node."""
    found = shutil.which(name)
    if found:
        return found
    if os.name == "nt":
        local_app_data = os.getenv("LOCALAPPDATA")
        if local_app_data:
            if name in {"ffmpeg", "ffprobe"}:
                winget_links = (
                    Path(local_app_data) / "Microsoft" / "WinGet" / "Links" / f"{name}.exe"
                )
                if winget_links.is_file():
                    return str(winget_links)
                packages_dir = Path(local_app_data) / "Microsoft" / "WinGet" / "Packages"
                if packages_dir.is_dir():
                    for candidate in packages_dir.glob(f"Gyan.FFmpeg*/**/bin/{name}.exe"):
                        if candidate.is_file():
                            return str(candidate)
            if name in {"node", "npm", "npx"}:
                ext = ".exe" if name == "node" else ".cmd"
                for base in (
                    Path(local_app_data) / "nodejs",
                    Path(r"C:\Program Files\nodejs"),
                ):
                    cand = base / f"{name}{ext}"
                    if cand.is_file():
                        return str(cand)
    return name


def _build_subprocess_env() -> Dict[str, str]:
    """Ensure Node.js and FFmpeg bin directories are present on PATH for Remotion."""
    env = os.environ.copy()
    extra_dirs: List[str] = []
    for tool in ("node", "ffmpeg"):
        resolved = _find_binary(tool)
        if os.path.isabs(resolved):
            parent = str(Path(resolved).parent)
            if parent not in extra_dirs:
                extra_dirs.append(parent)
    if extra_dirs:
        env["PATH"] = os.pathsep.join(extra_dirs + [env.get("PATH", "")])
    return env


async def _synthesize_edge_tts_with_timings(
    text: str,
    voice: str,
    output_mp3: Path,
) -> List[Dict[str, Any]]:
    """Stream edge-tts audio to MP3 while capturing exact word-level timestamps."""
    tts_rate = os.getenv("TTS_RATE", DEFAULT_TTS_RATE).strip() or DEFAULT_TTS_RATE
    communicate = edge_tts.Communicate(
        text=text,
        voice=voice,
        rate=tts_rate,
        boundary="WordBoundary",
    )
    word_timings: List[Dict[str, Any]] = []

    with output_mp3.open("wb") as audio_fh:
        async for chunk in communicate.stream():
            chunk_type = chunk.get("type")
            if chunk_type == "audio":
                audio_fh.write(chunk["data"])
            elif chunk_type == "WordBoundary":
                word_text = str(chunk.get("text", "")).strip()
                if not word_text:
                    continue
                offset_sec = float(chunk.get("offset", 0)) / 10_000_000.0
                dur_sec = float(chunk.get("duration", 0)) / 10_000_000.0
                word_timings.append(
                    {
                        "text": word_text,
                        "start": round(offset_sec, 3),
                        "end": round(offset_sec + max(dur_sec, 0.08), 3),
                    }
                )

    return word_timings


def generate_voiceover(
    script_text: str,
    output_mp3: str = "voiceover.mp3",
    voice: Optional[str] = None,
    word_timings_path: Optional[str] = "word_timings.json",
) -> Tuple[Path, float, List[Dict[str, Any]]]:
    """
    Generate Australian English voiceover.mp3 and word timings using edge-tts,
    saving exact WordBoundary timestamps to word_timings.json.
    Falls back to en-AU-NatashaNeural if the primary voice fails.
    """
    chosen_voice = (
        voice or os.getenv("TTS_VOICE", DEFAULT_TTS_VOICE).strip() or DEFAULT_TTS_VOICE
    )
    out_path = Path(output_mp3)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        logger.info("Generating voiceover with edge-tts voice '%s'...", chosen_voice)
        word_timings = asyncio.run(
            _synthesize_edge_tts_with_timings(script_text, chosen_voice, out_path)
        )
    except Exception as exc:
        if chosen_voice == FALLBACK_TTS_VOICE:
            raise
        logger.warning(
            "Primary voice '%s' failed (%s). Retrying with '%s'...",
            chosen_voice,
            exc,
            FALLBACK_TTS_VOICE,
        )
        word_timings = asyncio.run(
            _synthesize_edge_tts_with_timings(script_text, FALLBACK_TTS_VOICE, out_path)
        )

    if not out_path.exists() or out_path.stat().st_size == 0:
        raise RuntimeError(f"edge-tts failed to create a valid audio file at {out_path}")

    duration = get_audio_duration(out_path)

    # Hard cap guard: keep spoken voiceover <= 55.5s so total Reel never exceeds 58s
    if duration > MAX_VOICEOVER_SECONDS:
        speed_factor = min(1.18, duration / MAX_VOICEOVER_SECONDS)
        tmp_fast = out_path.with_suffix(".fast.mp3")
        cmd = [
            _find_binary("ffmpeg"),
            "-y",
            "-i",
            str(out_path),
            "-filter:a",
            f"atempo={speed_factor:.4f}",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            str(tmp_fast),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode == 0 and tmp_fast.is_file() and tmp_fast.stat().st_size > 0:
            tmp_fast.replace(out_path)
            duration = get_audio_duration(out_path)
            for wt in word_timings:
                wt["start"] = round(float(wt["start"]) / speed_factor, 3)
                wt["end"] = round(float(wt["end"]) / speed_factor, 3)
            logger.info(
                "Applied %.2fx tempo cap to keep voiceover under %.1fs (new duration: %.2fs).",
                speed_factor,
                MAX_VOICEOVER_SECONDS,
                duration,
            )
        elif tmp_fast.exists():
            tmp_fast.unlink(missing_ok=True)

    if word_timings_path:
        wt_path = Path(word_timings_path)
        wt_path.parent.mkdir(parents=True, exist_ok=True)
        wt_path.write_text(
            json.dumps(
                {
                    "voice": chosen_voice,
                    "audio_duration": round(duration, 3),
                    "words": word_timings,
                },
                indent=2,
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        logger.info("Saved %d word timings to %s.", len(word_timings), wt_path)

    logger.info(
        "Voiceover saved to %s (%d bytes, %.2fs, %d word timings).",
        out_path,
        out_path.stat().st_size,
        duration,
        len(word_timings),
    )
    return out_path, duration, word_timings


def get_audio_duration(audio_path: Path) -> float:
    """Probe the exact duration of an audio file in seconds using ffprobe."""
    cmd = [
        _find_binary("ffprobe"),
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(audio_path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=True)
    return float(result.stdout.strip())


def _write_mono_wav(path: Path, samples: List[float], sample_rate: int = 44100) -> None:
    """Write normalized [-1, 1] float samples to a 16-bit PCM WAV file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    clamped = [max(-1.0, min(1.0, s)) for s in samples]
    pcm = struct.pack(f"<{len(clamped)}h", *(int(s * 32767) for s in clamped))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)


def ensure_sfx_files(sfx_dir: Path) -> Tuple[Path, Path]:
    """
    Synthesize all 5 subtle, clean royalty-free broadcast SFX WAVs (`whoosh`, `pop`,
    `chime`, `stamp`, `ding`) using pure Python math (deterministic, tiny, works
    identically on Windows & Linux). Returns `(whoosh_path, pop_path)` for legacy callers.
    """
    sample_rate = 44100
    whoosh_path = sfx_dir / "whoosh.wav"
    pop_path = sfx_dir / "pop.wav"
    chime_path = sfx_dir / "chime.wav"
    stamp_path = sfx_dir / "stamp.wav"
    ding_path = sfx_dir / "ding.wav"

    if not whoosh_path.exists():
        dur = 0.42
        n_samples = int(sample_rate * dur)
        rng = random.Random(42)
        samples: List[float] = []
        lp = 0.0
        lp2 = 0.0
        for i in range(n_samples):
            t = i / sample_rate
            u = i / max(1, n_samples - 1)
            env = math.sin(math.pi * u) ** 1.7
            alpha = 0.03 + 0.16 * math.sin(math.pi * u)
            white = rng.uniform(-1.0, 1.0)
            lp = lp + alpha * (white - lp)
            lp2 = lp2 + alpha * (lp - lp2)
            freq = 150.0 + 220.0 * math.sin(math.pi * u)
            tone = 0.18 * math.sin(2.0 * math.pi * freq * t)
            samples.append((lp2 * 1.65 + tone) * env * 0.72)
        _write_mono_wav(whoosh_path, samples, sample_rate)

    if not pop_path.exists():
        dur = 0.12
        n_samples = int(sample_rate * dur)
        samples = []
        phase = 0.0
        for i in range(n_samples):
            u = i / max(1, n_samples - 1)
            freq = 460.0 + 520.0 * (u**0.65)
            phase += 2.0 * math.pi * freq / sample_rate
            env = math.sin(min(1.0, u * 10.0) * math.pi * 0.5) * math.exp(-u * 6.5)
            samples.append(math.sin(phase) * env * 0.65)
        _write_mono_wav(pop_path, samples, sample_rate)

    if not chime_path.exists():
        dur = 0.48
        n_samples = int(sample_rate * dur)
        samples = []
        for i in range(n_samples):
            t = i / sample_rate
            u = i / max(1, n_samples - 1)
            # Warm broadcast two-note chime (E5 -> B5)
            n1 = math.sin(2.0 * math.pi * 659.25 * t) * math.exp(-t * 8.5)
            t2 = max(0.0, t - 0.09)
            n2 = (math.sin(2.0 * math.pi * 987.77 * t2) * math.exp(-t2 * 7.5)) if t >= 0.09 else 0.0
            atk = min(1.0, t / 0.012)
            samples.append((0.42 * n1 + 0.45 * n2) * atk * (1.0 - 0.15 * u))
        _write_mono_wav(chime_path, samples, sample_rate)

    if not stamp_path.exists():
        dur = 0.24
        n_samples = int(sample_rate * dur)
        rng = random.Random(99)
        samples = []
        phase = 0.0
        for i in range(n_samples):
            t = i / sample_rate
            u = i / max(1, n_samples - 1)
            # Punchy editorial ink stamp thump (pitch-dropping low sub + brief paper slap)
            freq = 145.0 * math.exp(-u * 5.2) + 46.0
            phase += 2.0 * math.pi * freq / sample_rate
            thump = math.sin(phase) * math.exp(-u * 9.0)
            slap = rng.uniform(-1.0, 1.0) * math.exp(-u * 38.0) * 0.35
            samples.append((thump * 0.78 + slap) * min(1.0, t / 0.004))
        _write_mono_wav(stamp_path, samples, sample_rate)

    if not ding_path.exists():
        dur = 0.38
        n_samples = int(sample_rate * dur)
        samples = []
        for i in range(n_samples):
            t = i / sample_rate
            # Crisp bright bell highlight (A5 + soft harmonic)
            fund = math.sin(2.0 * math.pi * 880.0 * t) * math.exp(-t * 9.5)
            over = 0.28 * math.sin(2.0 * math.pi * 1760.0 * t) * math.exp(-t * 14.0)
            samples.append((fund + over) * min(1.0, t / 0.006) * 0.62)
        _write_mono_wav(ding_path, samples, sample_rate)

    return whoosh_path, pop_path


def build_speech_ducking_segments(
    word_timings: List[Dict[str, Any]],
    merge_gap_sec: float = 0.45,
) -> List[Tuple[float, float]]:
    """
    Merge adjacent word timestamps separated by less than `merge_gap_sec` into smooth
    continuous speech intervals so background music ducks smoothly without pumping.
    """
    segments: List[Tuple[float, float]] = []
    for item in sorted(word_timings or [], key=lambda w: float(w.get("start", 0.0))):
        start = max(0.0, float(item.get("start", 0.0)))
        end = max(start + 0.08, float(item.get("end", start + 0.12)))
        if segments and start - segments[-1][1] <= merge_gap_sec:
            segments[-1] = (segments[-1][0], max(segments[-1][1], end))
        else:
            segments.append((start, end))
    return segments


def compute_ducked_bgm_volume(
    t_sec: float,
    speech_segments: List[Tuple[float, float]],
    duck_volume: float = 0.042,
    idle_volume: float = 0.125,
    attack_sec: float = 0.18,
    release_sec: float = 0.38,
) -> float:
    """
    Compute smooth voice-reactive BGM gain at time `t_sec`:
    ducks smoothly down to `duck_volume` during active narration and swells back to
    `idle_volume` during pauses, intro, and outro.
    """
    if not speech_segments:
        return duck_volume

    duck_depth = 0.0
    for start, end in speech_segments:
        if start <= t_sec <= end:
            duck_depth = 1.0
            break
        if start - attack_sec <= t_sec < start:
            u = (t_sec - (start - attack_sec)) / max(1e-6, attack_sec)
            duck_depth = max(duck_depth, u * u * (3.0 - 2.0 * u))
        elif end < t_sec <= end + release_sec:
            u = 1.0 - ((t_sec - end) / max(1e-6, release_sec))
            duck_depth = max(duck_depth, u * u * (3.0 - 2.0 * u))

    return idle_volume - (idle_volume - duck_volume) * duck_depth


def synthesize_ambient_bgm(bgm_path: Path, duration_sec: float) -> Path:
    """
    Synthesize a clean, subtle, royalty-free ambient news/tech broadcast pulse bed
    via FFmpeg lavfi (112 BPM deep warm chord pulse + soft atmospheric echo).
    Mixed at low volume (~8% / -24dB) under voiceover in Remotion.
    """
    bgm_path.parent.mkdir(parents=True, exist_ok=True)
    dur = max(10.0, min(duration_sec + 2.5, 58.0))
    fade_out_start = max(0.5, dur - 0.8)

    # 112 BPM = 1.8667 beats/sec; alternates warm D-minor / C-major newsroom pad every 4s
    expr = (
        "0.28*sin(2*PI*if(lt(mod(t,8),4),73.42,65.41)*t)*(0.55+0.45*pow(abs(sin(PI*1.8667*t)),3))"
        "+0.16*sin(2*PI*if(lt(mod(t,8),4),146.83,130.81)*t)*(0.6+0.4*sin(2*PI*0.25*t))"
        "+0.12*sin(2*PI*if(lt(mod(t,8),4),220.00,196.00)*t)*(0.5+0.5*pow(abs(sin(PI*3.7333*t)),6))"
        "+0.08*sin(2*PI*if(lt(mod(t,8),4),293.66,261.63)*t)*pow(abs(sin(PI*1.8667*t+0.8)),8)"
    )

    af_chain = (
        f"lowpass=f=950,highpass=f=45,"
        f"aecho=0.8:0.75:220:0.25,"
        f"afade=t=in:st=0:d=0.6,"
        f"afade=t=out:st={fade_out_start:.2f}:d=0.8,"
        f"volume=0.85"
    )

    cmd = [
        _find_binary("ffmpeg"),
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"aevalsrc='{expr}':s=44100:d={dur:.2f}",
        "-af",
        af_chain,
        "-ac",
        "2",
        str(bgm_path),
    ]

    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        logger.warning("FFmpeg BGM synthesis failed (%s); falling back to Python pad.", proc.stderr[-400:])
        # Lightweight Python fallback if lavfi fails on any exotic FFmpeg build
        sr = 22050
        n = int(sr * dur)
        samples = []
        for i in range(n):
            t = i / sr
            bar = 0 if (t % 8.0) < 4.0 else 1
            f0 = 73.42 if bar == 0 else 65.41
            f1 = 146.83 if bar == 0 else 130.81
            pulse = 0.55 + 0.45 * (abs(math.sin(math.pi * 1.8667 * t)) ** 3)
            env = min(1.0, t / 0.6) * min(1.0, max(0.0, (dur - t) / 0.8))
            val = (0.35 * math.sin(2 * math.pi * f0 * t) + 0.2 * math.sin(2 * math.pi * f1 * t)) * pulse * env
            samples.append(val * 0.7)
        _write_mono_wav(bgm_path, samples, sr)

    logger.info("Synthesized ambient news BGM bed at %s (%.1fs).", bgm_path, dur)
    return bgm_path


def _resolve_remotion_cmd(remotion_dir: Path) -> List[str]:
    """Return the command prefix to execute the local Remotion CLI."""
    bin_name = "remotion.cmd" if os.name == "nt" else "remotion"
    local_bin = remotion_dir / "node_modules" / ".bin" / bin_name
    if local_bin.is_file():
        return [str(local_bin)]
    npx_bin = _find_binary("npx")
    return [npx_bin, "--no-install", "remotion"]


def stage_news_photo(image_url: str, dest_path: Path, timeout: int = 10) -> str:
    """
    Download the article's editorial photo and save it as a clean JPEG at
    remotion_studio/public/news_photo.jpg for Ken Burns hero rendering.
    Returns 'news_photo.jpg' on success, or '' if unavailable.
    """
    if dest_path.exists():
        try:
            dest_path.unlink()
        except OSError:
            pass

    clean_url = (image_url or "").strip()
    if not clean_url:
        return ""

    try:
        logger.info("Downloading article photo for Remotion hero stage: %s", clean_url)
        resp = requests.get(clean_url, headers=BROWSER_HEADERS, timeout=timeout)
        resp.raise_for_status()
        img = Image.open(io.BytesIO(resp.content))
        img.load()
        w, h = img.size
        if w < 300 or h < 200:
            logger.warning("Skipping low-res photo (%dx%d) for Remotion hero.", w, h)
            return ""
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        img.convert("RGB").save(dest_path, format="JPEG", quality=92, optimize=True)
        logger.info("Staged Remotion news photo at %s (%dx%d).", dest_path, w, h)
        return dest_path.name
    except Exception as exc:
        logger.warning("Could not download Remotion news photo (%s): %s", clean_url, exc)
        return ""


def render_still_remotion(
    props_file: Path,
    frame: int,
    output_png: Path,
    remotion_dir: Path = REMOTION_DIR,
) -> Path:
    """Render a single 1080x1920 preview PNG frame of OzUnpackedReel at `frame`."""
    output_resolved = output_png.resolve()
    output_resolved.parent.mkdir(parents=True, exist_ok=True)
    cmd = _resolve_remotion_cmd(remotion_dir) + [
        "still",
        "src/index.ts",
        "OzUnpackedReel",
        str(output_resolved),
        f"--frame={max(0, int(frame))}",
        f"--props={props_file.resolve()}",
        "--overwrite",
    ]
    proc = subprocess.run(
        cmd,
        cwd=str(remotion_dir),
        env=_build_subprocess_env(),
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        logger.error("Remotion still stdout:\n%s", proc.stdout[-2000:] if proc.stdout else "")
        logger.error("Remotion still stderr:\n%s", proc.stderr[-2000:] if proc.stderr else "")
        raise RuntimeError(f"Remotion still failed (exit {proc.returncode})")
    return output_resolved


STORYBOARD_FPS = 30
STORYBOARD_TRANSITION_FRAMES = 8
MAX_STORYBOARD_TOTAL_SEC = 57.2  # Hard cap <= 58.0s


def _speed_up_mp3_in_place(mp3_path: Path, speed_factor: float) -> float:
    tmp_fast = mp3_path.with_suffix(".fast.mp3")
    cmd = [
        _find_binary("ffmpeg"),
        "-y",
        "-i",
        str(mp3_path),
        "-filter:a",
        f"atempo={speed_factor:.4f}",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "192k",
        str(tmp_fast),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode == 0 and tmp_fast.is_file() and tmp_fast.stat().st_size > 0:
        tmp_fast.replace(mp3_path)
    elif tmp_fast.exists():
        tmp_fast.unlink(missing_ok=True)
    return get_audio_duration(mp3_path)


def synthesize_storyboard_audio(
    scenes: List[Dict[str, Any]],
    stage_dir: Path,
    word_timings_path: Optional[str] = "word_timings.json",
) -> Tuple[List[Dict[str, Any]], float, List[Dict[str, Any]]]:
    """
    Synthesize per-scene Australian English voiceovers + exact WordBoundary timings for
    each storyboard scene so every visual scene transition, SFX hit, and subtitle stays
    100% frame-synced while strictly respecting the <58s hard duration cap.
    """
    stage_dir.mkdir(parents=True, exist_ok=True)
    built_scenes: List[Dict[str, Any]] = []

    for idx, scene in enumerate(scenes):
        mp3_name = f"sb_scene_{idx}.mp3"
        mp3_path = stage_dir / mp3_name
        vo_text = str(scene.get("voiceover_text") or "").strip()
        if not vo_text:
            vo_text = str((scene.get("on_screen_data") or {}).get("headline") or "Australia update.")

        _, dur_sec, wt = generate_voiceover(
            script_text=vo_text,
            output_mp3=str(mp3_path),
            word_timings_path=None,
        )
        is_outro = str(scene.get("visual_module") or "") == "StampOutro" or idx == len(scenes) - 1
        tail_pad = 0.85 if is_outro else 0.30
        built_scenes.append(
            {
                **scene,
                "audioFile": f"media/{mp3_name}",
                "_local_mp3": str(mp3_path),
                "durationSec": round(dur_sec, 3),
                "_tail_pad": tail_pad,
                "wordTimings": wt,
            }
        )

    overlap_total = max(0, len(built_scenes) - 1) * (STORYBOARD_TRANSITION_FRAMES / STORYBOARD_FPS)
    raw_total = sum(s["durationSec"] + s["_tail_pad"] for s in built_scenes) - overlap_total

    # Hard cap guard: keep complete storyboard Reel strictly <= 58s
    if raw_total > MAX_STORYBOARD_TOTAL_SEC:
        factor = min(1.22, raw_total / MAX_STORYBOARD_TOTAL_SEC)
        logger.info(
            "Storyboard duration %.2fs exceeds %.1fs cap; applying %.2fx tempo polish.",
            raw_total,
            MAX_STORYBOARD_TOTAL_SEC,
            factor,
        )
        for s in built_scenes:
            new_dur = _speed_up_mp3_in_place(Path(s["_local_mp3"]), factor)
            s["durationSec"] = round(new_dur, 3)
            for w in s["wordTimings"]:
                w["start"] = round(float(w["start"]) / factor, 3)
                w["end"] = round(float(w["end"]) / factor, 3)

    final_scenes: List[Dict[str, Any]] = []
    all_word_timings: List[Dict[str, Any]] = []
    running_offset_sec = 0.0

    for idx, s in enumerate(built_scenes):
        scene_total_sec = round(s["durationSec"] + s["_tail_pad"], 3)
        dur_frames = max(75, math.ceil(scene_total_sec * STORYBOARD_FPS))
        for w in s["wordTimings"]:
            all_word_timings.append(
                {
                    "text": w["text"],
                    "start": round(running_offset_sec + float(w["start"]), 3),
                    "end": round(running_offset_sec + float(w["end"]), 3),
                }
            )

        clean_scene = {k: v for k, v in s.items() if not k.startswith("_")}
        clean_scene["durationInFrames"] = dur_frames
        clean_scene["duration_sec"] = round(dur_frames / STORYBOARD_FPS, 2)
        final_scenes.append(clean_scene)

        overlap_sec = STORYBOARD_TRANSITION_FRAMES / STORYBOARD_FPS if idx < len(built_scenes) - 1 else 0.0
        running_offset_sec += max(0.0, (dur_frames / STORYBOARD_FPS) - overlap_sec)

    total_sec = round(running_offset_sec, 3)
    if word_timings_path:
        wt_path = Path(word_timings_path)
        wt_path.parent.mkdir(parents=True, exist_ok=True)
        wt_path.write_text(
            json.dumps(
                {
                    "audio_duration": total_sec,
                    "scene_count": len(final_scenes),
                    "words": all_word_timings,
                },
                indent=2,
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
    logger.info(
        "Synthesized %d storyboard scenes totaling %.2fs (%d word timings).",
        len(final_scenes),
        total_sec,
        len(all_word_timings),
    )
    return final_scenes, total_sec, all_word_timings


def render_video_remotion(
    article: Dict[str, Any],
    script_payload: Dict[str, Any],
    audio_path: Optional[Path],
    audio_duration: float,
    word_timings: List[Dict[str, Any]],
    output_mp4: Path,
    remotion_dir: Path = REMOTION_DIR,
    *,
    template_id: str = "breaking_desk",
    camera_motion: str = "zoom-in",
    broll_file: str = "",
    broll_tier: int = 3,
    news_photo_local_path: Optional[Path] = None,
    storyboard_scenes: Optional[List[Dict[str, Any]]] = None,
    visual_mode: Optional[str] = None,
    pre_staged_photo_file: Optional[str] = None,
) -> Tuple[Path, Path]:
    """
    Stage voiceover/scene audio, news_photo.jpg, optional broll.mp4, synthesized BGM/5 SFX,
    and props JSON into remotion_studio/public/ and render the animated 1080x1920 H.264 MP4.
    Returns `(output_mp4_path, props_file_path)`.
    """
    if not (remotion_dir / "package.json").is_file():
        raise FileNotFoundError(
            f"Remotion project not found at {remotion_dir}. Run npm install in remotion_studio/."
        )

    public_dir = remotion_dir / "public"
    media_dir = public_dir / "media"
    sfx_dir = public_dir / "sfx"
    media_dir.mkdir(parents=True, exist_ok=True)
    sfx_dir.mkdir(parents=True, exist_ok=True)

    staged_audio_rel = ""
    if audio_path and Path(audio_path).is_file():
        staged_audio = media_dir / "voiceover.mp3"
        shutil.copy2(audio_path, staged_audio)
        staged_audio_rel = "media/voiceover.mp3"

    # Stage real article / stock photo inside remotion_studio/public/news_photo.jpg
    dest_photo = public_dir / "news_photo.jpg"
    if pre_staged_photo_file is not None:
        news_photo_file = pre_staged_photo_file
    elif news_photo_local_path and Path(news_photo_local_path).is_file():
        shutil.copy2(news_photo_local_path, dest_photo)
        news_photo_file = dest_photo.name
    else:
        news_photo_file = stage_news_photo(
            image_url=str(article.get("image_url") or ""),
            dest_path=dest_photo,
        )

    if visual_mode:
        resolved_visual_mode = visual_mode
    elif news_photo_file:
        resolved_visual_mode = VISUAL_MODE_REFERENCE
    elif broll_file:
        resolved_visual_mode = VISUAL_MODE_STOCK
    else:
        resolved_visual_mode = VISUAL_MODE_EDITORIAL

    # Ensure all 5 SFX WAVs (whoosh, pop, chime, stamp, ding) + ambient BGM bed exist
    ensure_sfx_files(sfx_dir)
    synthesize_ambient_bgm(sfx_dir / "bgm.wav", duration_sec=min(audio_duration + 2.5, 58.0))

    category = str(script_payload.get("category") or "AUSTRALIA").upper()
    props = {
        "article": {
            "title": article.get("title", ""),
            "summary": article.get("summary", ""),
            "link": "",
            "published": article.get("published", ""),
            "source": "",
            "image_url": article.get("image_url", ""),
        },
        "generated": script_payload,
        "storyboardScenes": storyboard_scenes or [],
        "audioDuration": round(min(audio_duration, 58.0), 3),
        "audioFile": staged_audio_rel,
        "newsPhotoFile": news_photo_file,
        "brollFile": broll_file,
        "brollTier": broll_tier,
        "visualMode": resolved_visual_mode,
        "templateId": template_id,
        "cameraMotion": camera_motion,
        "category": category,
        "wordTimings": word_timings,
        "bgmFile": "sfx/bgm.wav",
        "whooshFile": "sfx/whoosh.wav",
        "popFile": "sfx/pop.wav",
        "sfxFiles": {
            "whoosh": "sfx/whoosh.wav",
            "pop": "sfx/pop.wav",
            "chime": "sfx/chime.wav",
            "stamp": "sfx/stamp.wav",
            "ding": "sfx/ding.wav",
        },
        "dateLabel": article.get("date_str") or datetime.now(timezone.utc).strftime("%d %b %Y").upper(),
    }

    props_file = media_dir / "props.json"
    props_file.write_text(
        json.dumps(props, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    output_resolved = output_mp4.resolve()
    output_resolved.parent.mkdir(parents=True, exist_ok=True)

    cmd = _resolve_remotion_cmd(remotion_dir) + [
        "render",
        "src/index.ts",
        "OzUnpackedReel",
        str(output_resolved),
        f"--props={props_file.resolve()}",
        "--codec=h264",
        "--pixel-format=yuv420p",
        "--crf=20",
        "--audio-codec=aac",
        "--audio-bitrate=192k",
        "--overwrite",
    ]

    logger.info(
        "Rendering 9:16 storyboard Reel %s (%.2fs, scenes=%d, motion=%s, broll_tier=%d)...",
        output_resolved,
        audio_duration,
        len(storyboard_scenes or []),
        camera_motion,
        broll_tier,
    )

    proc = subprocess.run(
        cmd,
        cwd=str(remotion_dir),
        env=_build_subprocess_env(),
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        logger.error("Remotion stdout:\n%s", proc.stdout[-3000:] if proc.stdout else "")
        logger.error("Remotion stderr:\n%s", proc.stderr[-3000:] if proc.stderr else "")
        raise RuntimeError(f"Remotion render failed with exit code {proc.returncode}")

    if not output_resolved.exists() or output_resolved.stat().st_size == 0:
        raise RuntimeError(f"Remotion exited 0 but {output_resolved} was not produced.")

    logger.info(
        "Storyboard Reel rendered to %s (%.2f MB).",
        output_resolved,
        output_resolved.stat().st_size / (1024 * 1024),
    )
    return output_resolved, props_file


def create_infographic_video(
    script_payload: Dict[str, Any],
    source_name: str,
    voiceover_path: str = "voiceover.mp3",
    output_video_path: str = "output.mp4",
    skip_tts: bool = False,
    article: Optional[Dict[str, Any]] = None,
    word_timings_path: Optional[str] = "word_timings.json",
    *,
    persist_state: bool = True,
    template_override: Optional[str] = None,
    motion_override: Optional[str] = None,
    rotation_state_path: Path = DEFAULT_ROTATION_STATE_FILE,
    used_broll_path: Path = DEFAULT_USED_BROLL_FILE,
    skip_broll: bool = False,
    news_photo_local_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """
    Full Dynamic Scene-by-Scene Storyboard Reel pipeline:
    1. Synthesize per-scene Australian English voiceovers + word timings (<58s cap).
    2. Select non-repeating camera motion (`reel_rotation_state.json`).
    3. Run strict 3-tier B-roll fetcher (`broll_fetcher.py` + `used_broll_ids.json`).
    4. Render 1080x1920 30fps MP4 with Remotion Storyboard Engine.
    """
    media_dir = REMOTION_DIR / "public" / "media"
    media_dir.mkdir(parents=True, exist_ok=True)

    raw_storyboard = script_payload.get("storyboard_scenes") or script_payload.get("scenes") or []
    rendered_storyboard_scenes: List[Dict[str, Any]] = []
    audio_file: Optional[Path] = Path(voiceover_path)
    word_timings: List[Dict[str, Any]] = []

    if raw_storyboard and not skip_tts:
        rendered_storyboard_scenes, audio_duration, word_timings = synthesize_storyboard_audio(
            scenes=raw_storyboard,
            stage_dir=media_dir,
            word_timings_path=word_timings_path,
        )
        audio_file = None  # Per-scene audio files play inside each TransitionSeries sequence
    elif not skip_tts:
        audio_file, audio_duration, word_timings = generate_voiceover(
            script_payload["voiceover_script"],
            output_mp3=voiceover_path,
            word_timings_path=word_timings_path,
        )
    else:
        if not audio_file.exists():
            raise FileNotFoundError(f"skip_tts=True but {audio_file} does not exist.")
        audio_duration = get_audio_duration(audio_file)
        if word_timings_path and Path(word_timings_path).is_file():
            loaded = json.loads(Path(word_timings_path).read_text(encoding="utf-8"))
            word_timings = loaded.get("words", []) if isinstance(loaded, dict) else loaded

    article_payload = article or {
        "title": script_payload.get("hook", ""),
        "summary": "",
        "link": "",
        "published": "",
        "source": source_name,
    }

    category = str(script_payload.get("category") or "AUSTRALIA").upper()
    style_choice = select_reel_template_and_motion(
        category=category,
        state_path=rotation_state_path,
        persist=persist_state,
        template_override=template_override,
        motion_override=motion_override,
    )

    # Rotate transitions, camera moves, and opening bg_theme across consecutive Reels
    if rendered_storyboard_scenes:
        cam_cycle = ["zoom_into_data", "map_flyin", "pan_across", "pull_back_reveal", "orbit_focus"]
        trans_cycle = ["diagonal_slash", "circular_iris", "whip_pan", "morph_wipe", "zoom_through"]
        motion_seed = ["zoom-in", "zoom-out", "pan-left", "pan-right", "wipe-up"].index(
            style_choice.get("camera_motion", "zoom-in")
        ) if style_choice.get("camera_motion") in ("zoom-in", "zoom-out", "pan-left", "pan-right", "wipe-up") else 0
        flip_theme = (motion_seed % 2 == 1) and rendered_storyboard_scenes[0].get("visual_module") != "MediaKenBurns"
        for i, sc in enumerate(rendered_storyboard_scenes):
            if flip_theme:
                sc["bg_theme"] = "alabaster" if i % 2 == 0 else "navy"
            if sc.get("visual_module") != "InteractiveAusMap" and sc.get("visual_module") != "SplitTimeline":
                sc["camera_move"] = cam_cycle[(motion_seed + i) % len(cam_cycle)]
            sc["transition_in"] = trans_cycle[(motion_seed + i) % len(trans_cycle)]

    public_dir = REMOTION_DIR / "public"
    dest_photo = public_dir / "news_photo.jpg"
    broll_dest = media_dir / "broll.mp4"

    visual_res = resolve_reel_visuals(
        image_url=str(article_payload.get("image_url") or ""),
        keywords=script_payload.get("broll_keywords") or [],
        dest_photo_path=dest_photo,
        dest_broll_path=broll_dest,
        title=str(article_payload.get("title") or script_payload.get("hook") or ""),
        category=category,
        direct_cc_video_url=str(article_payload.get("cc_video_url") or ""),
        news_photo_local_path=news_photo_local_path,
        used_broll_path=used_broll_path,
        persist_used=persist_state,
        skip_broll=skip_broll,
    )

    broll_info = visual_res["broll"]
    broll_rel_file = visual_res["broll_file"]
    visual_mode = visual_res["visual_mode"]

    output_path, props_file = render_video_remotion(
        article=article_payload,
        script_payload=script_payload,
        audio_path=audio_file,
        audio_duration=audio_duration,
        word_timings=word_timings,
        output_mp4=Path(output_video_path),
        template_id=style_choice["template_id"],
        camera_motion=style_choice["camera_motion"],
        broll_file=broll_rel_file,
        broll_tier=int(visual_res["broll_tier"]),
        news_photo_local_path=None,
        storyboard_scenes=rendered_storyboard_scenes,
        visual_mode=visual_mode,
        pre_staged_photo_file=visual_res["news_photo_file"],
    )

    return {
        "output_video_path": str(output_path),
        "props_file": str(props_file),
        "audio_duration": round(audio_duration, 3),
        "word_timings": word_timings,
        "storyboard_scenes": rendered_storyboard_scenes,
        "template_id": "storyboard_engine" if rendered_storyboard_scenes else style_choice["template_id"],
        "camera_motion": style_choice["camera_motion"],
        "visual_mode": visual_mode,
        "broll": broll_info,
    }
