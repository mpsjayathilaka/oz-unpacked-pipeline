"""
video_maker.py
Generates an Australian English voiceover + word-level timestamps with edge-tts,
synthesizes subtle broadcast whoosh/pop sound effects, and renders a 1080x1920
(9:16 vertical, 30fps) motion-graphics infographic video using Remotion.
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import json
import logging
import math
import os
import random
import re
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

from ai_generator import refine_beat_visual_query
from broll_fetcher import (
    AssetDedupRegistry,
    DEFAULT_ROTATION_STATE_FILE,
    DEFAULT_USED_ASSETS_HISTORY_FILE,
    DEFAULT_USED_BROLL_FILE,
    fetch_broll_clip,
    resolve_beat_media,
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


def build_even_word_timings(
    text: str,
    duration_sec: float,
) -> List[Dict[str, Any]]:
    """
    Smooth fallback when edge-tts omits WordBoundary events: distributes words
    evenly across `duration_sec` in the exact `{word, start_ms, end_ms, text, start, end}` format.
    """
    tokens = [tok.strip() for tok in str(text or "").split() if tok.strip()]
    if not tokens:
        return []
    total_ms = max(250, int(round(max(0.5, float(duration_sec or 0.0)) * 1000.0)))
    step_ms = total_ms / len(tokens)
    result: List[Dict[str, Any]] = []
    for idx, tok in enumerate(tokens):
        start_ms = int(round(idx * step_ms))
        end_ms = max(start_ms + 80, int(round((idx + 1) * step_ms)))
        result.append(
            {
                "word": tok,
                "start_ms": start_ms,
                "end_ms": end_ms,
                "text": tok,
                "start": round(start_ms / 1000.0, 3),
                "end": round(end_ms / 1000.0, 3),
            }
        )
    return result


def normalize_word_timings(
    raw_timings: Optional[List[Dict[str, Any]]],
    *,
    fallback_text: str = "",
    fallback_duration_sec: float = 0.0,
) -> List[Dict[str, Any]]:
    """
    Normalize any word-timing list into a compact, consistent array containing BOTH
    the millisecond schema (`word`, `start_ms`, `end_ms`) and seconds aliases (`text`, `start`, `end`),
    falling back smoothly to even pacing when `raw_timings` is empty.
    """
    normalized: List[Dict[str, Any]] = []
    for item in raw_timings or []:
        if not isinstance(item, dict):
            continue
        word_text = str(item.get("word") or item.get("text") or "").strip()
        if not word_text:
            continue
        if "start_ms" in item:
            start_ms = max(0, int(round(float(item["start_ms"]))))
        else:
            start_ms = max(0, int(round(float(item.get("start", 0.0)) * 1000.0)))
        if "end_ms" in item:
            end_ms = max(start_ms + 80, int(round(float(item["end_ms"]))))
        else:
            raw_end = float(item.get("end", (start_ms / 1000.0) + 0.08))
            end_ms = max(start_ms + 80, int(round(raw_end * 1000.0)))
        normalized.append(
            {
                "word": word_text,
                "start_ms": start_ms,
                "end_ms": end_ms,
                "text": word_text,
                "start": round(start_ms / 1000.0, 3),
                "end": round(end_ms / 1000.0, 3),
            }
        )
    if not normalized and fallback_text and fallback_duration_sec > 0:
        return build_even_word_timings(fallback_text, fallback_duration_sec)
    return normalized


async def _synthesize_edge_tts_with_timings(
    text: str,
    voice: str,
    output_mp3: Path,
) -> List[Dict[str, Any]]:
    """Stream edge-tts audio to MP3 while capturing exact WordBoundary millisecond timestamps."""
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
                # edge-tts offsets/durations are in 100-nanosecond ticks (10_000 ticks = 1 ms)
                start_ms = max(0, int(round(float(chunk.get("offset", 0)) / 10_000.0)))
                dur_ms = max(80, int(round(float(chunk.get("duration", 0)) / 10_000.0)))
                end_ms = start_ms + dur_ms
                word_timings.append(
                    {
                        "word": word_text,
                        "start_ms": start_ms,
                        "end_ms": end_ms,
                        "text": word_text,
                        "start": round(start_ms / 1000.0, 3),
                        "end": round(end_ms / 1000.0, 3),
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
    word_timings = normalize_word_timings(
        word_timings,
        fallback_text=script_text,
        fallback_duration_sec=duration,
    )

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
                new_start_ms = max(0, int(round(float(wt["start_ms"]) / speed_factor)))
                new_end_ms = max(new_start_ms + 80, int(round(float(wt["end_ms"]) / speed_factor)))
                wt["start_ms"] = new_start_ms
                wt["end_ms"] = new_end_ms
                wt["start"] = round(new_start_ms / 1000.0, 3)
                wt["end"] = round(new_end_ms / 1000.0, 3)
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
                    "word_timings": word_timings,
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


CANONICAL_SFX_NAMES = (
    "whoosh",
    "pop",
    "coin_chime",
    "stamp_thud",
    "data_tick",
    "ding",
)


def build_sfx_file_map(sfx_dir: Path) -> Dict[str, str]:
    """
    Build a Remotion `sfxFiles` map pointing strictly to SFX WAVs that actually exist
    on disk (gracefully omitting missing files so Remotion skips them without errors).
    Includes backward-compatible aliases `chime` -> `coin_chime` and `stamp` -> `stamp_thud`.
    """
    sfx_map: Dict[str, str] = {}
    for name in CANONICAL_SFX_NAMES:
        if (sfx_dir / f"{name}.wav").is_file():
            sfx_map[name] = f"sfx/{name}.wav"

    # Aliases for storyboard JSON cues ("chime" / "stamp")
    if "coin_chime" in sfx_map:
        sfx_map["chime"] = sfx_map["coin_chime"]
    elif (sfx_dir / "chime.wav").is_file():
        sfx_map["chime"] = "sfx/chime.wav"

    if "stamp_thud" in sfx_map:
        sfx_map["stamp"] = sfx_map["stamp_thud"]
    elif (sfx_dir / "stamp.wav").is_file():
        sfx_map["stamp"] = "sfx/stamp.wav"

    return sfx_map


def ensure_sfx_files(sfx_dir: Path, overwrite: bool = False) -> Tuple[Path, Path]:
    """
    Synthesize all 6 lightweight royalty-free procedural broadcast SFX WAVs
    (`whoosh.wav`, `pop.wav`, `coin_chime.wav`, `stamp_thud.wav`, `data_tick.wav`, `ding.wav`)
    using pure Python `wave`/`math` (22.05 kHz mono 16-bit PCM, ~75 KB total, deterministic
    across Windows & Linux). Returns `(whoosh_path, pop_path)` for legacy callers.
    """
    sample_rate = 22050
    whoosh_path = sfx_dir / "whoosh.wav"
    pop_path = sfx_dir / "pop.wav"
    coin_chime_path = sfx_dir / "coin_chime.wav"
    stamp_thud_path = sfx_dir / "stamp_thud.wav"
    data_tick_path = sfx_dir / "data_tick.wav"
    ding_path = sfx_dir / "ding.wav"

    if overwrite or not whoosh_path.exists():
        dur = 0.38
        n_samples = int(sample_rate * dur)
        rng = random.Random(42)
        samples: List[float] = []
        lp = 0.0
        lp2 = 0.0
        for i in range(n_samples):
            t = i / sample_rate
            u = i / max(1, n_samples - 1)
            env = math.sin(math.pi * u) ** 1.7
            alpha = 0.04 + 0.20 * math.sin(math.pi * u)
            white = rng.uniform(-1.0, 1.0)
            lp = lp + alpha * (white - lp)
            lp2 = lp2 + alpha * (lp - lp2)
            freq = 155.0 + 230.0 * math.sin(math.pi * u)
            tone = 0.18 * math.sin(2.0 * math.pi * freq * t)
            samples.append((lp2 * 1.65 + tone) * env * 0.72)
        _write_mono_wav(whoosh_path, samples, sample_rate)

    if overwrite or not pop_path.exists():
        dur = 0.11
        n_samples = int(sample_rate * dur)
        samples = []
        phase = 0.0
        for i in range(n_samples):
            u = i / max(1, n_samples - 1)
            freq = 440.0 + 560.0 * (u**0.62)
            phase += 2.0 * math.pi * freq / sample_rate
            env = math.sin(min(1.0, u * 10.0) * math.pi * 0.5) * math.exp(-u * 6.8)
            samples.append(math.sin(phase) * env * 0.68)
        _write_mono_wav(pop_path, samples, sample_rate)

    if overwrite or not coin_chime_path.exists():
        dur = 0.44
        n_samples = int(sample_rate * dur)
        samples = []
        for i in range(n_samples):
            t = i / sample_rate
            u = i / max(1, n_samples - 1)
            # Crisp metallic two-note coin chime (B5 -> E6 + soft shimmer harmonic)
            n1 = (
                math.sin(2.0 * math.pi * 987.77 * t)
                + 0.32 * math.sin(2.0 * math.pi * 1975.53 * t)
            ) * math.exp(-t * 10.0)
            t2 = max(0.0, t - 0.075)
            n2 = (
                (
                    math.sin(2.0 * math.pi * 1318.51 * t2)
                    + 0.35 * math.sin(2.0 * math.pi * 2637.02 * t2)
                )
                * math.exp(-t2 * 7.8)
                if t >= 0.075
                else 0.0
            )
            atk = min(1.0, t / 0.008)
            samples.append((0.36 * n1 + 0.44 * n2) * atk * (1.0 - 0.12 * u))
        _write_mono_wav(coin_chime_path, samples, sample_rate)

    if overwrite or not stamp_thud_path.exists():
        dur = 0.24
        n_samples = int(sample_rate * dur)
        rng = random.Random(99)
        samples = []
        phase = 0.0
        for i in range(n_samples):
            t = i / sample_rate
            u = i / max(1, n_samples - 1)
            # Punchy editorial ink stamp thump (pitch-dropping sub + paper slap)
            freq = 150.0 * math.exp(-u * 5.4) + 46.0
            phase += 2.0 * math.pi * freq / sample_rate
            thump = math.sin(phase) * math.exp(-u * 8.8)
            slap = rng.uniform(-1.0, 1.0) * math.exp(-u * 40.0) * 0.38
            samples.append((thump * 0.80 + slap) * min(1.0, t / 0.004))
        _write_mono_wav(stamp_thud_path, samples, sample_rate)

    if overwrite or not data_tick_path.exists():
        dur = 0.045
        n_samples = int(sample_rate * dur)
        rng = random.Random(137)
        samples = []
        for i in range(n_samples):
            t = i / sample_rate
            # Ultra-crisp precision mechanical data ticker click (1.9 kHz + tiny transient)
            click = math.sin(2.0 * math.pi * 1950.0 * t) * math.exp(-t * 110.0)
            body = 0.45 * math.sin(2.0 * math.pi * 920.0 * t) * math.exp(-t * 85.0)
            snap = rng.uniform(-1.0, 1.0) * math.exp(-t * 240.0) * 0.25
            atk = min(1.0, t / 0.002)
            samples.append((click + body + snap) * atk * 0.58)
        _write_mono_wav(data_tick_path, samples, sample_rate)

    if overwrite or not ding_path.exists():
        dur = 0.36
        n_samples = int(sample_rate * dur)
        samples = []
        for i in range(n_samples):
            t = i / sample_rate
            # Crisp bright broadcast bell highlight (A5 + soft octave harmonic)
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


def duck_bgm_against_voiceover(
    bgm_path: Path,
    output_path: Optional[Path] = None,
    *,
    voice_path: Optional[Path] = None,
    scene_audio_tracks: Optional[List[Tuple[Path, float]]] = None,
    enabled: Optional[bool] = None,
    threshold: float = 0.02,
    ratio: float = 6.5,
    attack_ms: float = 25.0,
    release_ms: float = 340.0,
) -> Tuple[Path, bool]:
    """
    Auto-duck background music smoothly whenever `edge-tts` voiceover speaks using
    FFmpeg `sidechaincompress`, leaving every narration audio file 100% untouched.

    Accepts either:
    - `voice_path`: a single full-track voiceover MP3/WAV, OR
    - `scene_audio_tracks`: list of `(audio_file_path, start_offset_sec)` pairs aligned
      to TransitionSeries scene starts (works for both 9:16 Reels and 16:9 Long-Form).

    Controlled optionally by env var `ENABLE_BGM_AUTO_DUCK` (default `"true"`).
    Returns `(resolved_bgm_path, was_pre_ducked)`. If disabled or unavailable,
    returns `(bgm_path, False)` so Remotion falls back to live envelope ducking.
    """
    if enabled is None:
        enabled = os.getenv("ENABLE_BGM_AUTO_DUCK", "true").strip().lower() not in (
            "0",
            "false",
            "no",
            "off",
        )
    if not enabled or not bgm_path.is_file():
        return bgm_path, False

    valid_tracks: List[Tuple[Path, float]] = []
    if scene_audio_tracks:
        for track_path, offset_sec in scene_audio_tracks:
            p = Path(track_path)
            if p.is_file() and p.stat().st_size > 0:
                valid_tracks.append((p, max(0.0, float(offset_sec))))
    elif voice_path and Path(voice_path).is_file() and Path(voice_path).stat().st_size > 0:
        valid_tracks.append((Path(voice_path), 0.0))

    if not valid_tracks:
        return bgm_path, False

    dest = output_path or bgm_path
    tmp_out = dest.with_suffix(".ducked.tmp.wav")

    try:
        cmd: List[str] = [_find_binary("ffmpeg"), "-y", "-i", str(bgm_path)]
        for track_path, _ in valid_tracks:
            cmd.extend(["-i", str(track_path)])

        filter_parts: List[str] = ["[0:a]aformat=sample_rates=44100:channel_layouts=stereo[bgm]"]

        if len(valid_tracks) == 1 and valid_tracks[0][1] <= 0.01:
            filter_parts.append(
                "[1:a]aformat=sample_rates=44100:channel_layouts=stereo[vokey]"
            )
        else:
            delayed_labels: List[str] = []
            for idx, (_, offset_sec) in enumerate(valid_tracks, start=1):
                delay_ms = max(0, int(round(offset_sec * 1000.0)))
                lbl = f"v{idx}"
                if delay_ms > 0:
                    filter_parts.append(
                        f"[{idx}:a]aformat=sample_rates=44100:channel_layouts=stereo,"
                        f"adelay={delay_ms}|{delay_ms}[{lbl}]"
                    )
                else:
                    filter_parts.append(
                        f"[{idx}:a]aformat=sample_rates=44100:channel_layouts=stereo[{lbl}]"
                    )
                delayed_labels.append(f"[{lbl}]")

            if len(delayed_labels) == 1:
                filter_parts.append(f"{delayed_labels[0]}acopy[vokey]")
            else:
                filter_parts.append(
                    f"{''.join(delayed_labels)}amix=inputs={len(delayed_labels)}"
                    ":duration=longest:dropout_transition=0:normalize=0[vokey]"
                )

        # Sidechain compressor ducks ONLY [bgm] cleanly whenever narration energy rises
        filter_parts.append(
            f"[bgm][vokey]sidechaincompress="
            f"threshold={threshold:.4f}:ratio={ratio:.2f}:"
            f"attack={attack_ms:.1f}:release={release_ms:.1f}:"
            f"knee=3.0:makeup=1.0:level_sc=1.2[ducked]"
        )

        cmd.extend(
            [
                "-filter_complex",
                ";".join(filter_parts),
                "-map",
                "[ducked]",
                "-ac",
                "2",
                "-ar",
                "44100",
                str(tmp_out),
            ]
        )

        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode == 0 and tmp_out.is_file() and tmp_out.stat().st_size > 0:
            tmp_out.replace(dest)
            logger.info(
                "Auto-ducked BGM via FFmpeg sidechaincompress (%d voice track(s)) -> %s.",
                len(valid_tracks),
                dest,
            )
            return dest, True

        logger.warning(
            "FFmpeg sidechaincompress BGM auto-ducking failed (%s); falling back to live Remotion ducking.",
            (proc.stderr or "")[-300:],
        )
    except Exception as exc:
        logger.warning("BGM auto-ducking skipped (%s); falling back to live Remotion ducking.", exc)
    finally:
        if tmp_out.exists():
            tmp_out.unlink(missing_ok=True)

    return bgm_path, False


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
DEFAULT_RENDER_MANIFEST_FILE = BASE_DIR / "render_manifest.json"

_SECRET_ENV_KEYS = (
    "GEMINI_API_KEY",
    "FB_PAGE_ACCESS_TOKEN",
    "PEXELS_API_KEY",
    "PIXABAY_API_KEY",
    "YT_CLIENT_SECRET",
    "YT_REFRESH_TOKEN",
    "TELEGRAM_BOT_TOKEN",
    "SMTP_PASS",
    "DISCORD_WEBHOOK_URL",
)
_SECRET_PATTERN_RE = re.compile(
    r"(?:AIza[0-9A-Za-z\-_]{20,}|EAA[0-9A-Za-z]{20,}|gho_[0-9A-Za-z]{20,}|"
    r"(?:access_token|api_key|token|secret|password)\s*[=:]\s*['\"]?[^\s,'\"&}]+)",
    re.IGNORECASE,
)


def _scrub_secrets_from_obj(obj: Any) -> Any:
    """Recursively redact any known env secrets or token patterns before writing manifests."""
    active_secrets = [
        os.getenv(k, "").strip()
        for k in _SECRET_ENV_KEYS
        if len(os.getenv(k, "").strip()) >= 8
    ]

    def _clean_str(val: str) -> str:
        out = _SECRET_PATTERN_RE.sub("[REDACTED]", val)
        for sec in active_secrets:
            if sec in out:
                out = out.replace(sec, "[REDACTED]")
        return out

    if isinstance(obj, str):
        return _clean_str(obj)
    if isinstance(obj, list):
        return [_scrub_secrets_from_obj(x) for x in obj]
    if isinstance(obj, dict):
        return {str(k): _scrub_secrets_from_obj(v) for k, v in obj.items()}
    return obj


def write_render_manifest(
    manifest_path: str | Path,
    *,
    reel_id: str,
    script_title: str,
    category: str,
    total_duration_sec: float,
    beats: List[Dict[str, Any]],
    beat_media_entries: List[Dict[str, Any]],
    gemini_model: str = "",
    dedup_registry_path: str | Path = DEFAULT_USED_ASSETS_HISTORY_FILE,
    dedup_cooldown_days: int = 14,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """
    Write a secret-scrubbed `render_manifest.json` for every generated reel logging:
    beat index, role, narration, chosen asset ID/source, duration, subtitle window,
    relevance score, and `fallback_used` boolean + reason.
    """
    media_by_idx = {int(m.get("beat_index", i)): m for i, m in enumerate(beat_media_entries)}
    manifest_beats: List[Dict[str, Any]] = []

    for idx, sc in enumerate(beats):
        m = media_by_idx.get(idx, {})
        wt_list = sc.get("wordTimings") or []
        audio_dur = round(float(sc.get("durationSec") or sc.get("audio_duration_sec") or sc.get("duration_sec") or 0.0), 3)
        trim_dur = round(float(sc.get("clip_trim_duration_sec") or sc.get("duration_sec") or audio_dur), 3)
        manifest_beats.append(
            {
                "beat_index": idx,
                "beat_role": str(sc.get("beat_role") or m.get("beat_role") or f"Beat {idx}"),
                "visual_module": str(sc.get("visual_module") or ""),
                "motion_style": str(sc.get("motion_style") or "kinetic_zoom"),
                "transition_in": str(sc.get("transition_in") or "whip_pan"),
                "highlight_words": list(sc.get("highlight_words") or []),
                "narration_text": str(sc.get("narration_text") or sc.get("voiceover_text") or ""),
                "visual_meaning_query": str(sc.get("visual_meaning_query") or m.get("visual_meaning_query") or ""),
                "preferred_framing": str(m.get("preferred_framing") or f"9:16 vertical {sc.get('preferred_framing', 'motion')}"),
                "forbidden_keywords": list(sc.get("forbidden_keywords") or m.get("forbidden_keywords") or []),
                "audio_duration_sec": audio_dur,
                "clip_trim_duration_sec": trim_dur,
                "subtitle_start_sec": round(float(sc.get("subtitle_start_sec", 0.0)), 3),
                "subtitle_end_sec": round(float(sc.get("subtitle_end_sec", audio_dur)), 3),
                "word_count": len(wt_list) if wt_list else len(str(sc.get("narration_text") or "").split()),
                "asset_id": str(m.get("asset_id") or sc.get("asset_id") or ""),
                "asset_source": str(m.get("asset_source") or sc.get("asset_source") or ""),
                "asset_orientation": str(m.get("asset_orientation") or "9:16"),
                "relevance_score": round(float(m.get("relevance_score", sc.get("relevance_score", 0.0))), 3),
                "fallback_used": bool(m.get("fallback_used", sc.get("fallback_used", False))),
                "fallback_reason": str(m.get("fallback_reason") or sc.get("fallback_reason") or ""),
            }
        )

    manifest = _scrub_secrets_from_obj(
        {
            "schema_version": 1,
            "reel_id": reel_id,
            "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "script_title": script_title,
            "category": category,
            "gemini_model": gemini_model or os.getenv("GEMINI_MODEL", "gemini-4-hydrogen"),
            "dry_run": bool(dry_run),
            "total_duration_sec": round(float(total_duration_sec), 3),
            "beat_count": len(manifest_beats),
            "dedup_registry_path": str(Path(dedup_registry_path).name),
            "dedup_cooldown_days": int(dedup_cooldown_days),
            "beats": manifest_beats,
        }
    )

    out_path = Path(manifest_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    logger.info("Wrote secret-scrubbed render manifest (%d beats) to %s.", len(manifest_beats), out_path)
    return manifest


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
                new_start_ms = max(0, int(round(float(w.get("start_ms", float(w.get("start", 0.0)) * 1000.0)) / factor)))
                new_end_ms = max(new_start_ms + 80, int(round(float(w.get("end_ms", float(w.get("end", 0.08)) * 1000.0)) / factor)))
                w["start_ms"] = new_start_ms
                w["end_ms"] = new_end_ms
                w["start"] = round(new_start_ms / 1000.0, 3)
                w["end"] = round(new_end_ms / 1000.0, 3)

    final_scenes: List[Dict[str, Any]] = []
    all_word_timings: List[Dict[str, Any]] = []
    running_offset_sec = 0.0

    for idx, s in enumerate(built_scenes):
        scene_total_sec = round(s["durationSec"] + s["_tail_pad"], 3)
        dur_frames = max(30, math.ceil(scene_total_sec * STORYBOARD_FPS))
        norm_scene_wt = normalize_word_timings(
            s.get("wordTimings"),
            fallback_text=str(s.get("narration_text") or s.get("voiceover_text") or ""),
            fallback_duration_sec=float(s.get("durationSec") or scene_total_sec),
        )
        offset_ms = int(round(running_offset_sec * 1000.0))
        for w in norm_scene_wt:
            g_start_ms = offset_ms + int(w["start_ms"])
            g_end_ms = max(g_start_ms + 80, offset_ms + int(w["end_ms"]))
            all_word_timings.append(
                {
                    "word": w["word"],
                    "start_ms": g_start_ms,
                    "end_ms": g_end_ms,
                    "text": w["word"],
                    "start": round(g_start_ms / 1000.0, 3),
                    "end": round(g_end_ms / 1000.0, 3),
                }
            )

        clean_scene = {k: v for k, v in s.items() if not k.startswith("_")}
        clean_scene["word_timings"] = [
            {"word": w["word"], "start_ms": w["start_ms"], "end_ms": w["end_ms"]}
            for w in norm_scene_wt
        ]
        clean_scene["wordTimings"] = norm_scene_wt
        clean_scene["durationInFrames"] = dur_frames
        clean_scene["duration_sec"] = round(dur_frames / STORYBOARD_FPS, 2)
        clean_scene["audio_duration_sec"] = round(float(s["durationSec"]), 3)
        clean_scene["clip_trim_duration_sec"] = round(dur_frames / STORYBOARD_FPS, 3)
        clean_scene["subtitle_start_sec"] = round(running_offset_sec, 3)
        clean_scene["subtitle_end_sec"] = round(running_offset_sec + float(s["durationSec"]), 3)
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
                    "word_timings": [
                        {"word": w["word"], "start_ms": w["start_ms"], "end_ms": w["end_ms"]}
                        for w in all_word_timings
                    ],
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

    # Ensure all 6 procedural SFX WAVs (whoosh, pop, coin_chime, stamp_thud, data_tick, ding) + BGM
    ensure_sfx_files(sfx_dir)
    sfx_map = build_sfx_file_map(sfx_dir)

    bgm_path = sfx_dir / "bgm.wav"
    synthesize_ambient_bgm(bgm_path, duration_sec=min(audio_duration + 2.5, 58.0))

    # Build aligned voiceover key tracks and auto-duck BGM cleanly via FFmpeg sidechaincompress
    scene_audio_tracks: List[Tuple[Path, float]] = []
    if storyboard_scenes:
        cursor_frames = 0
        for idx, sc in enumerate(storyboard_scenes):
            rel_audio = str(sc.get("audioFile") or "").strip()
            if rel_audio:
                scene_audio_tracks.append((public_dir / rel_audio, cursor_frames / STORYBOARD_FPS))
            sc_frames = max(
                30,
                int(sc.get("durationInFrames") or math.ceil(float(sc.get("duration_sec") or 6) * STORYBOARD_FPS)),
            )
            cursor_frames += sc_frames - (STORYBOARD_TRANSITION_FRAMES if idx < len(storyboard_scenes) - 1 else 0)

    _, bgm_pre_ducked = duck_bgm_against_voiceover(
        bgm_path=bgm_path,
        voice_path=(media_dir / "voiceover.mp3") if staged_audio_rel else None,
        scene_audio_tracks=scene_audio_tracks or None,
    )

    norm_top_timings = normalize_word_timings(
        word_timings,
        fallback_text=str(script_payload.get("voiceover_script") or ""),
        fallback_duration_sec=float(audio_duration or 0.0),
    )
    compact_top_timings = [
        {"word": w["word"], "start_ms": w["start_ms"], "end_ms": w["end_ms"]}
        for w in norm_top_timings
    ]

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
        "word_timings": compact_top_timings,
        "wordTimings": norm_top_timings,
        "bgmFile": "sfx/bgm.wav" if bgm_path.is_file() else "",
        "bgmPreDucked": bgm_pre_ducked,
        "whooshFile": sfx_map.get("whoosh", ""),
        "popFile": sfx_map.get("pop", ""),
        "sfxFiles": sfx_map,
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
    used_assets_history_path: Path = DEFAULT_USED_ASSETS_HISTORY_FILE,
    render_manifest_path: str | Path = DEFAULT_RENDER_MANIFEST_FILE,
    skip_broll: bool = False,
    news_photo_local_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """
    Full Beat-by-Beat Semantic Storyboard Reel pipeline:
    1. Synthesize per-beat Australian English voiceovers + word timings (<58s cap) so every
       clip trim duration and subtitle window is locked to actual narration audio duration.
    2. Resolve unique, strictly-gated 9:16 vertical media per beat via `AssetDedupRegistry`
       (`used_assets_history.json`) with Gemini query refinement and adjacent-beat merging.
    3. Write a secret-scrubbed `render_manifest.json` logging every beat's asset & sync data.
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
            raw_loaded = (
                loaded.get("word_timings") or loaded.get("words", [])
                if isinstance(loaded, dict)
                else loaded
            )
            word_timings = normalize_word_timings(
                raw_loaded,
                fallback_text=str(script_payload.get("voiceover_script") or ""),
                fallback_duration_sec=audio_duration,
            )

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

    public_dir = REMOTION_DIR / "public"
    dest_photo = public_dir / "news_photo.jpg"
    broll_dest = media_dir / "broll.mp4"

    # Stage optional real article photo first (never overwrites beat-matched B-roll)
    staged_photo_file = ""
    if news_photo_local_path and Path(news_photo_local_path).is_file():
        shutil.copy2(news_photo_local_path, dest_photo)
        staged_photo_file = dest_photo.name
    elif str(article_payload.get("image_url") or "").strip():
        staged_photo_file = stage_news_photo(
            image_url=str(article_payload.get("image_url") or ""),
            dest_path=dest_photo,
        )

    dedup_registry = AssetDedupRegistry(
        history_path=used_assets_history_path,
        legacy_ids_path=used_broll_path,
    )

    beat_media_entries: List[Dict[str, Any]] = []
    if rendered_storyboard_scenes:
        rendered_storyboard_scenes, beat_media_entries = resolve_beat_media(
            beats=rendered_storyboard_scenes,
            output_dir=media_dir,
            category=category,
            article_title=str(article_payload.get("title") or script_payload.get("hook") or ""),
            direct_cc_video_url=str(article_payload.get("cc_video_url") or ""),
            article_photo_rel=staged_photo_file,
            dedup_registry=dedup_registry,
            persist_state=persist_state,
            skip_broll=skip_broll,
            refine_query_fn=refine_beat_visual_query,
            require_video_all_body_beats=True,
        )
        first_beat_broll = next(
            (str(b.get("brollFile") or "") for b in rendered_storyboard_scenes if b.get("brollFile")),
            "",
        )
        broll_rel_file = first_beat_broll
        broll_tier = 2 if first_beat_broll else 3
        visual_mode = (
            VISUAL_MODE_STOCK
            if first_beat_broll
            else (VISUAL_MODE_REFERENCE if staged_photo_file else VISUAL_MODE_EDITORIAL)
        )
        broll_info: Dict[str, Any] = {
            "mode": "beat_by_beat_gated",
            "beats_resolved": len(beat_media_entries),
            "video_beats": sum(1 for m in beat_media_entries if m.get("broll_file")),
            "fallback_beats": sum(1 for m in beat_media_entries if m.get("fallback_used")),
        }
    else:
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
        broll_tier = int(visual_res["broll_tier"])
        visual_mode = visual_res["visual_mode"]
        staged_photo_file = visual_res["news_photo_file"]

    title_seed = str(article_payload.get("title") or script_payload.get("hook") or "oz_unpacked")
    reel_id = f"oz_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}_{hashlib.sha1(title_seed.encode('utf-8')).hexdigest()[:8]}"
    manifest = write_render_manifest(
        manifest_path=render_manifest_path,
        reel_id=reel_id,
        script_title=title_seed,
        category=category,
        total_duration_sec=audio_duration,
        beats=rendered_storyboard_scenes,
        beat_media_entries=beat_media_entries,
        gemini_model=str(script_payload.get("gemini_model") or ""),
        dedup_registry_path=used_assets_history_path,
        dedup_cooldown_days=dedup_registry.cooldown_days,
        dry_run=not persist_state,
    )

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
        broll_tier=broll_tier,
        news_photo_local_path=None,
        storyboard_scenes=rendered_storyboard_scenes,
        visual_mode=visual_mode,
        pre_staged_photo_file=staged_photo_file,
    )

    return {
        "output_video_path": str(output_path),
        "props_file": str(props_file),
        "render_manifest_path": str(Path(render_manifest_path)),
        "render_manifest": manifest,
        "audio_duration": round(audio_duration, 3),
        "word_timings": word_timings,
        "storyboard_scenes": rendered_storyboard_scenes,
        "template_id": "storyboard_engine" if rendered_storyboard_scenes else style_choice["template_id"],
        "camera_motion": style_choice["camera_motion"],
        "visual_mode": visual_mode,
        "broll": broll_info,
    }
