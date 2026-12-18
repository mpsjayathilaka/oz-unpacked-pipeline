"""
broll_fetcher.py
Strict 3-Tier Video B-Roll Fetcher + Anti-Repeat Reel Template & Camera Motion
Rotation Manager for "Oz Unpacked" 9:16 Editorial Motion-Graphics Reels.

Rotation State (`reel_rotation_state.json`):
- Tracks the last used template (`breaking_desk`, `finance_data`, `paper_collage`,
  `modern_split`) and camera motion (`zoom-in`, `zoom-out`, `pan-left`, `pan-right`,
  `wipe-up`) so consecutive Reels never repeat the same template or motion twice in a row.

3-Tier B-Roll Chain:
- Hook (0-4s): Handled by Remotion using the real article photo full-bleed with Ken Burns.
- Tier 1 (Open-License / Aus Gov CC BY / Public Domain): Direct `.mp4` trimmed to 5-12s
  muted 1080x1920 vertical via FFmpeg; skips gracefully if unavailable.
- Tier 2 (Stock Video — Pexels / Pixabay): Searches using Gemini visual keywords,
  strictly verifies returned tags/title/slug match the keywords, tracks last 30 clip IDs
  in `used_broll_ids.json`, and trims a 5-12s muted vertical segment via FFmpeg.
- Tier 3 (Ken Burns Fallback): Continues full-bleed Ken Burns on the article photo when
  no high-relevance clip matches or stock API keys are unset.

Security: Never prints, logs, or exposes PEXELS_API_KEY or PIXABAY_API_KEY.
"""

from __future__ import annotations

import json
import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple
from urllib.parse import urlparse

import requests

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_ROTATION_STATE_FILE = BASE_DIR / "reel_rotation_state.json"
DEFAULT_USED_BROLL_FILE = BASE_DIR / "used_broll_ids.json"

REEL_TEMPLATES: Tuple[str, ...] = (
    "breaking_desk",
    "finance_data",
    "paper_collage",
    "modern_split",
)

CAMERA_MOTIONS: Tuple[str, ...] = (
    "zoom-in",
    "zoom-out",
    "pan-left",
    "pan-right",
    "wipe-up",
)

CATEGORY_TEMPLATE_PRIORITY: Dict[str, List[str]] = {
    "BREAKING": ["breaking_desk", "modern_split", "finance_data", "paper_collage"],
    "WEATHER": ["breaking_desk", "modern_split", "paper_collage", "finance_data"],
    "FINANCE": ["finance_data", "modern_split", "breaking_desk", "paper_collage"],
    "VISA_LAW": ["paper_collage", "modern_split", "breaking_desk", "finance_data"],
    "AUSTRALIA": ["modern_split", "paper_collage", "breaking_desk", "finance_data"],
}

MAX_USED_BROLL_IDS = 30
MIN_CLIP_SEC = 5.0
MAX_CLIP_SEC = 12.0
TARGET_CLIP_SEC = 10.0
MAX_DOWNLOAD_BYTES = 60 * 1024 * 1024

_KEYWORD_STOPWORDS = {
    "a", "an", "and", "at", "by", "for", "from", "in", "into", "of",
    "on", "or", "the", "to", "with", "over", "near", "video", "clip",
}


# ---------- ANTI-REPEAT TEMPLATE & CAMERA MOTION ROTATION ----------

def _load_json_dict(path: Path) -> Dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}


def select_reel_template_and_motion(
    category: str = "AUSTRALIA",
    state_path: str | Path = DEFAULT_ROTATION_STATE_FILE,
    persist: bool = True,
    template_override: Optional[str] = None,
    motion_override: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Choose the next visual template and camera motion for a 9:16 Reel, strictly
    guaranteeing consecutive Reels never repeat the same template or camera motion.
    """
    path = Path(state_path)
    state = _load_json_dict(path)

    last_template = str(state.get("last_template") or "").strip()
    last_motion = str(state.get("last_motion") or "").strip()
    recent_templates: List[str] = [
        str(t) for t in (state.get("recent_templates") or []) if str(t) in REEL_TEMPLATES
    ]
    recent_motions: List[str] = [
        str(m) for m in (state.get("recent_motions") or []) if str(m) in CAMERA_MOTIONS
    ]

    cat_key = str(category or "AUSTRALIA").strip().upper()
    preferred_order = CATEGORY_TEMPLATE_PRIORITY.get(cat_key, CATEGORY_TEMPLATE_PRIORITY["AUSTRALIA"])

    if template_override and template_override in REEL_TEMPLATES:
        chosen_template = template_override
    else:
        # First choice: category's natural hero template if it wasn't just used
        if preferred_order[0] != last_template:
            chosen_template = preferred_order[0]
        else:
            # Rotate among the other 3 templates, favoring least-recently-used for rich variety
            eligible = [t for t in preferred_order if t != last_template]

            def _recency_rank(tmpl: str) -> Tuple[int, int]:
                # Never-used -> -1 (highest priority), else older index in recent_templates first
                if tmpl not in recent_templates:
                    return (-1, preferred_order.index(tmpl))
                last_idx = len(recent_templates) - 1 - list(reversed(recent_templates)).index(tmpl)
                return (last_idx, preferred_order.index(tmpl))

            eligible.sort(key=_recency_rank)
            chosen_template = eligible[0]

    if motion_override and motion_override in CAMERA_MOTIONS:
        chosen_motion = motion_override
        next_motion_idx = CAMERA_MOTIONS.index(chosen_motion)
    else:
        raw_idx = state.get("motion_index")
        if isinstance(raw_idx, int):
            next_motion_idx = (raw_idx + 1) % len(CAMERA_MOTIONS)
        elif last_motion in CAMERA_MOTIONS:
            next_motion_idx = (CAMERA_MOTIONS.index(last_motion) + 1) % len(CAMERA_MOTIONS)
        else:
            next_motion_idx = 0
        chosen_motion = CAMERA_MOTIONS[next_motion_idx]
        if chosen_motion == last_motion:
            next_motion_idx = (next_motion_idx + 1) % len(CAMERA_MOTIONS)
            chosen_motion = CAMERA_MOTIONS[next_motion_idx]

    updated_recent_templates = (recent_templates + [chosen_template])[-12:]
    updated_recent_motions = (recent_motions + [chosen_motion])[-12:]

    new_state = {
        "last_template": chosen_template,
        "last_motion": chosen_motion,
        "motion_index": next_motion_idx,
        "recent_templates": updated_recent_templates,
        "recent_motions": updated_recent_motions,
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }

    if persist:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(new_state, indent=2) + "\n", encoding="utf-8")

    logger.info(
        "Selected Reel visual style: template='%s' (prev='%s'), motion='%s' (prev='%s'), category='%s'",
        chosen_template,
        last_template or "none",
        chosen_motion,
        last_motion or "none",
        cat_key,
    )
    return {
        "template_id": chosen_template,
        "camera_motion": chosen_motion,
        "previous_template": last_template or None,
        "previous_motion": last_motion or None,
    }


# ---------- USED B-ROLL ID TRACKING (LAST 30 CLIPS) ----------

def load_used_broll_ids(filepath: str | Path = DEFAULT_USED_BROLL_FILE) -> List[str]:
    path = Path(filepath)
    if not path.is_file():
        return []
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(parsed, dict) and isinstance(parsed.get("used_ids"), list):
            return [str(x) for x in parsed["used_ids"] if str(x).strip()][-MAX_USED_BROLL_IDS:]
        if isinstance(parsed, list):
            return [str(x) for x in parsed if str(x).strip()][-MAX_USED_BROLL_IDS:]
    except Exception:
        pass
    return []


def record_used_broll_id(
    clip_id: str,
    filepath: str | Path = DEFAULT_USED_BROLL_FILE,
    max_ids: int = MAX_USED_BROLL_IDS,
) -> List[str]:
    clean_id = str(clip_id or "").strip()
    if not clean_id:
        return load_used_broll_ids(filepath)
    existing = [cid for cid in load_used_broll_ids(filepath) if cid != clean_id]
    existing.append(clean_id)
    trimmed = existing[-max_ids:]
    path = Path(filepath)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {
                "used_ids": trimmed,
                "max_entries": max_ids,
                "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return trimmed


# ---------- STRICT KEYWORD RELEVANCE VERIFICATION ----------

def _stem_word(word: str) -> str:
    w = word.lower()
    if len(w) > 5 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 5 and w.endswith("ing"):
        return w[:-3]
    if len(w) > 4 and w.endswith("es") and not w.endswith(("ses", "xes", "ches", "shes")):
        return w[:-1]
    if len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
        return w[:-1]
    return w


def _tokenize_strict(text: str) -> Set[str]:
    cleaned = re.sub(r"[^a-z0-9]+", " ", str(text or "").lower())
    out: Set[str] = set()
    for raw in cleaned.split():
        if len(raw) < 2 or raw in _KEYWORD_STOPWORDS:
            continue
        out.add(_stem_word(raw))
    return out


def video_matches_keyword(keyword: str, metadata_text: str) -> Tuple[bool, float]:
    """
    Strictly verify that a returned stock video's tags/title/slug truly match the
    requested visual keyword so unrelated clips are NEVER inserted.
    Returns `(is_match, match_ratio)`.
    """
    kw_clean = " ".join(str(keyword or "").lower().split())
    meta_clean = re.sub(r"[^a-z0-9]+", " ", str(metadata_text or "").lower())
    kw_tokens = _tokenize_strict(kw_clean)
    if not kw_tokens or not meta_clean.strip():
        return False, 0.0

    # Exact contiguous phrase match is always a strong match
    if kw_clean in meta_clean:
        return True, 1.0

    meta_tokens = _tokenize_strict(meta_clean)
    matched = kw_tokens & meta_tokens
    ratio = len(matched) / len(kw_tokens)

    if len(kw_tokens) == 1:
        return len(matched) == 1, ratio
    if len(kw_tokens) == 2:
        # Strict: for 2-word visual queries (e.g. "sydney skyline"), require both tokens
        return len(matched) == 2, ratio
    # For 3+ word visual queries (e.g. "police lights night"), require >=65% (at least 2 tokens)
    required = max(2, math.ceil(len(kw_tokens) * 0.65))
    return len(matched) >= required, ratio


# ---------- FFMPEG VERTICAL B-ROLL PROCESSOR ----------

def _find_ffmpeg() -> str:
    found = shutil.which("ffmpeg")
    if found:
        return found
    if os.name == "nt":
        local_app = os.getenv("LOCALAPPDATA", "")
        if local_app:
            link = Path(local_app) / "Microsoft" / "WinGet" / "Links" / "ffmpeg.exe"
            if link.is_file():
                return str(link)
            pkgs = Path(local_app) / "Microsoft" / "WinGet" / "Packages"
            if pkgs.is_dir():
                for cand in pkgs.glob("Gyan.FFmpeg*/**/bin/ffmpeg.exe"):
                    if cand.is_file():
                        return str(cand)
    return "ffmpeg"


def trim_to_vertical_broll(
    input_path: Path,
    output_path: Path,
    clip_duration_sec: float = TARGET_CLIP_SEC,
) -> Path:
    """
    Trim and transcode a source video into a crisp 5-12s muted 1080x1920 30fps
    vertical H.264/yuv420p segment ready for Remotion OffthreadVideo.
    """
    dur = max(MIN_CLIP_SEC, min(MAX_CLIP_SEC, float(clip_duration_sec)))
    output_path.parent.mkdir(parents=True, exist_ok=True)

    vf = (
        "scale=1080:1920:force_original_aspect_ratio=increase,"
        "crop=1080:1920,"
        "fps=30,"
        "format=yuv420p"
    )
    cmd = [
        _find_ffmpeg(),
        "-y",
        "-i",
        str(input_path),
        "-t",
        f"{dur:.2f}",
        "-an",
        "-vf",
        vf,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-movflags",
        "+faststart",
        str(output_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
    if proc.returncode != 0 or not output_path.is_file() or output_path.stat().st_size == 0:
        raise RuntimeError(f"FFmpeg vertical B-roll trim failed (code={proc.returncode}).")
    return output_path


def _download_video_to_temp(url: str, dest_path: Path, timeout: int = 25) -> Path:
    """Stream-download an MP4 with size cap; never logs query strings or keys."""
    resp = requests.get(
        url,
        headers={"User-Agent": "OzUnpackedBrollFetcher/1.0"},
        stream=True,
        timeout=timeout,
    )
    resp.raise_for_status()
    total = 0
    with dest_path.open("wb") as fh:
        for chunk in resp.iter_content(chunk_size=128 * 1024):
            if not chunk:
                continue
            total += len(chunk)
            if total > MAX_DOWNLOAD_BYTES:
                raise RuntimeError("B-roll video exceeded 60MB safety cap.")
            fh.write(chunk)
    if total == 0:
        raise RuntimeError("Downloaded B-roll video was empty.")
    return dest_path


# ---------- TIER 2 STOCK VIDEO PROVIDERS (PEXELS & PIXABAY) ----------

def _pick_best_pexels_file(video_files: Sequence[Dict[str, Any]]) -> Optional[str]:
    candidates: List[Tuple[int, str]] = []
    for vf in video_files or []:
        if str(vf.get("file_type") or "").lower() != "video/mp4":
            continue
        link = str(vf.get("link") or "").strip()
        if not link:
            continue
        w = int(vf.get("width") or 0)
        h = int(vf.get("height") or 0)
        if w < 540 and h < 540:
            continue
        # Prefer crisp portrait HD (720-1280px wide), avoiding massive 4K downloads
        portrait_bonus = 2000 if h >= w else 0
        size_penalty = abs(min(w, h) - 1080)
        score = portrait_bonus + 1500 - size_penalty
        candidates.append((score, link))
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0], reverse=True)
    return candidates[0][1]


def _search_pexels_clip(
    keywords: Sequence[str],
    used_ids: Set[str],
    api_key: str,
) -> Optional[Dict[str, Any]]:
    headers = {"Authorization": api_key, "User-Agent": "OzUnpackedBrollFetcher/1.0"}
    for kw in keywords:
        try:
            resp = requests.get(
                "https://api.pexels.com/videos/search",
                headers=headers,
                params={"query": kw, "orientation": "portrait", "per_page": 8, "size": "medium"},
                timeout=12,
            )
            resp.raise_for_status()
            payload = resp.json()
        except Exception as exc:
            logger.warning("Pexels search failed for '%s' (%s).", kw, type(exc).__name__)
            continue

        for vid in payload.get("videos") or []:
            raw_id = vid.get("id")
            if raw_id is None:
                continue
            clip_id = f"pexels:{raw_id}"
            if clip_id in used_ids:
                continue
            dur = float(vid.get("duration") or 0)
            if dur < MIN_CLIP_SEC:
                continue

            # Build metadata text from URL slug + tags/user/title for strict relevance check
            slug = urlparse(str(vid.get("url") or "")).path.replace("-", " ").replace("/", " ")
            tags_blob = " ".join(str(t) for t in (vid.get("tags") or []))
            meta_blob = f"{slug} {tags_blob}"
            matched, ratio = video_matches_keyword(kw, meta_blob)
            if not matched:
                continue

            dl_url = _pick_best_pexels_file(vid.get("video_files") or [])
            if not dl_url:
                continue

            logger.info(
                "Tier 2 Pexels match: clip=%s, keyword='%s' (score=%.2f, dur=%.0fs)",
                clip_id,
                kw,
                ratio,
                dur,
            )
            return {
                "provider": "pexels",
                "clip_id": clip_id,
                "download_url": dl_url,
                "matched_keyword": kw,
                "duration": dur,
            }
    return None


def _search_pixabay_clip(
    keywords: Sequence[str],
    used_ids: Set[str],
    api_key: str,
) -> Optional[Dict[str, Any]]:
    for kw in keywords:
        try:
            resp = requests.get(
                "https://pixabay.com/api/videos/",
                headers={"User-Agent": "OzUnpackedBrollFetcher/1.0"},
                params={"key": api_key, "q": kw, "per_page": 8, "safesearch": "true"},
                timeout=12,
            )
            resp.raise_for_status()
            payload = resp.json()
        except Exception as exc:
            # Never log exc message in case URL contains API key
            logger.warning("Pixabay search failed for '%s' (%s).", kw, type(exc).__name__)
            continue

        for hit in payload.get("hits") or []:
            raw_id = hit.get("id")
            if raw_id is None:
                continue
            clip_id = f"pixabay:{raw_id}"
            if clip_id in used_ids:
                continue
            dur = float(hit.get("duration") or 0)
            if dur < MIN_CLIP_SEC:
                continue

            tags_blob = str(hit.get("tags") or "")
            page_slug = urlparse(str(hit.get("pageURL") or "")).path.replace("-", " ").replace("/", " ")
            meta_blob = f"{tags_blob} {page_slug}"
            matched, ratio = video_matches_keyword(kw, meta_blob)
            if not matched:
                continue

            videos = hit.get("videos") or {}
            chosen_url = ""
            for quality_key in ("medium", "large", "small"):
                v_obj = videos.get(quality_key)
                if isinstance(v_obj, dict) and v_obj.get("url"):
                    chosen_url = str(v_obj["url"])
                    break
            if not chosen_url:
                continue

            logger.info(
                "Tier 2 Pixabay match: clip=%s, keyword='%s' (score=%.2f, dur=%.0fs)",
                clip_id,
                kw,
                ratio,
                dur,
            )
            return {
                "provider": "pixabay",
                "clip_id": clip_id,
                "download_url": chosen_url,
                "matched_keyword": kw,
                "duration": dur,
            }
    return None


# ---------- PUBLIC 3-TIER B-ROLL ORCHESTRATOR ----------

def fetch_broll_clip(
    keywords: Sequence[str],
    output_mp4_path: str | Path,
    *,
    direct_cc_video_url: Optional[str] = None,
    used_ids_path: str | Path = DEFAULT_USED_BROLL_FILE,
    persist_used: bool = True,
    clip_duration_sec: float = TARGET_CLIP_SEC,
) -> Dict[str, Any]:
    """
    Execute the strict 3-tier B-roll chain for the Reel body (after 0-4s article photo hook):
      - Tier 1: Open-License / Aus Gov direct CC BY / public-domain `.mp4` trimmed via FFmpeg.
      - Tier 2: Pexels / Pixabay search with strict keyword tag verification & 30-clip anti-repeat.
      - Tier 3: Ken Burns fallback on the real article photo (never inserts unrelated stock).
    """
    dest = Path(output_mp4_path)
    if dest.exists():
        try:
            dest.unlink()
        except OSError:
            pass

    clean_keywords = [str(k).strip() for k in (keywords or []) if str(k).strip()]

    # --- TIER 1: Direct Open-License / Aus Gov MP4 ---
    cc_src = str(direct_cc_video_url or "").strip()
    if cc_src:
        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                raw_local = Path(tmpdir) / "tier1_raw.mp4"
                if cc_src.startswith(("http://", "https://")):
                    _download_video_to_temp(cc_src, raw_local)
                elif Path(cc_src).is_file():
                    shutil.copy2(cc_src, raw_local)
                else:
                    raise FileNotFoundError("Tier 1 CC video path not found")

                trim_to_vertical_broll(raw_local, dest, clip_duration_sec=clip_duration_sec)
                logger.info("Tier 1 Open-License B-roll ready at %s.", dest)
                return {
                    "tier": 1,
                    "provider": "open_license",
                    "clip_id": None,
                    "video_path": str(dest),
                    "matched_keyword": clean_keywords[0] if clean_keywords else "open_license",
                }
        except Exception as exc:
            logger.warning("Tier 1 open-license B-roll skipped (%s); falling through to Tier 2.", type(exc).__name__)

    # --- TIER 2: Pexels / Pixabay Stock Video (strict keyword match + no-repeat last 30 IDs) ---
    pexels_key = os.getenv("PEXELS_API_KEY", "").strip()
    pixabay_key = os.getenv("PIXABAY_API_KEY", "").strip()

    if clean_keywords and (pexels_key or pixabay_key):
        used_set = set(load_used_broll_ids(used_ids_path))
        match: Optional[Dict[str, Any]] = None
        if pexels_key:
            match = _search_pexels_clip(clean_keywords, used_set, pexels_key)
        if match is None and pixabay_key:
            match = _search_pixabay_clip(clean_keywords, used_set, pixabay_key)

        if match is not None:
            try:
                with tempfile.TemporaryDirectory() as tmpdir:
                    raw_local = Path(tmpdir) / "tier2_raw.mp4"
                    _download_video_to_temp(match["download_url"], raw_local)
                    target_dur = min(MAX_CLIP_SEC, max(MIN_CLIP_SEC, min(float(match.get("duration") or clip_duration_sec), clip_duration_sec)))
                    trim_to_vertical_broll(raw_local, dest, clip_duration_sec=target_dur)
                if persist_used:
                    record_used_broll_id(match["clip_id"], filepath=used_ids_path)
                logger.info(
                    "Tier 2 Stock B-roll ready at %s (provider=%s, clip_id=%s).",
                    dest,
                    match["provider"],
                    match["clip_id"],
                )
                return {
                    "tier": 2,
                    "provider": match["provider"],
                    "clip_id": match["clip_id"],
                    "video_path": str(dest),
                    "matched_keyword": match["matched_keyword"],
                }
            except Exception as exc:
                logger.warning("Tier 2 B-roll download/trim failed (%s); falling back to Tier 3 Ken Burns.", type(exc).__name__)

    # --- TIER 3: Full-Bleed Ken Burns Fallback on Real Article Photo ---
    logger.info("Tier 3 B-roll active: continuing full-bleed Ken Burns motion on the real article photo.")
    return {
        "tier": 3,
        "provider": "ken_burns",
        "clip_id": None,
        "video_path": "",
        "matched_keyword": "",
    }
