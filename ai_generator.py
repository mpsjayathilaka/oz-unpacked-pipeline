"""
ai_generator.py
Generates a structured Dynamic Scene-by-Scene JSON Storyboard (4-5 alternating
Navy/Alabaster scenes, non-repeating LEGO visual modules, expressive Sam poses,
per-scene SFX cues, and 40-55s Australian broadcast voiceover) plus link-free
social metadata via the Google GenAI Python SDK (Interactions API with fast failover).
"""

from __future__ import annotations

import logging
import os
import re
import time
from typing import Any, Dict, List, Optional

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from news_fetcher import (
    apply_smart_hashtags_to_caption,
    extract_hashtags_from_text,
    generate_smart_hashtags,
    strip_source_and_credit_links,
)

logger = logging.getLogger(__name__)

DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"
FALLBACK_GEMINI_MODEL = "gemini-3.5-flash-lite"

VALID_REEL_CATEGORIES = {"BREAKING", "FINANCE", "VISA_LAW", "WEATHER", "AUSTRALIA"}
VALID_BG_THEMES = ("navy", "alabaster")
VALID_ACCENT_COLORS = ("mint", "coral", "amber")
VALID_VISUAL_MODULES = (
    "HookGate",
    "ComparisonBars",
    "FlippingCards",
    "ChecklistBoosters",
    "LeaderboardMeter",
    "MediaKenBurns",
    "StampOutro",
)
BODY_VISUAL_MODULES = (
    "MediaKenBurns",
    "ComparisonBars",
    "FlippingCards",
    "ChecklistBoosters",
    "LeaderboardMeter",
    "HookGate",
)
VALID_SAM_POSES = ("idle", "surprised", "idea", "happy", "pointing")
VALID_SFX_NAMES = ("whoosh", "chime", "pop", "stamp", "ding")

MAX_REEL_VOICEOVER_WORDS = 142  # ~42-54s spoken aloud -> safely under 58s hard cap

_DEFAULT_BROLL_BY_CATEGORY: Dict[str, List[str]] = {
    "BREAKING": ["sydney skyline night", "emergency lights city", "australia cityscape"],
    "FINANCE": ["australian currency", "sydney skyline", "financial district"],
    "VISA_LAW": ["airport terminal", "courthouse building", "melbourne city street"],
    "WEATHER": ["storm clouds rain", "ocean waves storm", "australia sky clouds"],
    "AUSTRALIA": ["sydney harbour", "melbourne street", "australian city"],
}


class StoryboardDataItem(BaseModel):
    label: str = Field(description="Concise item label (1-4 words).")
    value: str = Field(default="", description="Formatted display value or short detail (1-5 words).")
    numeric: float = Field(default=0.0, description="Optional positive numeric value for bars/meters (0 if N/A).")
    highlight: bool = Field(default=False, description="True for the key/winning item.")


class StoryboardOnScreenData(BaseModel):
    headline: str = Field(description="Punchy bold scene headline (3-6 words).")
    subtitle: str = Field(default="", description="Short clarifying line (max 12 words).")
    primary_stat: str = Field(
        default="",
        description="Exact real stat/number from the article (e.g. '50%', '$8.3M', '65 pts'), or '' if none.",
    )
    secondary_stat: str = Field(
        default="",
        description="Optional before/comparison stat for HookGate shift (e.g. '70%'), or ''.",
    )
    items: List[StoryboardDataItem] = Field(
        default_factory=list,
        description="2 to 4 concise items for ComparisonBars, FlippingCards, ChecklistBoosters, or LeaderboardMeter.",
    )
    threshold_label: str = Field(
        default="",
        description="Optional threshold callout for LeaderboardMeter (e.g. 'Target Zone'), or ''.",
    )
    threshold_value: float = Field(
        default=0.0,
        description="Optional threshold numeric cutoff (0-100 or same scale as items) for LeaderboardMeter.",
    )
    cta_question: str = Field(
        default="",
        description="Debate-sparking CTA question for StampOutro (max 7 words).",
    )


class StoryboardScene(BaseModel):
    duration_sec: float = Field(
        description="Estimated scene duration in seconds (typically 7-13s; final StampOutro 5-7s; total 40-55s)."
    )
    bg_theme: str = Field(
        description="Strictly 'navy' (#0F172A) or 'alabaster' (#F8FAFC) — MUST alternate across consecutive scenes."
    )
    accent_color: str = Field(
        description="Strictly 'mint' (#10B981), 'coral' (#F43F5E), or 'amber' (#F59E0B)."
    )
    visual_module: str = Field(
        description=(
            "Pick ONE LEGO infographic module (NEVER repeat back-to-back across consecutive scenes): "
            "'HookGate', 'MediaKenBurns', 'ComparisonBars', 'FlippingCards', 'ChecklistBoosters', "
            "'LeaderboardMeter', or 'StampOutro' (final scene only)."
        )
    )
    on_screen_data: StoryboardOnScreenData = Field(
        description="Concise on-screen headlines, stats, cards, bars, or checklist data for this scene."
    )
    sam_pose: str = Field(
        description="Expressive Sam host pose: 'idle', 'surprised', 'idea', 'happy', or 'pointing'."
    )
    sfx: str = Field(
        description="Scene entry SFX: 'whoosh', 'chime', 'pop', 'stamp', or 'ding'."
    )
    voiceover_text: str = Field(
        description=(
            "Punchy conversational Australian broadcast narration for THIS scene only "
            "(20-34 words for body scenes; 10-16 words for final StampOutro). Plain spoken text only."
        )
    )


class StoryboardVideoPayload(BaseModel):
    category: str = Field(
        default="AUSTRALIA",
        description="Strictly ONE of: 'BREAKING', 'FINANCE', 'VISA_LAW', 'WEATHER', or 'AUSTRALIA'.",
    )
    hook: str = Field(description="Punchy 1-line cover headline (strictly max 7 words).")
    key_takeaway: str = Field(
        default="",
        description="Crisp 1-line bottom-line takeaway for everyday Australians (max 12 words).",
    )
    broll_keywords: List[str] = Field(
        default_factory=list,
        description="2 to 3 short, visual English B-roll search phrases (e.g. ['sydney skyline', 'australian currency']).",
    )
    scenes: List[StoryboardScene] = Field(
        description=(
            "4 to 5 dynamic storyboard scenes (target total 40-55s, hard cap 58s), alternating "
            "bg_theme ('navy'/'alabaster') with non-repeating visual_module choices and ending in 'StampOutro'."
        )
    )
    cta_question: str = Field(
        description="Short debate-sparking question for StampOutro (max 7 words, e.g. 'Fair call or way too far?')."
    )
    fb_caption: str = Field(
        description=(
            "Engaging Facebook Reel caption with a discussion question. "
            "Do NOT include any URLs, credit links, or 'Source:' text."
        )
    )
    yt_title: str = Field(
        description="Catchy YouTube Shorts title under 80 characters; MUST include #Shorts."
    )
    yt_description: str = Field(
        description=(
            "YouTube Shorts description with concise summary. "
            "Do NOT include any URLs, credit links, or 'Source:' text."
        )
    )
    topic_hashtags: List[str] = Field(
        default_factory=list,
        description="2 to 3 specific Australian topic hashtags (NO publisher names like #ABCNews or #SBSNews).",
    )


def _clamp_words(text: str, max_words: int) -> str:
    words = str(text or "").strip().split()
    if len(words) <= max_words:
        return " ".join(words)
    return " ".join(words[:max_words]).rstrip(",;:-")


def polish_narration_for_voiceover(script_text: str) -> str:
    """
    Polish narration text for natural, broadcast-grade Australian TTS delivery:
    - Strip stray markdown, URLs, and stage directions
    - Convert robotic symbols (-- / ; / abbreviations) into clean natural spoken phrasing
    - Normalize sentence pacing punctuation so edge-tts pauses naturally between ideas
    """
    text = strip_source_and_credit_links(script_text or "")
    text = re.sub(r"\[[^\]]+\]", " ", text)
    text = re.sub(r"[*_`#]", "", text)
    replacements = [
        (r"\bAUD\s*\$?", "$"),
        (r"\bA\$", "$"),
        (r"\be\.g\.?\b", "for example"),
        (r"\bi\.e\.?\b", "that is"),
        (r"\bapprox\.?\b", "about"),
        (r"\bvs\.?\b", "versus"),
        (r"\s*[—–]+\s*", ", "),
        (r"\s*--\s*", ", "),
        (r"\s*;\s*", ". "),
    ]
    for pat, repl in replacements:
        text = re.sub(pat, repl, text, flags=re.IGNORECASE)

    text = re.sub(r"\s+([,.!?])", r"\1", text)
    text = re.sub(r"([,.!?])([A-Za-z])", r"\1 \2", text)
    text = re.sub(r"\s+", " ", text).strip()

    sentences = re.split(r"(?<=[.!?])\s+", text)
    polished_sentences: List[str] = []
    for sent in sentences:
        s = sent.strip()
        if not s:
            continue
        if len(s.split()) > 20 and "," not in s:
            s = re.sub(
                r"\s+(and|but|while|because|meaning|which)\s+",
                r", \1 ",
                s,
                count=1,
                flags=re.IGNORECASE,
            )
        if s[-1] not in ".!?":
            s += "."
        polished_sentences.append(s)

    return " ".join(polished_sentences).strip()


def _infer_reel_category(article: Dict[str, Any], text_hint: str = "") -> str:
    probe = f"{article.get('title', '')} {article.get('summary', '')} {text_hint}".upper()
    if any(k in probe for k in ("BREAKING", "URGENT", "EMERGENCY", "EVACUAT")):
        return "BREAKING"
    if any(k in probe for k in ("VISA", "MIGRAT", "CITIZEN", "COURT", "POLICE", "FINE", "PENALT", "LAW", "LICENCE")):
        return "VISA_LAW"
    if any(k in probe for k in ("RBA", "INTEREST RATE", "INFLATION", "MORTGAGE", "RATE HIKE", "COST OF LIVING", "TAX", "SUPER", "BUDGET")):
        return "FINANCE"
    if any(k in probe for k in ("STORM", "CYCLONE", "FLOOD", "HEATWAVE", "BUSHFIRE", "WEATHER", "RAIN")):
        return "WEATHER"
    return "AUSTRALIA"


def _normalize_broll_keywords(raw_keywords: Any, category: str) -> List[str]:
    banned = {"abc", "sbs", "news", "source", "credit", "oz unpacked", "ozunpacked", "http", "www"}
    cleaned: List[str] = []
    seen = set()
    for item in (raw_keywords or []):
        phrase = re.sub(r"[^A-Za-z0-9\s-]+", " ", str(item or "").lower())
        phrase = " ".join(phrase.split()[:4]).strip()
        if not phrase or len(phrase) < 4:
            continue
        if any(b in phrase for b in banned):
            continue
        if phrase not in seen:
            seen.add(phrase)
            cleaned.append(phrase)
        if len(cleaned) >= 3:
            break

    fallbacks = _DEFAULT_BROLL_BY_CATEGORY.get(category, _DEFAULT_BROLL_BY_CATEGORY["AUSTRALIA"])
    for fb in fallbacks:
        if len(cleaned) >= 2:
            break
        if fb not in seen:
            cleaned.append(fb)
            seen.add(fb)
    return cleaned[:3]


def _normalize_module_name(raw: Any, fallback: str) -> str:
    s = re.sub(r"[^A-Za-z]", "", str(raw or "")).lower()
    lookup = {m.lower(): m for m in VALID_VISUAL_MODULES}
    if s in lookup:
        return lookup[s]
    return fallback


def _normalize_scene_items(
    raw_items: Any,
    fallback_headline: str,
    fallback_stat: str,
    module: str = "",
    fallback_subtitle: str = "",
) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    for it in (raw_items or [])[:4]:
        if not isinstance(it, dict):
            continue
        label = _clamp_words(strip_source_and_credit_links(str(it.get("label") or "")), 5)
        value = _clamp_words(strip_source_and_credit_links(str(it.get("value") or "")), 6)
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
                "label": label or "Key Point",
                "value": value,
                "numeric": round(max(0.0, num), 2),
                "highlight": bool(it.get("highlight", False)),
            }
        )

    needs_list = module in ("ComparisonBars", "FlippingCards", "ChecklistBoosters", "LeaderboardMeter")
    if needs_list and len(items) < 2:
        if len(items) == 0:
            items.append(
                {
                    "label": _clamp_words(fallback_headline or "Key Detail", 4),
                    "value": fallback_stat or "Confirmed",
                    "numeric": 75.0,
                    "highlight": True,
                }
            )
        if len(items) < 2:
            items.append(
                {
                    "label": "Key Context",
                    "value": _clamp_words(fallback_subtitle or "Under review", 5),
                    "numeric": 50.0,
                    "highlight": False,
                }
            )

    if items and not any(i["highlight"] for i in items):
        items[-1]["highlight"] = True
    return items


def _normalize_storyboard_scenes(
    raw_scenes: Any,
    hook: str,
    cta_question: str,
    key_takeaway: str,
    category: str,
) -> List[Dict[str, Any]]:
    """
    Guarantee 4-5 crisp storyboard scenes with:
    - Strictly alternating `bg_theme` (`navy` <-> `alabaster`)
    - Strictly non-repeating consecutive `visual_module` choices
    - Final scene always `StampOutro`
    - Valid `accent_color`, `sam_pose`, `sfx`, and balanced total duration (40-55s, cap <= 58s)
    """
    scenes_in = [s for s in (raw_scenes or []) if isinstance(s, dict)][:5]

    # Ensure at least 4 scenes if the model returned fewer
    while len(scenes_in) < 4:
        idx = len(scenes_in)
        scenes_in.append(
            {
                "duration_sec": 9.0 if idx < 3 else 6.0,
                "bg_theme": "navy" if idx % 2 == 0 else "alabaster",
                "accent_color": "amber" if idx % 2 == 0 else "mint",
                "visual_module": "StampOutro" if idx == 3 else BODY_VISUAL_MODULES[idx % len(BODY_VISUAL_MODULES)],
                "on_screen_data": {
                    "headline": hook if idx == 0 else (key_takeaway or "Key Australian Update"),
                    "subtitle": key_takeaway or hook,
                    "cta_question": cta_question,
                },
                "sam_pose": "happy" if idx == 3 else "pointing",
                "sfx": "stamp" if idx == 3 else "whoosh",
                "voiceover_text": (
                    f"{cta_question} Follow Oz Unpacked for your daily Australian news."
                    if idx == 3
                    else (key_takeaway or hook)
                ),
            }
        )

    # Ensure the last scene is StampOutro (append if 4 scenes didn't end with StampOutro)
    last_mod = _normalize_module_name(scenes_in[-1].get("visual_module"), "")
    if last_mod != "StampOutro":
        if len(scenes_in) < 5:
            scenes_in.append(
                {
                    "duration_sec": 6.0,
                    "bg_theme": "navy",
                    "accent_color": "amber",
                    "visual_module": "StampOutro",
                    "on_screen_data": {
                        "headline": "OZ UNPACKED",
                        "subtitle": key_takeaway,
                        "cta_question": cta_question,
                    },
                    "sam_pose": "happy",
                    "sfx": "stamp",
                    "voiceover_text": f"{cta_question} Follow Oz Unpacked for your daily Australian news.",
                }
            )
        else:
            scenes_in[-1]["visual_module"] = "StampOutro"

    default_accent_by_cat = {
        "BREAKING": "coral",
        "FINANCE": "amber",
        "VISA_LAW": "mint",
        "WEATHER": "amber",
        "AUSTRALIA": "mint",
    }
    base_accent = default_accent_by_cat.get(category, "mint")

    normalized: List[Dict[str, Any]] = []
    prev_module = ""
    used_body_modules: List[str] = []
    total_scenes = len(scenes_in)

    for idx, raw in enumerate(scenes_in):
        is_first = idx == 0
        is_last = idx == total_scenes - 1

        # 1. Strict alternating bg_theme: navy -> alabaster -> navy -> alabaster -> navy
        bg_theme = "navy" if idx % 2 == 0 else "alabaster"

        # 2. Valid accent_color
        accent = str(raw.get("accent_color") or base_accent).strip().lower()
        if accent not in VALID_ACCENT_COLORS:
            accent = VALID_ACCENT_COLORS[idx % len(VALID_ACCENT_COLORS)]

        # 3. Valid non-repeating visual_module
        if is_last:
            module = "StampOutro"
        else:
            fallback_mod = "HookGate" if is_first else BODY_VISUAL_MODULES[idx % len(BODY_VISUAL_MODULES)]
            module = _normalize_module_name(raw.get("visual_module"), fallback=fallback_mod)
            if module == "StampOutro":
                module = fallback_mod
            if module == prev_module:
                # Pick a fresh unused body module != prev_module
                candidates = [m for m in BODY_VISUAL_MODULES if m != prev_module and m not in used_body_modules]
                if not candidates:
                    candidates = [m for m in BODY_VISUAL_MODULES if m != prev_module]
                module = candidates[0]
            used_body_modules.append(module)

        # 4. Valid sam_pose & sfx
        sam_pose = str(raw.get("sam_pose") or ("happy" if is_last else "pointing")).strip().lower()
        if sam_pose not in VALID_SAM_POSES:
            sam_pose = "happy" if is_last else ("surprised" if is_first else "pointing")

        default_sfx = "stamp" if is_last else ("whoosh" if is_first else VALID_SFX_NAMES[idx % 4])
        sfx = str(raw.get("sfx") or default_sfx).strip().lower()
        if sfx not in VALID_SFX_NAMES:
            sfx = default_sfx

        # 5. Clean on_screen_data (strictly strip any URLs/source credits)
        osd_raw = raw.get("on_screen_data") if isinstance(raw.get("on_screen_data"), dict) else {}
        headline = _clamp_words(
            strip_source_and_credit_links(str(osd_raw.get("headline") or (hook if is_first else "Key Update"))),
            7,
        )
        subtitle = _clamp_words(
            strip_source_and_credit_links(str(osd_raw.get("subtitle") or "")),
            13,
        )
        primary_stat = strip_source_and_credit_links(str(osd_raw.get("primary_stat") or "")).strip()[:18]
        secondary_stat = strip_source_and_credit_links(str(osd_raw.get("secondary_stat") or "")).strip()[:18]
        items = _normalize_scene_items(
            osd_raw.get("items"),
            headline,
            primary_stat,
            module=module,
            fallback_subtitle=subtitle,
        )

        threshold_label = _clamp_words(strip_source_and_credit_links(str(osd_raw.get("threshold_label") or "")), 4)
        try:
            threshold_value = float(osd_raw.get("threshold_value") or 0.0)
        except (TypeError, ValueError):
            threshold_value = 0.0
        if module == "LeaderboardMeter" and threshold_value <= 0:
            nums = [it["numeric"] for it in items if it["numeric"] > 0]
            threshold_value = round(sum(nums) / len(nums), 1) if nums else 65.0
            if not threshold_label:
                threshold_label = "Benchmark"

        scene_cta = _clamp_words(
            strip_source_and_credit_links(str(osd_raw.get("cta_question") or cta_question)),
            8,
        )
        if scene_cta and not scene_cta.endswith("?"):
            scene_cta = scene_cta.rstrip(".!,;:") + "?"

        # 6. Voiceover text & target duration
        vo = polish_narration_for_voiceover(str(raw.get("voiceover_text") or ""))
        if not vo:
            vo = (
                f"{cta_question} Follow Oz Unpacked for your daily Australian news."
                if is_last
                else f"{headline}. {subtitle}".strip(". ") + "."
            )
        try:
            dur = float(raw.get("duration_sec") or (6.0 if is_last else 10.5))
        except (TypeError, ValueError):
            dur = 6.0 if is_last else 10.5
        dur = round(max(4.5, min(15.0, dur)), 2)

        normalized.append(
            {
                "scene_index": idx,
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
                    "cta_question": scene_cta,
                },
                "sam_pose": sam_pose,
                "sfx": sfx,
                "voiceover_text": vo,
            }
        )
        prev_module = module

    # Enforce hard voiceover word cap across scenes (<= 142 words -> safely <= 58s)
    total_words = sum(len(s["voiceover_text"].split()) for s in normalized)
    if total_words > MAX_REEL_VOICEOVER_WORDS:
        scale = MAX_REEL_VOICEOVER_WORDS / total_words
        for s in normalized:
            target_w = max(8, int(len(s["voiceover_text"].split()) * scale))
            words = s["voiceover_text"].split()
            if len(words) > target_w:
                s["voiceover_text"] = " ".join(words[:target_w]).rstrip(",;:-") + "."

    # Clamp sum of planned durations cleanly to <= 55.0s
    total_dur = sum(s["duration_sec"] for s in normalized)
    if total_dur > 55.0:
        ratio = 54.0 / total_dur
        for s in normalized:
            s["duration_sec"] = round(max(4.0, s["duration_sec"] * ratio), 2)

    return normalized


def _build_legacy_slides_from_storyboard(scenes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Populate backward-compatible `slides` array from storyboard body scenes."""
    slides: List[Dict[str, Any]] = []
    for s in scenes:
        if s["visual_module"] == "StampOutro":
            continue
        osd = s["on_screen_data"]
        slides.append(
            {
                "title": _clamp_words(osd.get("headline") or "", 5),
                "key_stat_or_point": _clamp_words(osd.get("primary_stat") or osd.get("headline") or "", 6),
                "subtext": _clamp_words(osd.get("subtitle") or "", 12),
                "visual_type": "stat_counter" if osd.get("primary_stat") else "trend_chart",
                "hero_scene": "news_photo_focus",
                "trend_direction": "up",
                "stat_value": osd.get("primary_stat") or "",
                "countries": ["AU"],
                "icon_keyword": "news",
                "character_mood": "explaining",
            }
        )
    return slides[:4]


def _normalize_payload(data: Dict[str, Any], article: Dict[str, Any]) -> Dict[str, Any]:
    """Enforce storyboard invariants, <58s cap, zero source links, and rotated smart hashtags."""
    hook = _clamp_words(strip_source_and_credit_links(str(data.get("hook") or article.get("title") or "")), 7)
    data["hook"] = hook

    cta_raw = strip_source_and_credit_links(str(data.get("cta_question") or "")).strip()
    cta_words = cta_raw.split()
    if not cta_words:
        cta_clean = "What do you make of this?"
    else:
        cta_clean = " ".join(cta_words[:7]).rstrip(".,!;:")
        if not cta_clean.endswith("?"):
            cta_clean = f"{cta_clean}?"
    data["cta_question"] = cta_clean

    raw_cat = re.sub(r"[^A-Z_]+", "_", str(data.get("category") or "").strip().upper()).strip("_")
    category = raw_cat if raw_cat in VALID_REEL_CATEGORIES else _infer_reel_category(article, hook)
    data["category"] = category

    raw_takeaway = strip_source_and_credit_links(str(data.get("key_takeaway") or "")).strip()
    if not raw_takeaway:
        raw_takeaway = _clamp_words(str(article.get("summary") or hook), 12)
    data["key_takeaway"] = _clamp_words(raw_takeaway, 12)

    scenes = _normalize_storyboard_scenes(
        raw_scenes=data.get("scenes") or data.get("storyboard_scenes"),
        hook=hook,
        cta_question=cta_clean,
        key_takeaway=data["key_takeaway"],
        category=category,
    )
    data["scenes"] = scenes
    data["storyboard_scenes"] = scenes
    data["slides"] = _build_legacy_slides_from_storyboard(scenes)

    combined_vo = " ".join(s["voiceover_text"] for s in scenes if s.get("voiceover_text")).strip()
    data["voiceover_script"] = combined_vo
    data["broll_keywords"] = _normalize_broll_keywords(data.get("broll_keywords"), category)

    yt_title = strip_source_and_credit_links(str(data.get("yt_title") or article.get("title") or hook)).strip()
    if "#shorts" not in yt_title.lower():
        suffix = " #Shorts"
        yt_title = f"{yt_title[: 79 - len(suffix)].rstrip()}{suffix}"
    elif len(yt_title) > 79:
        base = yt_title.replace("#Shorts", "").replace("#shorts", "").strip()
        suffix = " #Shorts"
        yt_title = f"{base[: 79 - len(suffix)].rstrip()}{suffix}"
    data["yt_title"] = yt_title

    raw_fb = str(data.get("fb_caption") or "")
    raw_yt = str(data.get("yt_description") or "")
    topic_candidates = (
        list(data.get("topic_hashtags") or [])
        + extract_hashtags_from_text(raw_fb)
        + extract_hashtags_from_text(raw_yt)
    )
    story_context = " ".join(
        [
            str(article.get("title") or ""),
            str(article.get("summary") or ""),
            hook,
            combined_vo[:500],
        ]
    )

    fb_tags = generate_smart_hashtags(
        category=category,
        story_text=story_context,
        topic_tags=topic_candidates,
        include_shorts_tag=False,
        min_tags=4,
        max_tags=5,
    )
    yt_tags = generate_smart_hashtags(
        category=category,
        story_text=story_context,
        topic_tags=topic_candidates,
        include_shorts_tag=True,
        min_tags=4,
        max_tags=5,
    )
    data["hashtags"] = fb_tags
    data["fb_caption"] = apply_smart_hashtags_to_caption(raw_fb, fb_tags)
    data["yt_description"] = apply_smart_hashtags_to_caption(raw_yt, yt_tags)

    return data


def generate_infographic_content(article: Dict[str, Any]) -> Dict[str, Any]:
    """
    Generate a 4-5 scene Dynamic Storyboard JSON payload (40-55s target, hard cap 58s)
    for Oz Unpacked 9:16 Reels & YouTube Shorts via Gemini Interactions API.
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise ValueError("GEMINI_API_KEY environment variable is not set.")

    primary_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    candidate_models = [primary_model]
    if FALLBACK_GEMINI_MODEL not in candidate_models:
        candidate_models.append(FALLBACK_GEMINI_MODEL)

    body_excerpt = str(article.get("full_text") or article.get("summary") or "")[:1800]

    prompt = f"""
You are the lead motion-graphics director and broadcast scriptwriter for "Oz Unpacked",
a crisp Vox/TLDR-style Australian news infographic Reel & Shorts studio.

Turn the following Australian news article into a **Dynamic Scene-by-Scene JSON Storyboard**
with **4 to 5 scenes** targeting a total runtime of **42 to 52 seconds** (strictly under 58s!).

PUBLISHED: {article.get("published", "Recent")}
HEADLINE: {article.get("title", "")}
ARTICLE FACTS:
{body_excerpt}

STRICT STORYBOARD RULES:
1. FACTUAL ACCURACY ONLY: Use strictly real figures, dates, names, and locations from the
   article above. NEVER invent stats or quotes. If no number exists, leave `primary_stat` as "".
2. `category`: Strictly ONE of `"BREAKING"`, `"FINANCE"`, `"VISA_LAW"`, `"WEATHER"`, `"AUSTRALIA"`.
3. `scenes`: Create **5 dynamic scenes** (or 4 if the story is ultra-compact) that tell the
   top 2-3 most important facts plus a practical Australian takeaway:
   - **`bg_theme` MUST ALTERNATE strictly**: Scene 1 `"navy"` (#0F172A), Scene 2 `"alabaster"`
     (#F8FAFC), Scene 3 `"navy"`, Scene 4 `"alabaster"`, Scene 5 `"navy"`.
   - **`accent_color`**: Pick `"mint"` (#10B981), `"coral"` (#F43F5E), or `"amber"` (#F59E0B)
     matching the emotion (coral for shocks/hikes/alerts, mint for relief/wins/rules, amber for money/spotlight).
   - **`visual_module` (NEVER repeat back-to-back!)**: Choose the best LEGO infographic block:
     * Scene 1: `"HookGate"` (bold headline + animated scoreboard/number shift like `70% -> 50%`)
       OR `"MediaKenBurns"` (full-bleed real article photo with smooth zoom/pan).
     * Middle scenes (mix 2-3 DIFFERENT blocks, include `"MediaKenBurns"` on at least one scene
       to showcase the real news photo!):
       - `"ComparisonBars"` (2-4 animated stat bars with real numeric values)
       - `"FlippingCards"` (2-3 flipping cards for options, rules, impacts, or visas)
       - `"ChecklistBoosters"` (3 crisp takeaway/action badges snapping in sequentially)
       - `"LeaderboardMeter"` (visual threshold line comparing minimum/proposed vs final/competitive zone)
       - `"MediaKenBurns"` (real article photo full-bleed with smooth zoom/pan — NO source text)
     * Final Scene: ALWAYS `"StampOutro"` (clean OZ UNPACKED CTA + debate question + follow pulse).
   - **`on_screen_data`**:
     * `headline`: 3-6 punchy words
     * `subtitle`: max 12 words
     * `primary_stat` & optional `secondary_stat` (exact figures from article)
     * `items`: 2 to 4 concise `{{"label", "value", "numeric", "highlight"}}` entries tailored to the chosen module!
   - **`sam_pose`**: `"idle"`, `"surprised"`, `"idea"`, `"happy"`, or `"pointing"`.
   - **`sfx`**: `"whoosh"`, `"chime"`, `"pop"`, `"stamp"` (best for StampOutro), or `"ding"`.
   - **`voiceover_text`**: Write crisp, warm, modern Australian broadcast narration for EACH scene:
     * Body scenes (Scenes 1-4): **24 to 32 spoken words EACH** so the full 5-scene storyboard
       totals **110 to 135 spoken words (~42 to 52 seconds spoken aloud!)**.
     * Final `StampOutro` scene: **10 to 15 spoken words** asking the debate question +
       `"Follow Oz Unpacked for your daily Australian news."`
     * Plain spoken text only — NO stage directions, NO markdown, NO emojis, NO hashtags.
4. `broll_keywords`: 2 to 3 concrete visual English B-roll search phrases (2-3 words each, NO publisher names).
5. `fb_caption` & `yt_description`: Engaging summary + discussion question.
   CRITICAL: NEVER include any URLs, external links, or `"Source:"` / `"Credit:"` text.
6. `yt_title`: Catchy YouTube Shorts title strictly under 80 characters, MUST include `#Shorts`.
7. `topic_hashtags`: 2 to 3 specific Australian topic hashtags (NO `#ABCNews` or `#SBSNews`).
""".strip()

    interaction = None
    last_exc: Optional[Exception] = None
    for idx, model_name in enumerate(candidate_models):
        is_primary = idx == 0 and len(candidate_models) > 1
        max_tries = 2 if is_primary else 3
        timeout_ms = 28_000 if is_primary else 40_000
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
                "Generating scene-by-scene storyboard with '%s' (attempt %d/%d, %.0fs timeout)...",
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
                        "schema": StoryboardVideoPayload.model_json_schema(),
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
                    logger.warning(
                        "Primary model '%s' returned 429 rate-limit; failing over immediately.",
                        model_name,
                    )
                    break
                if attempt < max_tries:
                    wait_sec = 2.0 * attempt
                    logger.warning(
                        "Gemini '%s' attempt %d failed (%s). Retrying in %.1fs...",
                        model_name,
                        attempt,
                        exc,
                        wait_sec,
                    )
                    time.sleep(wait_sec)
                else:
                    logger.warning(
                        "Gemini '%s' exhausted %d attempts (%s).",
                        model_name,
                        max_tries,
                        exc,
                    )
        if interaction is not None:
            break

    if interaction is None:
        raise RuntimeError(f"All Gemini models failed: {last_exc}") from last_exc
    if not interaction.output_text:
        raise RuntimeError("Gemini API returned an empty response.")

    parsed = StoryboardVideoPayload.model_validate_json(interaction.output_text)
    payload = _normalize_payload(parsed.model_dump(), article)

    modules = [s["visual_module"] for s in payload["storyboard_scenes"]]
    themes = [s["bg_theme"] for s in payload["storyboard_scenes"]]
    logger.info(
        "Generated %d-scene storyboard: category=%s, modules=%s, themes=%s, total_words=%d",
        len(payload["storyboard_scenes"]),
        payload["category"],
        modules,
        themes,
        len(payload["voiceover_script"].split()),
    )
    return payload
