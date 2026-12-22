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

import hashlib
import json
import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Set, Tuple
from urllib.parse import urlparse, urlunparse

import requests
from PIL import Image

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_ROTATION_STATE_FILE = BASE_DIR / "reel_rotation_state.json"
DEFAULT_USED_BROLL_FILE = BASE_DIR / "used_broll_ids.json"
DEFAULT_USED_ASSETS_HISTORY_FILE = BASE_DIR / "used_assets_history.json"
DEFAULT_ASSET_COOLDOWN_DAYS = 14
MAX_HISTORY_ENTRIES = 500
PHASH_HAMMING_THRESHOLD = 8
MIN_RELEVANCE_SCORE = 0.55
MAX_VERTICAL_ASPECT_RATIO = 0.72  # 9:16 = 0.5625; strictly rejects square (1.0) & landscape (>1.0)
MIN_VERTICAL_HEIGHT = 960
MIN_VERTICAL_WIDTH = 540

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


# ---------- CROSS-RUN DEDUPLICATION REGISTRY (ID + URL + PERCEPTUAL HASH + COOLDOWN) ----------

def canonicalize_asset_url(url: str) -> str:
    """Strip query strings/fragments so API keys or signed tokens are never stored."""
    raw = str(url or "").strip()
    if not raw:
        return ""
    try:
        parsed = urlparse(raw)
        return urlunparse((parsed.scheme.lower(), parsed.netloc.lower(), parsed.path, "", "", ""))
    except Exception:
        return raw.split("?", 1)[0].split("#", 1)[0]


def compute_image_dhash(img: Image.Image) -> str:
    """Compute a 64-bit difference hash (dHash) as a 16-char hex string."""
    try:
        gray = img.convert("L").resize((9, 8), Image.Resampling.LANCZOS)
        pixels = list(gray.getdata())
        bits = 0
        for row in range(8):
            row_start = row * 9
            for col in range(8):
                bits = (bits << 1) | (1 if pixels[row_start + col] > pixels[row_start + col + 1] else 0)
        return f"{bits:016x}"
    except Exception:
        return ""


def compute_video_dhash(video_path: Path) -> str:
    """Extract a representative frame via FFmpeg and compute its 64-bit dHash."""
    if not video_path.is_file():
        return ""
    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            frame_jpg = Path(tmpdir) / "frame.jpg"
            cmd = [
                _find_ffmpeg(),
                "-y",
                "-ss",
                "1.0",
                "-i",
                str(video_path),
                "-frames:v",
                "1",
                "-q:v",
                "4",
                str(frame_jpg),
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
            if proc.returncode != 0 or not frame_jpg.is_file():
                # Fallback to first frame if video is shorter or seek failed
                cmd[2:4] = ["-ss", "0.0"]
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
            if proc.returncode == 0 and frame_jpg.is_file():
                with Image.open(frame_jpg) as im:
                    return compute_image_dhash(im)
    except Exception:
        pass
    return ""


def hamming_distance_hex(hash_a: str, hash_b: str) -> int:
    """Return Hamming distance between two 64-bit hex perceptual hashes."""
    if not hash_a or not hash_b or len(hash_a) != len(hash_b):
        return 64
    try:
        xor_val = int(hash_a, 16) ^ int(hash_b, 16)
        return bin(xor_val).count("1")
    except ValueError:
        return 64


class AssetDedupRegistry:
    """
    Cross-run + intra-reel deduplication registry (`used_assets_history.json`) enforcing a
    cooldown window across clip IDs, canonical URLs, and 64-bit perceptual hashes (dHash).
    """

    def __init__(
        self,
        history_path: str | Path = DEFAULT_USED_ASSETS_HISTORY_FILE,
        legacy_ids_path: str | Path = DEFAULT_USED_BROLL_FILE,
        cooldown_days: Optional[int] = None,
    ) -> None:
        self.history_path = Path(history_path)
        self.legacy_ids_path = Path(legacy_ids_path)
        env_days = os.getenv("ASSET_COOLDOWN_DAYS", "").strip()
        if cooldown_days is not None:
            self.cooldown_days = max(1, int(cooldown_days))
        elif env_days.isdigit():
            self.cooldown_days = max(1, int(env_days))
        else:
            self.cooldown_days = DEFAULT_ASSET_COOLDOWN_DAYS

        self.entries: List[Dict[str, Any]] = []
        self.session_entries: List[Dict[str, Any]] = []
        self._load()

    def _load(self) -> None:
        loaded: List[Dict[str, Any]] = []
        if self.history_path.is_file():
            try:
                parsed = json.loads(self.history_path.read_text(encoding="utf-8"))
                raw_entries = parsed.get("entries") if isinstance(parsed, dict) else parsed
                if isinstance(raw_entries, list):
                    for item in raw_entries:
                        if isinstance(item, dict) and item.get("asset_id"):
                            loaded.append(item)
            except Exception:
                pass

        # Merge legacy used_broll_ids.json so historical IDs remain blocked during transition
        known_ids = {str(e.get("asset_id") or "") for e in loaded}
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        for legacy_id in load_used_broll_ids(self.legacy_ids_path):
            if legacy_id not in known_ids:
                loaded.append(
                    {
                        "asset_id": legacy_id,
                        "url": "",
                        "phash": "",
                        "provider": legacy_id.split(":", 1)[0] if ":" in legacy_id else "legacy",
                        "beat_role": "legacy",
                        "used_at": now_iso,
                    }
                )
                known_ids.add(legacy_id)

        self.entries = loaded[-MAX_HISTORY_ENTRIES:]

    def _active_entries(self) -> List[Dict[str, Any]]:
        cutoff = datetime.now(timezone.utc) - timedelta(days=self.cooldown_days)
        active: List[Dict[str, Any]] = []
        for item in self.entries:
            ts_raw = str(item.get("used_at") or "").strip()
            if not ts_raw:
                active.append(item)
                continue
            try:
                ts = datetime.strptime(ts_raw, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
                if ts >= cutoff:
                    active.append(item)
            except ValueError:
                active.append(item)
        return active + self.session_entries

    def is_duplicate(
        self,
        asset_id: str,
        url: str = "",
        phash: str = "",
    ) -> Tuple[bool, str]:
        clean_id = str(asset_id or "").strip()
        clean_url = canonicalize_asset_url(url)
        clean_phash = str(phash or "").strip().lower()

        for item in self._active_entries():
            if clean_id and str(item.get("asset_id") or "").strip() == clean_id:
                return True, f"duplicate_asset_id:{clean_id}"
            item_url = str(item.get("url") or "").strip()
            if clean_url and item_url and item_url == clean_url:
                return True, f"duplicate_asset_url:{clean_id}"
            item_phash = str(item.get("phash") or "").strip().lower()
            if clean_phash and item_phash:
                dist = hamming_distance_hex(clean_phash, item_phash)
                if dist <= PHASH_HAMMING_THRESHOLD:
                    return True, f"duplicate_phash_dist_{dist}:{item.get('asset_id')}"
        return False, ""

    def record(
        self,
        asset_id: str,
        url: str = "",
        phash: str = "",
        provider: str = "",
        beat_role: str = "",
        run_id: str = "",
    ) -> None:
        clean_id = str(asset_id or "").strip()
        if not clean_id:
            return
        entry = {
            "asset_id": clean_id,
            "url": canonicalize_asset_url(url),
            "phash": str(phash or "").strip().lower(),
            "provider": str(provider or "").strip(),
            "beat_role": str(beat_role or "").strip(),
            "run_id": str(run_id or os.getenv("GITHUB_RUN_ID", "")).strip(),
            "used_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
        self.session_entries.append(entry)

    def save(self) -> Path:
        merged = (self.entries + self.session_entries)[-MAX_HISTORY_ENTRIES:]
        self.entries = merged
        self.session_entries = []
        self.history_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "schema_version": 1,
            "cooldown_days": self.cooldown_days,
            "phash_hamming_threshold": PHASH_HAMMING_THRESHOLD,
            "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "entries": merged,
        }
        self.history_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        # Keep legacy used_broll_ids.json synced for backward compatibility
        for e in merged[-MAX_USED_BROLL_IDS:]:
            cid = str(e.get("asset_id") or "")
            if cid.startswith(("pexels:", "pixabay:")):
                record_used_broll_id(cid, filepath=self.legacy_ids_path)
        return self.history_path


def is_strict_vertical_9_16(width: int, height: int) -> Tuple[bool, str]:
    """
    Enforce strict 9:16 portrait orientation gate before assembly.
    Rejects landscape, square, and low-res video files.
    """
    w = int(width or 0)
    h = int(height or 0)
    if w <= 0 or h <= 0:
        return False, "missing_dimensions"
    if h <= w:
        return False, f"wrong_orientation_landscape_{w}x{h}"
    aspect = w / float(h)
    if aspect > MAX_VERTICAL_ASPECT_RATIO:
        return False, f"wrong_aspect_ratio_{aspect:.2f}_{w}x{h}"
    if w < MIN_VERTICAL_WIDTH or h < MIN_VERTICAL_HEIGHT:
        return False, f"low_resolution_{w}x{h}"
    return True, "9:16"


def score_clip_relevance(
    query: str,
    metadata_text: str,
    forbidden_keywords: Optional[Sequence[str]] = None,
    preferred_framing: str = "",
) -> Tuple[bool, float, str]:
    """
    Score semantic relevance of a candidate clip against a beat's concrete
    `visual_meaning_query` while strictly enforcing `forbidden_keywords`.
    Returns `(passed, score, reason)`.
    """
    meta_clean = re.sub(r"[^a-z0-9]+", " ", str(metadata_text or "").lower()).strip()
    if not meta_clean:
        return False, 0.0, "empty_metadata"

    meta_tokens = _tokenize_strict(meta_clean)

    # 1. Hard reject if any forbidden keyword matches
    for forb in (forbidden_keywords or []):
        f_clean = re.sub(r"[^a-z0-9]+", " ", str(forb or "").lower()).strip()
        if not f_clean:
            continue
        if f_clean in meta_clean:
            return False, 0.0, f"forbidden_keyword:{f_clean}"
        f_tokens = _tokenize_strict(f_clean)
        if f_tokens and f_tokens.issubset(meta_tokens):
            return False, 0.0, f"forbidden_tokens:{f_clean}"

    # 2. Stemmed overlap + phrase match against beat query
    q_clean = " ".join(str(query or "").lower().split())
    q_tokens = _tokenize_strict(q_clean)
    if not q_tokens:
        return False, 0.0, "empty_query"

    if q_clean in meta_clean:
        base_score = 1.0
        matched_count = len(q_tokens)
    else:
        matched = q_tokens & meta_tokens
        matched_count = len(matched)
        denom = float(min(len(q_tokens), 4))
        base_score = min(1.0, matched_count / denom)

    framing = str(preferred_framing or "").strip().lower()
    framing_bonus = 0.0
    if framing == "close-up" and any(t in meta_clean for t in ("close", "detail", "hand", "face", "macro")):
        framing_bonus = 0.05
    elif framing == "wide" and any(t in meta_clean for t in ("wide", "aerial", "street", "crowd", "building")):
        framing_bonus = 0.05
    elif framing == "motion" and any(t in meta_clean for t in ("walk", "drive", "moving", "traffic", "flow", "pan")):
        framing_bonus = 0.05

    score = round(min(1.0, base_score + framing_bonus), 3)
    min_tokens = 1 if len(q_tokens) == 1 else 2
    if matched_count < min_tokens or score < 0.50:
        return False, score, f"low_relevance_{score:.2f}"
    return True, score, "passed"


# ---------- USED B-ROLL ID TRACKING (LAST 30 CLIPS — LEGACY COMPAT) ----------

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
    Trim and transcode a source video into a crisp muted 1080x1920 30fps
    vertical H.264/yuv420p segment locked to the exact beat narration duration.
    """
    dur = max(1.5, min(20.0, float(clip_duration_sec)))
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

def _pick_best_pexels_file(video_files: Sequence[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Strictly select ONLY 9:16 portrait MP4 streams (rejecting landscape/square/low-res)."""
    candidates: List[Tuple[int, Dict[str, Any]]] = []
    for vf in video_files or []:
        if str(vf.get("file_type") or "").lower() != "video/mp4":
            continue
        link = str(vf.get("link") or "").strip()
        if not link:
            continue
        w = int(vf.get("width") or 0)
        h = int(vf.get("height") or 0)
        ok_orient, _ = is_strict_vertical_9_16(w, h)
        if not ok_orient:
            continue
        # Prefer crisp 1080x1920 portrait HD, avoiding massive 4K downloads
        size_penalty = abs(w - 1080)
        score = 3000 - size_penalty
        candidates.append((score, {"link": link, "width": w, "height": h}))
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0], reverse=True)
    return candidates[0][1]


def _search_pexels_clip(
    keywords: Sequence[str],
    used_ids: Set[str],
    api_key: str,
    *,
    required_duration_sec: float = MIN_CLIP_SEC,
    forbidden_keywords: Optional[Sequence[str]] = None,
    preferred_framing: str = "",
    dedup_registry: Optional[AssetDedupRegistry] = None,
) -> Optional[Dict[str, Any]]:
    headers = {"Authorization": api_key, "User-Agent": "OzUnpackedBrollFetcher/1.0"}
    min_dur = max(2.0, float(required_duration_sec))
    best_match: Optional[Dict[str, Any]] = None

    for kw in keywords:
        try:
            resp = requests.get(
                "https://api.pexels.com/videos/search",
                headers=headers,
                params={"query": kw, "orientation": "portrait", "per_page": 12, "size": "medium"},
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
            if dur < min_dur:
                continue

            picked = _pick_best_pexels_file(vid.get("video_files") or [])
            if not picked:
                continue

            if dedup_registry is not None:
                is_dup, _ = dedup_registry.is_duplicate(clip_id, url=picked["link"])
                if is_dup:
                    continue

            slug = urlparse(str(vid.get("url") or "")).path.replace("-", " ").replace("/", " ")
            tags_blob = " ".join(str(t) for t in (vid.get("tags") or []))
            meta_blob = f"{slug} {tags_blob}"
            passed, score, _ = score_clip_relevance(
                kw,
                meta_blob,
                forbidden_keywords=forbidden_keywords,
                preferred_framing=preferred_framing,
            )
            if not passed:
                continue

            cand = {
                "provider": "pexels",
                "clip_id": clip_id,
                "download_url": picked["link"],
                "width": picked["width"],
                "height": picked["height"],
                "orientation": "9:16",
                "matched_keyword": kw,
                "relevance_score": score,
                "duration": dur,
            }
            if best_match is None or score > float(best_match.get("relevance_score", 0.0)):
                best_match = cand
        if best_match is not None:
            logger.info(
                "Gated Pexels match: clip=%s, query='%s' (score=%.2f, dur=%.1fs, %dx%d)",
                best_match["clip_id"],
                best_match["matched_keyword"],
                best_match["relevance_score"],
                best_match["duration"],
                best_match["width"],
                best_match["height"],
            )
            return best_match
    return None


def _search_pixabay_clip(
    keywords: Sequence[str],
    used_ids: Set[str],
    api_key: str,
    *,
    required_duration_sec: float = MIN_CLIP_SEC,
    forbidden_keywords: Optional[Sequence[str]] = None,
    preferred_framing: str = "",
    dedup_registry: Optional[AssetDedupRegistry] = None,
) -> Optional[Dict[str, Any]]:
    min_dur = max(2.0, float(required_duration_sec))
    best_match: Optional[Dict[str, Any]] = None

    for kw in keywords:
        try:
            resp = requests.get(
                "https://pixabay.com/api/videos/",
                headers={"User-Agent": "OzUnpackedBrollFetcher/1.0"},
                params={"key": api_key, "q": kw, "per_page": 12, "safesearch": "true"},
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
            if dur < min_dur:
                continue

            videos = hit.get("videos") or {}
            chosen: Optional[Dict[str, Any]] = None
            for quality_key in ("medium", "large", "small"):
                v_obj = videos.get(quality_key)
                if not isinstance(v_obj, dict) or not v_obj.get("url"):
                    continue
                w = int(v_obj.get("width") or 0)
                h = int(v_obj.get("height") or 0)
                ok_orient, _ = is_strict_vertical_9_16(w, h)
                if ok_orient:
                    chosen = {"url": str(v_obj["url"]), "width": w, "height": h}
                    break
            if not chosen:
                continue

            if dedup_registry is not None:
                is_dup, _ = dedup_registry.is_duplicate(clip_id, url=chosen["url"])
                if is_dup:
                    continue

            tags_blob = str(hit.get("tags") or "")
            page_slug = urlparse(str(hit.get("pageURL") or "")).path.replace("-", " ").replace("/", " ")
            meta_blob = f"{tags_blob} {page_slug}"
            passed, score, _ = score_clip_relevance(
                kw,
                meta_blob,
                forbidden_keywords=forbidden_keywords,
                preferred_framing=preferred_framing,
            )
            if not passed:
                continue

            cand = {
                "provider": "pixabay",
                "clip_id": clip_id,
                "download_url": chosen["url"],
                "width": chosen["width"],
                "height": chosen["height"],
                "orientation": "9:16",
                "matched_keyword": kw,
                "relevance_score": score,
                "duration": dur,
            }
            if best_match is None or score > float(best_match.get("relevance_score", 0.0)):
                best_match = cand
        if best_match is not None:
            logger.info(
                "Gated Pixabay match: clip=%s, query='%s' (score=%.2f, dur=%.1fs, %dx%d)",
                best_match["clip_id"],
                best_match["matched_keyword"],
                best_match["relevance_score"],
                best_match["duration"],
                best_match["width"],
                best_match["height"],
            )
            return best_match
    return None


def _search_mock_catalog(
    query: str,
    catalog: Sequence[Dict[str, Any]],
    *,
    required_duration_sec: float,
    forbidden_keywords: Optional[Sequence[str]] = None,
    preferred_framing: str = "",
    dedup_registry: Optional[AssetDedupRegistry] = None,
) -> Optional[Dict[str, Any]]:
    """
    Run the EXACT same strict pre-assembly gates (orientation, duration, dedup,
    forbidden keywords, relevance score) against an in-memory catalog during dry-run tests.
    """
    best: Optional[Dict[str, Any]] = None
    for item in catalog:
        clip_id = str(item.get("asset_id") or item.get("clip_id") or "").strip()
        if not clip_id:
            continue
        url = str(item.get("url") or "")
        phash = str(item.get("phash") or "")
        if dedup_registry is not None:
            is_dup, _ = dedup_registry.is_duplicate(clip_id, url=url, phash=phash)
            if is_dup:
                continue

        dur = float(item.get("duration_sec") or item.get("duration") or 0.0)
        if dur < float(required_duration_sec):
            continue

        ok_orient, _ = is_strict_vertical_9_16(int(item.get("width") or 0), int(item.get("height") or 0))
        if not ok_orient:
            continue

        meta_blob = f"{item.get('title', '')} {item.get('tags', '')} {item.get('slug', '')}"
        passed, score, _ = score_clip_relevance(
            query,
            meta_blob,
            forbidden_keywords=forbidden_keywords,
            preferred_framing=preferred_framing,
        )
        if not passed:
            continue

        cand = {
            "provider": str(item.get("provider") or "pexels"),
            "clip_id": clip_id,
            "download_url": url,
            "phash": phash,
            "width": int(item.get("width") or 1080),
            "height": int(item.get("height") or 1920),
            "orientation": "9:16",
            "matched_keyword": query,
            "relevance_score": score,
            "duration": dur,
            "mock_only": True,
        }
        if best is None or score > float(best["relevance_score"]):
            best = cand
    return best


def resolve_beat_media(
    beats: List[Dict[str, Any]],
    output_dir: str | Path,
    *,
    category: str = "AUSTRALIA",
    article_title: str = "",
    direct_cc_video_url: str = "",
    article_photo_rel: str = "",
    dedup_registry: Optional[AssetDedupRegistry] = None,
    persist_state: bool = True,
    skip_broll: bool = False,
    refine_query_fn: Optional[Callable[..., Dict[str, Any]]] = None,
    mock_catalog: Optional[Sequence[Dict[str, Any]]] = None,
    require_video_all_body_beats: bool = False,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Resolve unique, strictly-gated 9:16 vertical media per beat — killing repetitive
    single-clip loops and silent generic fallbacks:
      1. Search Pexels/Pixabay (or mock catalog) using THIS beat's `visual_meaning_query`,
         `forbidden_keywords`, `preferred_framing`, exact `duration_sec`, and cross-run dedup.
      2. On miss, re-query Gemini via `refine_query_fn` for a concrete alternative query
         and re-run the exact same strict gating.
      3. On second miss, NEVER insert a tiny recycled template clip — merge visual coverage
         into an adjacent validated beat (or use real article photo on Hook beat 0 only).
    Returns `(updated_beats, beat_manifest_entries)`.
    """
    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    registry = dedup_registry or AssetDedupRegistry()
    pexels_key = os.getenv("PEXELS_API_KEY", "").strip()
    pixabay_key = os.getenv("PIXABAY_API_KEY", "").strip()
    used_ids: Set[str] = {str(e.get("asset_id") or "") for e in registry._active_entries()}

    manifest_entries: List[Dict[str, Any]] = []
    updated_beats: List[Dict[str, Any]] = []

    def _search_once(
        query: str,
        req_dur: float,
        forb: Sequence[str],
        framing: str,
    ) -> Optional[Dict[str, Any]]:
        if not query or skip_broll:
            return None
        if mock_catalog is not None:
            return _search_mock_catalog(
                query,
                mock_catalog,
                required_duration_sec=req_dur,
                forbidden_keywords=forb,
                preferred_framing=framing,
                dedup_registry=registry,
            )
        match = None
        if pexels_key:
            match = _search_pexels_clip(
                [query],
                used_ids,
                pexels_key,
                required_duration_sec=req_dur,
                forbidden_keywords=forb,
                preferred_framing=framing,
                dedup_registry=registry,
            )
        if match is None and pixabay_key:
            match = _search_pixabay_clip(
                [query],
                used_ids,
                pixabay_key,
                required_duration_sec=req_dur,
                forbidden_keywords=forb,
                preferred_framing=framing,
                dedup_registry=registry,
            )
        return match

    for idx, beat in enumerate(beats):
        beat_copy = dict(beat)
        module = str(beat_copy.get("visual_module") or "")
        beat_role = str(beat_copy.get("beat_role") or ("Hook" if idx == 0 else f"Core Fact {idx}"))
        narration = str(beat_copy.get("narration_text") or beat_copy.get("voiceover_text") or "")
        query = str(beat_copy.get("visual_meaning_query") or "").strip()
        framing = str(beat_copy.get("preferred_framing") or "motion").strip()
        forbidden = list(beat_copy.get("forbidden_keywords") or [])
        req_dur = round(
            float(
                beat_copy.get("clip_trim_duration_sec")
                or beat_copy.get("duration_sec")
                or beat_copy.get("target_duration_sec")
                or 6.0
            ),
            2,
        )

        is_outro = module == "StampOutro" or beat_role.lower().startswith("payoff")
        needs_video_media = (
            not is_outro
            and (require_video_all_body_beats or module == "MediaKenBurns")
        )

        if not needs_video_media:
            beat_copy["brollFile"] = ""
            beat_copy["asset_id"] = f"module:{module}"
            beat_copy["asset_source"] = "native_infographic"
            beat_copy["relevance_score"] = 1.0
            beat_copy["fallback_used"] = False
            beat_copy["fallback_reason"] = ""
            updated_beats.append(beat_copy)
            manifest_entries.append(
                {
                    "beat_index": idx,
                    "beat_role": beat_role,
                    "narration_text": narration,
                    "visual_meaning_query": query,
                    "preferred_framing": f"9:16 vertical {framing}",
                    "forbidden_keywords": forbidden,
                    "clip_trim_duration_sec": req_dur,
                    "asset_id": f"module:{module}",
                    "asset_source": "native_infographic",
                    "asset_orientation": "9:16",
                    "relevance_score": 1.0,
                    "fallback_used": False,
                    "fallback_reason": "",
                    "broll_file": "",
                }
            )
            continue

        chosen: Optional[Dict[str, Any]] = None
        fallback_used = False
        fallback_reason = ""
        effective_query = query

        # Attempt 1: Primary beat semantic query
        chosen = _search_once(effective_query, req_dur, forbidden, framing)

        # Attempt 2: Refined Gemini fallback prompt (never generic buzzwords)
        if chosen is None and refine_query_fn is not None and not skip_broll:
            refined = refine_query_fn(
                narration_text=narration,
                failed_query=query,
                forbidden_keywords=forbidden,
                category=category,
                article_title=article_title,
            )
            alt_query = str(refined.get("visual_meaning_query") or "").strip()
            alt_forb = list(refined.get("forbidden_keywords") or forbidden)
            alt_framing = str(refined.get("preferred_framing") or framing)
            if alt_query and alt_query.lower() != query.lower():
                chosen = _search_once(alt_query, req_dur, alt_forb, alt_framing)
                if chosen is not None:
                    effective_query = alt_query
                    fallback_used = True
                    fallback_reason = f"refined_query:{refined.get('refined_by', 'gemini')}"

        beat_mp4_rel = ""
        asset_id = ""
        asset_source = ""
        rel_score = 0.0
        phash = ""

        if chosen is not None:
            if chosen.get("mock_only"):
                phash = str(chosen.get("phash") or "")
                asset_id = str(chosen["clip_id"])
                asset_source = str(chosen["provider"])
                rel_score = float(chosen["relevance_score"])
                beat_mp4_rel = f"media/beat_{idx}_broll.mp4"
                registry.record(
                    asset_id=asset_id,
                    url=str(chosen.get("download_url") or ""),
                    phash=phash,
                    provider=asset_source,
                    beat_role=beat_role,
                )
                used_ids.add(asset_id)
            else:
                beat_mp4_path = out_dir / f"beat_{idx}_broll.mp4"
                try:
                    with tempfile.TemporaryDirectory() as tmpdir:
                        raw_local = Path(tmpdir) / f"beat_{idx}_raw.mp4"
                        _download_video_to_temp(chosen["download_url"], raw_local)
                        phash = compute_video_dhash(raw_local)
                        is_phash_dup, dup_reason = registry.is_duplicate(
                            chosen["clip_id"],
                            url=chosen["download_url"],
                            phash=phash,
                        )
                        if is_phash_dup:
                            raise RuntimeError(f"Rejected perceptual duplicate ({dup_reason}).")
                        trim_to_vertical_broll(raw_local, beat_mp4_path, clip_duration_sec=req_dur)
                    beat_mp4_rel = f"media/beat_{idx}_broll.mp4"
                    asset_id = str(chosen["clip_id"])
                    asset_source = str(chosen["provider"])
                    rel_score = float(chosen["relevance_score"])
                    registry.record(
                        asset_id=asset_id,
                        url=str(chosen.get("download_url") or ""),
                        phash=phash,
                        provider=asset_source,
                        beat_role=beat_role,
                    )
                    used_ids.add(asset_id)
                except Exception as exc:
                    logger.warning("Beat %d gated B-roll download/trim rejected (%s).", idx, type(exc).__name__)
                    chosen = None

        # Attempt 3: Hook beat 0 may use validated real article photo if no vertical video matched
        if chosen is None and idx == 0 and article_photo_rel:
            asset_id = f"article_photo:{hashlib.sha1(article_title.encode('utf-8')).hexdigest()[:10]}"
            asset_source = "article_photo"
            rel_score = 0.85
            fallback_used = True
            fallback_reason = "article_reference_photo_on_hook"
            beat_mp4_rel = ""

        beat_copy["brollFile"] = beat_mp4_rel
        beat_copy["visual_meaning_query"] = effective_query
        beat_copy["asset_id"] = asset_id
        beat_copy["asset_source"] = asset_source
        beat_copy["relevance_score"] = round(rel_score, 3)
        beat_copy["fallback_used"] = fallback_used
        beat_copy["fallback_reason"] = fallback_reason
        updated_beats.append(beat_copy)
        manifest_entries.append(
            {
                "beat_index": idx,
                "beat_role": beat_role,
                "narration_text": narration,
                "visual_meaning_query": effective_query,
                "preferred_framing": f"9:16 vertical {framing}",
                "forbidden_keywords": forbidden,
                "clip_trim_duration_sec": req_dur,
                "asset_id": asset_id,
                "asset_source": asset_source,
                "asset_orientation": "9:16",
                "relevance_score": round(rel_score, 3),
                "fallback_used": fallback_used,
                "fallback_reason": fallback_reason,
                "broll_file": beat_mp4_rel,
            }
        )

    # Attempt 4: Any unresolved media beat merges into an adjacent validated beat
    # (NEVER inserts a tiny recycled template clip!)
    for idx, entry in enumerate(manifest_entries):
        if entry["asset_id"]:
            continue
        donor_idx: Optional[int] = None
        for offset in (-1, 1, -2, 2):
            cand_i = idx + offset
            if 0 <= cand_i < len(manifest_entries) and manifest_entries[cand_i]["broll_file"]:
                donor_idx = cand_i
                break
        if donor_idx is not None:
            donor = manifest_entries[donor_idx]
            entry["asset_id"] = donor["asset_id"]
            entry["asset_source"] = f"merged_with_beat_{donor_idx}"
            entry["broll_file"] = donor["broll_file"]
            entry["relevance_score"] = donor["relevance_score"]
            entry["fallback_used"] = True
            entry["fallback_reason"] = f"merged_into_adjacent_beat_{donor_idx}_no_gated_clip"
            updated_beats[idx]["brollFile"] = donor["broll_file"]
            updated_beats[idx]["asset_id"] = donor["asset_id"]
            updated_beats[idx]["asset_source"] = entry["asset_source"]
            updated_beats[idx]["fallback_used"] = True
            updated_beats[idx]["fallback_reason"] = entry["fallback_reason"]
        else:
            # No validated video anywhere in reel -> switch cleanly to native kinetic infographic module
            entry["asset_id"] = "module:CardFanDeck"
            entry["asset_source"] = "native_infographic"
            entry["relevance_score"] = 0.0
            entry["fallback_used"] = True
            entry["fallback_reason"] = "upgraded_to_native_infographic_no_gated_stock"
            updated_beats[idx]["visual_module"] = "CardFanDeck"
            updated_beats[idx]["asset_id"] = entry["asset_id"]
            updated_beats[idx]["asset_source"] = entry["asset_source"]
            updated_beats[idx]["fallback_used"] = True
            updated_beats[idx]["fallback_reason"] = entry["fallback_reason"]

    if persist_state:
        registry.save()

    return updated_beats, manifest_entries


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
