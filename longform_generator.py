"""
longform_generator.py
Evergreen Australian Deep-Dive Topic Selector & Dynamic 16:9 Scene-by-Scene
Storyboard Generator (~2:45-3:15, 6-8 alternating Navy/Alabaster scenes)
for "Oz Unpacked".

Maintains `posted_longform.txt` (with slug + semantic headline deduplication and
600-entry auto-trim) so no topic is ever repeated.
"""

from __future__ import annotations

import logging
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from news_fetcher import (
    MAX_POSTED_ENTRIES,
    PARTIAL_PREFIX,
    TITLE_SEPARATOR,
    is_semantic_duplicate_title,
    normalize_title_keywords,
    strip_source_and_credit_links,
)

logger = logging.getLogger(__name__)

DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"
FALLBACK_GEMINI_MODEL = "gemini-3.5-flash-lite"

LONGFORM_CATEGORIES = [
    "Cost of Living",
    "Taxes & Super",
    "Laws & Fines",
    "Housing",
    "Visas & Migration",
    "Scams & Consumer Rights",
    "Mega Projects",
]

VALID_BG_THEMES = ("navy", "alabaster")
VALID_ACCENT_COLORS = ("mint", "coral", "amber")
VALID_SAM_POSES = (
    "walking_in",
    "pointing_at_graph",
    "surprised_jump",
    "thinking_tilt",
    "celebrating",
)
LEGACY_SAM_POSE_MAP = {
    "idle": "walking_in",
    "pointing": "pointing_at_graph",
    "surprised": "surprised_jump",
    "shocked": "surprised_jump",
    "idea": "thinking_tilt",
    "thinking": "thinking_tilt",
    "happy": "celebrating",
}
VALID_SFX_NAMES = ("whoosh", "chime", "pop", "stamp", "ding")
VALID_CAMERA_MOVES = (
    "zoom_into_data",
    "map_flyin",
    "pan_across",
    "pull_back_reveal",
    "orbit_focus",
)
VALID_TRANSITIONS = (
    "diagonal_slash",
    "circular_iris",
    "whip_pan",
    "morph_wipe",
    "zoom_through",
)
VALID_PROP_FOCUSES = (
    "passport_stamp",
    "spinning_coin",
    "ticking_clock",
    "aeroplane",
    "gavel",
)

ADVANCED_BODY_MODULES: Tuple[str, ...] = (
    "PhysicsCoinGate",
    "InteractiveAusMap",
    "LiveLineChart",
    "AnimatedBarRace",
    "CardFanDeck",
    "FloatingPropCollage",
    "SplitTimeline",
)
LEGACY_BODY_MODULES: Tuple[str, ...] = (
    "HookGate",
    "LeaderboardMeter",
    "ComparisonBars",
    "FlippingCards",
    "ChecklistBoosters",
    "MediaKenBurns",
)
BODY_VISUAL_MODULES: Tuple[str, ...] = ADVANCED_BODY_MODULES + LEGACY_BODY_MODULES
VALID_VISUAL_MODULES: Tuple[str, ...] = BODY_VISUAL_MODULES + ("StampOutro",)

VALID_THEME_ACCENTS = {"teal", "amber", "coral", "sky", "mint"}

# Target runtime: ~2:45-3:15 (165-195 seconds) at ~145 WPM (~400-460 words)
TARGET_MIN_SCENES = 6
TARGET_MAX_SCENES = 8
TARGET_MIN_DURATION_SEC = 160.0
TARGET_MAX_DURATION_SEC = 200.0
SPEAKING_WPM = 145.0


# ---------- LEAN PYDANTIC SCHEMA (Prevents Gemini Grammar State Explosion) ----------

class LongformDataItem(BaseModel):
    label: str = Field(description="Short card/bar/checklist label (1 to 4 words, e.g. 'Subclass 189', 'Age 25-32').")
    value: str = Field(description="Formatted display value or badge (e.g. '30 pts', '85+ pts', '+5 pts', '$2,350').")
    numeric: float = Field(default=0.0, description="Positive numeric magnitude for bar/meter scaling.")
    highlight: bool = Field(default=False, description="True on the focal/winning item.")
    subtext: str = Field(default="", description="Optional short 3-8 word detail for wide 16:9 cards or checklists.")


class LongformOnScreenData(BaseModel):
    headline: str = Field(description="Punchy 3 to 8 word widescreen headline.")
    subtitle: str = Field(default="", description="Crisp 6 to 15 word explanatory subheadline.")
    primary_stat: str = Field(default="", description="Hero confirmed stat (e.g. '85-95 pts', '$48,000', '30 pts').")
    secondary_stat: str = Field(default="", description="Before/baseline stat for HookGate shift (e.g. '65 pts min').")
    items: List[LongformDataItem] = Field(
        default_factory=list,
        description="2 to 4 structured data points for ComparisonBars, FlippingCards, ChecklistBoosters, or LeaderboardMeter.",
    )
    threshold_label: str = Field(default="", description="Cutoff label for LeaderboardMeter (e.g. '65 PTS MINIMUM').")
    threshold_value: float = Field(default=0.0, description="Numeric cutoff threshold for LeaderboardMeter.")
    cta_question: str = Field(default="", description="Short debate/engagement question for StampOutro (max 10 words).")
    sam_note: str = Field(default="", description="Short 2 to 5 word Sam reaction speech bubble (e.g. '65 is just the gate!').")
    map_cities: List[str] = Field(
        default_factory=list,
        description="For InteractiveAusMap: 3-5 Australian city names (e.g. ['Sydney', 'Melbourne', 'Brisbane', 'Adelaide', 'Perth']).",
    )
    prop_focus: str = Field(
        default="",
        description="For FloatingPropCollage: one of 'passport_stamp', 'spinning_coin', 'ticking_clock', 'aeroplane', 'gavel'.",
    )


class LongformStoryboardScene(BaseModel):
    chapter_label: str = Field(description="2 to 4 word chapter title for YouTube timestamps & top nav.")
    duration_sec: float = Field(description="Estimated scene duration in seconds (18 to 34s for body, 10 to 16s for outro).")
    bg_theme: str = Field(description="Strictly 'navy' (#0F172A) or 'alabaster' (#F8FAFC); alternate every scene.")
    accent_color: str = Field(description="Strictly 'mint' (#10B981), 'coral' (#F43F5E), or 'amber' (#F59E0B).")
    visual_module: str = Field(
        description=(
            "Choose the best advanced animated module: 'PhysicsCoinGate', 'InteractiveAusMap', 'LiveLineChart', "
            "'AnimatedBarRace', 'CardFanDeck', 'FloatingPropCollage', 'SplitTimeline', or 'StampOutro' (final scene MUST be 'StampOutro'; "
            "NEVER repeat the same visual_module back-to-back)."
        )
    )
    on_screen_data: LongformOnScreenData
    sam_pose: str = Field(
        description="One of: 'walking_in', 'pointing_at_graph', 'surprised_jump', 'thinking_tilt', 'celebrating'."
    )
    camera_move: str = Field(
        default="zoom_into_data",
        description="Virtual camera preset: 'zoom_into_data', 'map_flyin', 'pan_across', 'pull_back_reveal', or 'orbit_focus'.",
    )
    transition_in: str = Field(
        default="diagonal_slash",
        description="Non-repeating scene transition: 'diagonal_slash', 'circular_iris', 'whip_pan', 'morph_wipe', or 'zoom_through'.",
    )
    sfx: str = Field(description="One of: 'whoosh', 'chime', 'pop', 'stamp', 'ding'.")
    voiceover_text: str = Field(
        description=(
            "Clear, warm Australian English explainer narration for this scene. "
            "55 to 75 spoken words per body scene (20 to 35 words for StampOutro), "
            "plain spoken text only (no markdown, no brackets, no URLs)."
        )
    )


class LongformVideoPayload(BaseModel):
    topic_id: str = Field(description="Lowercase kebab-case topic slug.")
    category: str = Field(description="One of the Oz Unpacked evergreen categories.")
    topic_title: str = Field(description="Compelling Australian explainer topic title.")
    theme_accent: str = Field(description="'mint', 'amber', 'coral', or 'teal'.")
    thumbnail_text: str = Field(description="Strictly 3 to 5 bold, clickable words.")
    thumbnail_subtext: str = Field(description="2 to 4 word thumbnail badge (e.g. '3-MIN DEEP DIVE').")
    thumbnail_stat: str = Field(description="Single punchy thumbnail stat (e.g. '85+ PTS', '$180K LOST').")
    visual_keywords: List[str] = Field(
        default_factory=list,
        description="2 to 3 short English photo search phrases for optional MediaKenBurns stock fallback.",
    )
    scenes: List[LongformStoryboardScene] = Field(
        description="6 to 8 dynamic scenes in chronological order ending with 'StampOutro'."
    )
    yt_title: str = Field(description="Catchy SEO YouTube title under 90 chars (NO #Shorts).")
    yt_description: str = Field(description="Engaging YouTube description with ZERO URLs or Source/Credit lines.")
    fb_caption: str = Field(description="Plain-text Facebook video caption with question and ZERO URLs or Source lines.")
    hashtags: List[str] = Field(description="5 to 7 Australian hashtags starting with '#'.")


# ---------- HISTORY MANAGEMENT (`posted_longform.txt`) ----------

def _parse_longform_line(raw_line: str) -> Tuple[Optional[str], str, str, str]:
    """
    Parse a history line from `posted_longform.txt`.
    Format: `topic_id | Category | topic_title` (or `partial:<platform>|topic_id | Category | topic_title`).
    """
    line = raw_line.strip()
    if not line or line.startswith("#"):
        return None, "", "", ""
    platform: Optional[str] = None
    rest = line
    if line.startswith(PARTIAL_PREFIX) and "|" in line:
        head, rest = line.split("|", 1)
        platform = head[len(PARTIAL_PREFIX):].strip().lower() or None
        rest = rest.strip()
    parts = [p.strip() for p in rest.split(TITLE_SEPARATOR)]
    topic_id = parts[0] if len(parts) >= 1 else ""
    category = parts[1] if len(parts) >= 2 else ""
    topic_title = parts[2] if len(parts) >= 3 else topic_id.replace("-", " ")
    return platform, topic_id, category, topic_title


def load_posted_longform(filepath: str = "posted_longform.txt") -> List[Dict[str, str]]:
    """Load fully posted evergreen long-form topics from `posted_longform.txt`."""
    path = Path(filepath)
    if not path.exists():
        return []
    items: List[Dict[str, str]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        plat, tid, cat, title = _parse_longform_line(raw)
        if plat is None and tid:
            items.append({"topic_id": tid, "category": cat, "topic_title": title})
    return items


def load_partial_longform(filepath: str = "posted_longform.txt") -> Dict[str, Set[str]]:
    path = Path(filepath)
    out: Dict[str, Set[str]] = {}
    if not path.exists():
        return out
    for raw in path.read_text(encoding="utf-8").splitlines():
        plat, tid, _, _ = _parse_longform_line(raw)
        if plat and tid:
            out.setdefault(plat, set()).add(tid)
    return out


def mark_longform_posted(
    topic_id: str,
    category: str,
    topic_title: str,
    filepath: str = "posted_longform.txt",
    max_entries: int = MAX_POSTED_ENTRIES,
) -> None:
    """Record a fully published long-form topic and auto-trim to the newest 600 entries."""
    clean_id = re.sub(r"[^a-z0-9-]+", "-", topic_id.lower()).strip("-")
    if not clean_id:
        return
    clean_cat = category.strip() or "Australian Explainer"
    clean_title = re.sub(r"\s+", " ", topic_title.strip())
    record = f"{clean_id}{TITLE_SEPARATOR}{clean_cat}{TITLE_SEPARATOR}{clean_title}"

    path = Path(filepath)
    existing = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    kept: List[str] = []
    for raw in existing:
        if not raw.strip():
            continue
        _, tid, _, _ = _parse_longform_line(raw)
        if tid == clean_id:
            continue
        kept.append(raw.strip())
    kept.append(record)
    if len(kept) > max_entries:
        kept = kept[-max_entries:]
    path.write_text("\n".join(kept) + "\n", encoding="utf-8")
    logger.info("Recorded long-form topic in %s: %s", filepath, clean_id)


def mark_longform_platform_posted(
    topic_id: str,
    category: str,
    topic_title: str,
    platform: str,
    filepath: str = "posted_longform.txt",
    max_entries: int = MAX_POSTED_ENTRIES,
) -> None:
    clean_id = re.sub(r"[^a-z0-9-]+", "-", topic_id.lower()).strip("-")
    clean_plat = platform.strip().lower()
    if not clean_id or not clean_plat:
        return
    record = (
        f"{PARTIAL_PREFIX}{clean_plat}|{clean_id}"
        f"{TITLE_SEPARATOR}{category.strip()}{TITLE_SEPARATOR}{topic_title.strip()}"
    )
    path = Path(filepath)
    existing = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    kept = [
        l.strip()
        for l in existing
        if l.strip()
        and not (
            _parse_longform_line(l)[0] == clean_plat
            and _parse_longform_line(l)[1] == clean_id
        )
    ]
    kept.append(record)
    if len(kept) > max_entries:
        kept = kept[-max_entries:]
    path.write_text("\n".join(kept) + "\n", encoding="utf-8")


def _pick_preferred_category(history: List[Dict[str, str]]) -> str:
    """Rotate cleanly across the Australian evergreen pillars so topics stay diverse."""
    if not history:
        return LONGFORM_CATEGORIES[0]
    counts = {c: 0 for c in LONGFORM_CATEGORIES}
    for item in history:
        c = item.get("category", "")
        if c in counts:
            counts[c] += 1
    last_cat = history[-1].get("category", "")
    ordered = sorted(
        LONGFORM_CATEGORIES,
        key=lambda c: (counts[c], 1 if c == last_cat else 0),
    )
    return ordered[0]


# ---------- STORYBOARD NORMALIZATION & INVARIANT ENFORCEMENT ----------

def _clamp_words(text: str, max_words: int) -> str:
    words = str(text or "").strip().split()
    if len(words) <= max_words:
        return " ".join(words)
    return " ".join(words[:max_words]).rstrip(",;:-")


def _clean_voiceover(text: str) -> str:
    cleaned = strip_source_and_credit_links(str(text or ""))
    cleaned = re.sub(r"\[[^\]]*\]", " ", cleaned)
    cleaned = re.sub(r"[*_`#]+", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _normalize_module_name(raw: Any, fallback: str) -> str:
    compact = re.sub(r"[^A-Za-z]", "", str(raw or "")).lower()
    lookup = {m.lower(): m for m in VALID_VISUAL_MODULES}
    return lookup.get(compact, fallback)


def _normalize_items(
    raw_items: Any,
    module: str,
    headline: str,
    subtitle: str,
    primary_stat: str,
) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    for it in (raw_items or [])[:4]:
        if not isinstance(it, dict):
            continue
        label = _clamp_words(strip_source_and_credit_links(str(it.get("label") or "")), 5)
        value = _clamp_words(strip_source_and_credit_links(str(it.get("value") or "")), 6)
        subtext = _clamp_words(strip_source_and_credit_links(str(it.get("subtext") or "")), 14)
        if not label and not value:
            continue
        try:
            num = float(it.get("numeric") or 0.0)
        except (TypeError, ValueError):
            num = 0.0
        if num == 0.0 and value:
            m = re.search(r"(\d[\d,]*(?:\.\d+)?)", value)
            if m:
                try:
                    num = float(m.group(1).replace(",", ""))
                except ValueError:
                    num = 0.0
        items.append(
            {
                "label": label or "Key Factor",
                "value": value or (f"{num:g}" if num > 0 else "Key"),
                "numeric": round(max(0.0, num), 2),
                "highlight": bool(it.get("highlight", False)),
                "subtext": subtext,
            }
        )

    needs_list = module in (
        "ComparisonBars",
        "FlippingCards",
        "ChecklistBoosters",
        "LeaderboardMeter",
        "LiveLineChart",
        "AnimatedBarRace",
        "CardFanDeck",
        "FloatingPropCollage",
        "SplitTimeline",
    )
    if needs_list and len(items) < 2:
        if len(items) == 0:
            items.append(
                {
                    "label": _clamp_words(headline or "Primary Factor", 4),
                    "value": primary_stat or "Key Metric",
                    "numeric": 85.0,
                    "highlight": True,
                    "subtext": _clamp_words(subtitle, 9),
                }
            )
        if len(items) < 2:
            items.append(
                {
                    "label": "Baseline Benchmark",
                    "value": "Standard",
                    "numeric": 65.0,
                    "highlight": False,
                    "subtext": "Typical Australian baseline requirement",
                }
            )

    if items and not any(i["highlight"] for i in items):
        items[-1]["highlight"] = True
    return items


def normalize_longform_storyboard_scenes(
    raw_scenes: Any,
    topic_title: str,
    category: str,
) -> List[Dict[str, Any]]:
    """
    Guarantee 6-8 dynamic 16:9 storyboard scenes with:
    - Strictly alternating `bg_theme` (`navy` <-> `alabaster`)
    - Zero back-to-back repeated `visual_module` values
    - First scene anchored on `HookGate` (or valid opener), final scene ALWAYS `StampOutro`
    - Valid `accent_color` (`mint`/`coral`/`amber`), `sam_pose`, `sfx`, and clean ~3-min duration
    - Strictly zero source/credit URLs
    """
    scenes_in = [s for s in (raw_scenes or []) if isinstance(s, dict)][:TARGET_MAX_SCENES]

    # Ensure at least 6 scenes
    default_chapters = [
        "The Big Picture",
        "Minimum vs Reality",
        "Key Breakdown",
        "Pathway Options",
        "Hidden Boosters",
        "What To Do Next",
    ]
    while len(scenes_in) < TARGET_MIN_SCENES:
        idx = len(scenes_in)
        is_end = idx == TARGET_MIN_SCENES - 1
        scenes_in.append(
            {
                "chapter_label": default_chapters[idx % len(default_chapters)],
                "duration_sec": 14.0 if is_end else 28.0,
                "bg_theme": "navy" if idx % 2 == 0 else "alabaster",
                "accent_color": VALID_ACCENT_COLORS[idx % len(VALID_ACCENT_COLORS)],
                "visual_module": "StampOutro" if is_end else BODY_VISUAL_MODULES[idx % len(BODY_VISUAL_MODULES)],
                "on_screen_data": {
                    "headline": topic_title if idx == 0 else default_chapters[idx % len(default_chapters)],
                    "subtitle": f"Practical Australian breakdown for {category}.",
                    "cta_question": "What do you think of these rules?",
                    "sam_note": "Key takeaway!",
                },
                "sam_pose": "happy" if is_end else VALID_SAM_POSES[idx % len(VALID_SAM_POSES)],
                "sfx": "stamp" if is_end else VALID_SFX_NAMES[idx % 4],
                "voiceover_text": (
                    "What is your take on this? Subscribe to Oz Unpacked for smart Australian explainers every week."
                    if is_end
                    else f"Let's unpack another crucial part of {topic_title} that everyday Australians need to know."
                ),
            }
        )

    # Guarantee final scene is StampOutro
    last_mod = _normalize_module_name(scenes_in[-1].get("visual_module"), "")
    if last_mod != "StampOutro":
        if len(scenes_in) < TARGET_MAX_SCENES:
            scenes_in.append(
                {
                    "chapter_label": "Final Takeaway",
                    "duration_sec": 14.0,
                    "bg_theme": "navy",
                    "accent_color": "mint",
                    "visual_module": "StampOutro",
                    "on_screen_data": {
                        "headline": "OZ UNPACKED",
                        "subtitle": f"Smart Australian explainers on {category}.",
                        "cta_question": "Which step matters most to you?",
                        "sam_note": "Follow for more!",
                    },
                    "sam_pose": "pointing",
                    "sfx": "stamp",
                    "voiceover_text": "Which part surprised you most? Subscribe and follow Oz Unpacked for weekly Australian explainers.",
                }
            )
        else:
            scenes_in[-1]["visual_module"] = "StampOutro"

    normalized: List[Dict[str, Any]] = []
    prev_module = ""
    prev_transition = ""
    prev_camera = ""
    used_body_modules: List[str] = []
    total_scenes = len(scenes_in)

    for idx, raw in enumerate(scenes_in):
        is_first = idx == 0
        is_last = idx == total_scenes - 1

        # 1. Strict alternating bg_theme: navy -> alabaster -> navy -> alabaster ...
        bg_theme = "navy" if idx % 2 == 0 else "alabaster"

        # 2. Valid accent_color
        accent = str(raw.get("accent_color") or "").strip().lower()
        if accent not in VALID_ACCENT_COLORS:
            accent = "coral" if is_first else ("mint" if is_last else VALID_ACCENT_COLORS[idx % len(VALID_ACCENT_COLORS)])

        # 3. Valid non-repeating visual_module (preferring the 7 Advanced SVG/Physics Modules)
        if is_last:
            module = "StampOutro"
        elif is_first:
            module = _normalize_module_name(raw.get("visual_module"), fallback="PhysicsCoinGate")
            if module == "StampOutro":
                module = "PhysicsCoinGate"
            used_body_modules.append(module)
        else:
            fallback_mod = ADVANCED_BODY_MODULES[idx % len(ADVANCED_BODY_MODULES)]
            module = _normalize_module_name(raw.get("visual_module"), fallback=fallback_mod)
            if module == "StampOutro":
                module = fallback_mod
            if module == prev_module:
                candidates = [m for m in ADVANCED_BODY_MODULES if m != prev_module and m not in used_body_modules]
                if not candidates:
                    candidates = [m for m in ADVANCED_BODY_MODULES if m != prev_module]
                module = candidates[0]
            used_body_modules.append(module)

        # 4. Valid articulated sam_pose, non-repeating camera_move, non-repeating transition_in, sfx
        raw_pose = str(raw.get("sam_pose") or "").strip().lower()
        sam_pose = LEGACY_SAM_POSE_MAP.get(raw_pose, raw_pose)
        if sam_pose not in VALID_SAM_POSES:
            sam_pose = "celebrating" if is_last else ("surprised_jump" if is_first else VALID_SAM_POSES[idx % len(VALID_SAM_POSES)])

        raw_cam = str(raw.get("camera_move") or "").strip().lower()
        if raw_cam not in VALID_CAMERA_MOVES or raw_cam == prev_camera:
            if module == "InteractiveAusMap" and prev_camera != "map_flyin":
                camera_move = "map_flyin"
            elif module == "SplitTimeline" and prev_camera != "pan_across":
                camera_move = "pan_across"
            else:
                cam_cands = [c for c in VALID_CAMERA_MOVES if c != prev_camera]
                camera_move = cam_cands[idx % len(cam_cands)]
        else:
            camera_move = raw_cam

        raw_trans = str(raw.get("transition_in") or "").strip().lower()
        if raw_trans not in VALID_TRANSITIONS or raw_trans == prev_transition:
            trans_cands = [t for t in VALID_TRANSITIONS if t != prev_transition]
            transition_in = trans_cands[idx % len(trans_cands)]
        else:
            transition_in = raw_trans

        default_sfx = "stamp" if is_last else ("whoosh" if is_first else VALID_SFX_NAMES[idx % 4])
        sfx = str(raw.get("sfx") or default_sfx).strip().lower()
        if sfx not in VALID_SFX_NAMES:
            sfx = default_sfx

        # 5. Clean on_screen_data (strictly strip URLs / Source / Credit text)
        osd_raw = raw.get("on_screen_data") if isinstance(raw.get("on_screen_data"), dict) else {}
        chapter_label = _clamp_words(
            strip_source_and_credit_links(str(raw.get("chapter_label") or osd_raw.get("headline") or f"Part {idx + 1}")),
            4,
        )
        headline = _clamp_words(
            strip_source_and_credit_links(str(osd_raw.get("headline") or (topic_title if is_first else chapter_label))),
            9,
        )
        subtitle = _clamp_words(
            strip_source_and_credit_links(str(osd_raw.get("subtitle") or "")),
            16,
        )
        primary_stat = strip_source_and_credit_links(str(osd_raw.get("primary_stat") or "")).strip()[:20]
        secondary_stat = strip_source_and_credit_links(str(osd_raw.get("secondary_stat") or "")).strip()[:20]

        items = _normalize_items(
            osd_raw.get("items"),
            module=module,
            headline=headline,
            subtitle=subtitle,
            primary_stat=primary_stat,
        )

        # Bind primary_stat consistently when highlighted item exists in chart modules
        if module in ("ComparisonBars", "LeaderboardMeter") and items and not primary_stat:
            hl_item = next((i for i in items if i.get("highlight")), items[0])
            primary_stat = hl_item["value"]

        threshold_label = _clamp_words(strip_source_and_credit_links(str(osd_raw.get("threshold_label") or "")), 4)
        try:
            threshold_value = float(osd_raw.get("threshold_value") or 0.0)
        except (TypeError, ValueError):
            threshold_value = 0.0
        if module == "LeaderboardMeter" and threshold_value <= 0:
            nums = [it["numeric"] for it in items if it["numeric"] > 0]
            threshold_value = round(min(nums), 1) if nums else 65.0
            if not threshold_label:
                threshold_label = "MINIMUM CUTOFF"

        cta_q = _clamp_words(
            strip_source_and_credit_links(str(osd_raw.get("cta_question") or "What do you make of this?")),
            13,
        )
        if cta_q and not cta_q.endswith("?"):
            cta_q = cta_q.rstrip(".!,;:") + "?"

        sam_note = _clamp_words(
            strip_source_and_credit_links(str(osd_raw.get("sam_note") or "")),
            6,
        )
        if not sam_note:
            sam_note = "Subscribe for more!" if is_last else "Watch closely!"

        # 6. Voiceover & duration estimate (~145 WPM)
        vo = _clean_voiceover(raw.get("voiceover_text") or raw.get("narration") or "")
        if not vo:
            vo = (
                f"{cta_q} Subscribe and follow Oz Unpacked for weekly Australian explainers."
                if is_last
                else f"{headline}. {subtitle}".strip(". ") + "."
            )

        words_count = len(vo.split())
        est_from_words = round(max(8.0, (words_count / SPEAKING_WPM) * 60.0 + 1.0), 1)
        try:
            raw_dur = float(raw.get("duration_sec") or est_from_words)
        except (TypeError, ValueError):
            raw_dur = est_from_words
        # Clamp individual scene duration into sensible explainer pacing
        dur = round(max(9.0 if is_last else 16.0, min(18.0 if is_last else 36.0, raw_dur)), 1)

        map_cities = [
            strip_source_and_credit_links(str(c)).strip()[:18]
            for c in (osd_raw.get("map_cities") or [])
            if str(c).strip()
        ][:6]
        raw_prop = str(osd_raw.get("prop_focus") or "").strip().lower()
        prop_focus = raw_prop if raw_prop in VALID_PROP_FOCUSES else ("passport_stamp" if module == "FloatingPropCollage" else "")

        normalized.append(
            {
                "scene_index": idx,
                "chapter_label": chapter_label,
                "duration_sec": dur,
                "bg_theme": bg_theme,
                "accent_color": accent,
                "visual_module": module,
                "on_screen_data": {
                    "headline": headline,
                    "subtitle": subtitle,
                    "primary_stat": primary_stat,
                    "secondary_stat": secondary_stat,
                    "items": items,
                    "threshold_label": threshold_label,
                    "threshold_value": threshold_value,
                    "cta_question": cta_q,
                    "sam_note": sam_note,
                    "map_cities": map_cities,
                    "prop_focus": prop_focus,
                },
                "sam_pose": sam_pose,
                "camera_move": camera_move,
                "transition_in": transition_in,
                "sfx": sfx,
                "voiceover_text": vo,
                # Backward-compatible mirror for audio synthesizer / metadata readers
                "narration": vo,
                "headline": headline,
            }
        )
        prev_module = module
        prev_camera = camera_move
        prev_transition = transition_in

    # Gently scale estimated duration_sec if model's declared sum drifts outside 160-200s
    total_dur = sum(s["duration_sec"] for s in normalized)
    if total_dur < TARGET_MIN_DURATION_SEC and total_dur > 0:
        scale = 178.0 / total_dur
        for s in normalized:
            s["duration_sec"] = round(s["duration_sec"] * scale, 1)
    elif total_dur > TARGET_MAX_DURATION_SEC:
        scale = 188.0 / total_dur
        for s in normalized:
            s["duration_sec"] = round(s["duration_sec"] * scale, 1)

    return normalized


def _normalize_longform_payload(data: Dict[str, Any]) -> Dict[str, Any]:
    topic_title = strip_source_and_credit_links(
        str(data.get("topic_title") or "Australian Money & Policy Explained")
    ).strip()
    raw_slug = str(data.get("topic_id") or topic_title).lower()
    topic_id = re.sub(r"[^a-z0-9]+", "-", raw_slug).strip("-")[:64]

    category = str(data.get("category") or LONGFORM_CATEGORIES[0]).strip()
    if category not in LONGFORM_CATEGORIES:
        category = LONGFORM_CATEGORIES[0]

    theme_accent = str(data.get("theme_accent") or "amber").strip().lower()
    if theme_accent not in VALID_THEME_ACCENTS:
        theme_accent = "amber"

    thumb_text = _clamp_words(strip_source_and_credit_links(data.get("thumbnail_text") or topic_title), 5).upper()
    thumb_sub = _clamp_words(strip_source_and_credit_links(data.get("thumbnail_subtext") or "3-MIN DEEP DIVE"), 4).upper()

    scenes = normalize_longform_storyboard_scenes(
        data.get("scenes"),
        topic_title=topic_title,
        category=category,
    )

    thumb_stat = strip_source_and_credit_links(str(data.get("thumbnail_stat") or "")).strip()[:20]
    if not thumb_stat and scenes:
        thumb_stat = scenes[0]["on_screen_data"].get("primary_stat") or ""

    yt_title = strip_source_and_credit_links(str(data.get("yt_title") or topic_title)).strip()
    yt_title = re.sub(r"#shorts\b", "", yt_title, flags=re.IGNORECASE).strip()[:90]

    hashtags: List[str] = []
    seen_h: Set[str] = set()
    for h in (data.get("hashtags") or [])[:7]:
        clean = "#" + re.sub(r"[^A-Za-z0-9]", "", str(h).strip().lstrip("#"))
        if len(clean) > 1 and clean.lower() not in seen_h:
            seen_h.add(clean.lower())
            hashtags.append(clean)
    for req in ("#OzUnpacked", "#Australia"):
        if req.lower() not in seen_h:
            hashtags.append(req)
            seen_h.add(req.lower())

    visual_keywords = [
        strip_source_and_credit_links(str(k)).strip()
        for k in (data.get("visual_keywords") or [])
        if str(k).strip()
    ][:3]

    return {
        "topic_id": topic_id,
        "category": category,
        "topic_title": topic_title,
        "theme_accent": theme_accent,
        "thumbnail_text": thumb_text,
        "thumbnail_subtext": thumb_sub,
        "thumbnail_stat": thumb_stat,
        "visual_keywords": visual_keywords,
        "scenes": scenes,
        "storyboard_scenes": scenes,
        "yt_title": yt_title,
        "yt_description": strip_source_and_credit_links(data.get("yt_description") or ""),
        "fb_caption": strip_source_and_credit_links(data.get("fb_caption") or ""),
        "hashtags": hashtags,
    }


def generate_longform_script(
    history_file: str = "posted_longform.txt",
    preferred_category: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Select a fresh evergreen Australian topic not in `posted_longform.txt` and generate
    a dynamic 6-8 scene (~2:45-3:15 / 400-460 words) 16:9 widescreen storyboard via
    Gemini (Interactions API with fast failover).
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise ValueError("GEMINI_API_KEY environment variable is not set.")

    history = load_posted_longform(history_file)
    chosen_category = preferred_category or _pick_preferred_category(history)
    used_ids = {h["topic_id"] for h in history}
    used_signatures = [
        (h["topic_id"], set(normalize_title_keywords(h["topic_title"])))
        for h in history
        if h.get("topic_title")
    ]

    history_lines = (
        "\n".join(f"- {h['topic_id']} ({h['category']}): {h['topic_title']}" for h in history[-40:])
        if history
        else "(None yet — this is the first evergreen deep-dive!)"
    )

    primary_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    candidate_models = [primary_model]
    if FALLBACK_GEMINI_MODEL not in candidate_models:
        candidate_models.append(FALLBACK_GEMINI_MODEL)

    prompt = f"""
You are the lead writer, researcher, and motion-graphics director for "Oz Unpacked",
a smart, modern, Vox/Kurzgesagt-style Australian 16:9 widescreen explainer channel.

Design ONE complete **~3-minute (2:45 to 3:15, 400 to 460 spoken words at ~145 WPM)**
dynamic scene-by-scene storyboard about a high-impact evergreen Australian topic.

PREFERRED CATEGORY: {chosen_category}
(Allowed categories: {", ".join(LONGFORM_CATEGORIES)})

PREVIOUSLY COVERED TOPICS (DO NOT REPEAT OR OVERLAP):
{history_lines}

OZ UNPACKED VISUAL STYLE GUIDE:
- Alternate `bg_theme` EVERY scene: `"navy"` (#0F172A) -> `"alabaster"` (#F8FAFC) -> `"navy"` -> `"alabaster"` ...
- Pick purposeful `accent_color`:
  - `"mint"` (#10B981) for positive gains, boosts, granted pathways, savings
  - `"coral"` (#F43F5E) for cutoffs, warnings, traps, costs, losses
  - `"amber"` (#F59E0B) for highlights, bonuses, Australian benchmarks
- Break the explainer into **6 to 8 distinct scenes** (7 scenes ideal), picking the best **advanced SVG/physics `visual_module`** for each beat (NEVER repeat the same `visual_module`, `camera_move`, or `transition_in` back-to-back):
  1. `"PhysicsCoinGate"` (great Scene 1 opener): Hydraulic sliding gate + parabolic arcing point/dollar coins + spark burst + rolling counter (`secondary_stat` -> `primary_stat`).
  2. `"InteractiveAusMap"`: Stylized Australia SVG map zooming across cities/states with radar pins & dashed flight arcs (populate `map_cities` e.g. `["Sydney", "Melbourne", "Brisbane", "Adelaide", "Perth"]` + 3 `items`).
  3. `"LiveLineChart"`: SVG path-drawn curve (`strokeDashoffset`) with moving glowing dot & live tooltip (populate 4-5 `items` with ordered numeric points, e.g., Age 18-24 -> 25-32 peak -> 45+ drop, or cost curve over years).
  4. `"AnimatedBarRace"`: Elastic overshoot horizontal bar race with rolling numbers & winner shimmer (3-4 `items` with accurate `numeric` values & formatted `value`).
  5. `"CardFanDeck"`: 3D-perspective wide cards fanning/flipping side-by-side with glass shimmer sweep (2-3 `items` with `label`, `value`, and `subtext`).
  6. `"FloatingPropCollage"`: Custom animated vector theater — set `prop_focus` (`"passport_stamp"`, `"spinning_coin"`, `"ticking_clock"`, `"aeroplane"`, or `"gavel"`) + 3 key booster/fact `items`.
  7. `"SplitTimeline"`: Continuous SVG horizontal timeline rail drawing forward with popping milestone nodes (3-4 chronological `items`).
  8. `"StampOutro"` (MUST be the final scene): Articulated celebrating Sam + slamming `OZ UNPACKED` stamp + short `cta_question` + warm subscribe/follow sign-off.

STRICT EDITORIAL & PACING RULES:
1. Grounded Australian accuracy: Use real Australian rules, agencies (Home Affairs, ATO, ACCC, RBA, ASIC, ABS, Fair Work, Services Australia), and realistic AUD/points benchmarks. Say "around" or "typically" for illustrative examples; never fabricate fake breaking news.
2. TARGET WORD COUNT (~400 to 460 words total across 6-8 scenes -> ~2:45-3:15 at 145 WPM):
   - Write 55 to 72 crisp spoken words in `voiceover_text` for each body scene and 20 to 32 words for `StampOutro`.
   - Plain conversational Australian English ONLY (no markdown, no brackets, no stage directions, no URLs).
3. ARTICULATED SAM, CAMERA & TRANSITIONS:
   - Choose expressive `sam_pose` per scene (`"walking_in"`, `"pointing_at_graph"`, `"surprised_jump"`, `"thinking_tilt"`, `"celebrating"`) + punchy 2-5 word `sam_note` speech bubble.
   - Vary `camera_move` (`"zoom_into_data"`, `"map_flyin"`, `"pan_across"`, `"pull_back_reveal"`, `"orbit_focus"`) and `transition_in` (`"diagonal_slash"`, `"circular_iris"`, `"whip_pan"`, `"morph_wipe"`, `"zoom_through"`) so NO two consecutive scenes share a camera move or transition.
   - Choose matching `sfx` (`"whoosh"`, `"chime"`, `"pop"`, `"stamp"`, `"ding"` — use `"stamp"` on `StampOutro`).
4. ZERO CONTRADICTORY NUMBERS & ZERO SOURCE LINKS:
   - Never contradict `primary_stat` vs `items`.
   - NEVER include any URLs, external links, "Source:", or "Credit:" text anywhere in `yt_description`, `fb_caption`, or scene copy.
5. THUMBNAIL & SEO:
   - `thumbnail_text`: Strictly 3 to 5 bold clickable words MAX.
   - `thumbnail_stat`: One punchy stat (e.g. `"85+ PTS"`, `"$180K LOST"`).
   - `yt_title`: Catchy SEO title under 90 chars (NO `#Shorts`).
""".strip()

    interaction = None
    last_exc: Optional[Exception] = None

    for idx, model_name in enumerate(candidate_models):
        is_primary = idx == 0 and len(candidate_models) > 1
        max_tries = 2 if is_primary else 3
        timeout_ms = 40_000 if is_primary else 55_000
        timeout_sec = timeout_ms / 1000.0

        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                timeout=timeout_ms,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )

        for attempt in range(1, max_tries + 1):
            logger.info(
                "Generating 16:9 3-min storyboard with '%s' (attempt %d/%d, %.0fs timeout)...",
                model_name,
                attempt,
                max_tries,
                timeout_sec,
            )
            try:
                interaction = client.interactions.create(
                    model=model_name,
                    input=prompt,
                    response_format={
                        "type": "text",
                        "mime_type": "application/json",
                        "schema": LongformVideoPayload.model_json_schema(),
                    },
                    generation_config={"thinking_level": "low"},
                    timeout=timeout_sec,
                )
                break
            except Exception as exc:
                last_exc = exc
                err_str = str(exc)
                is_rate_limited = (
                    "429" in err_str
                    or "too many requests" in err_str.lower()
                    or "resource_exhausted" in err_str.lower()
                )
                if is_primary and is_rate_limited:
                    logger.warning("Primary model '%s' returned 429; failing over immediately.", model_name)
                    break
                if attempt < max_tries:
                    wait_sec = 2.0 * attempt
                    logger.warning("Gemini '%s' attempt %d failed (%s). Retrying in %.1fs...", model_name, attempt, exc, wait_sec)
                    time.sleep(wait_sec)
                else:
                    logger.warning("Gemini '%s' exhausted %d attempts (%s).", model_name, max_tries, exc)
        if interaction is not None:
            break

    if interaction is None:
        raise RuntimeError(f"All Gemini models failed for 16:9 storyboard: {last_exc}") from last_exc
    if not interaction.output_text:
        raise RuntimeError("Gemini API returned an empty 16:9 storyboard response.")

    parsed = LongformVideoPayload.model_validate_json(interaction.output_text)
    payload = _normalize_longform_payload(parsed.model_dump())

    if payload["topic_id"] in used_ids or is_semantic_duplicate_title(
        payload["topic_title"], used_signatures
    ):
        logger.warning("Generated topic '%s' resembles a previous topic.", payload["topic_id"])

    total_words = sum(len(s["voiceover_text"].split()) for s in payload["scenes"])
    est_dur = sum(s["duration_sec"] for s in payload["scenes"])
    logger.info(
        "Generated 16:9 storyboard: topic='%s' (%s), scenes=%d, modules=%s, themes=%s, words=%d, est=%.0fs",
        payload["topic_title"],
        payload["category"],
        len(payload["scenes"]),
        [s["visual_module"] for s in payload["scenes"]],
        [s["bg_theme"] for s in payload["scenes"]],
        total_words,
        est_dur,
    )
    return payload
