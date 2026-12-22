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
SECONDARY_FALLBACK_GEMINI_MODEL = "gemini-3.1-flash-lite"

VALID_REEL_CATEGORIES = {"BREAKING", "FINANCE", "VISA_LAW", "WEATHER", "AUSTRALIA"}
VALID_BG_THEMES = ("navy", "alabaster")
VALID_ACCENT_COLORS = ("mint", "coral", "amber")
ADVANCED_BODY_MODULES = (
    "PhysicsCoinGate",
    "InteractiveAusMap",
    "LiveLineChart",
    "AnimatedBarRace",
    "CardFanDeck",
    "FloatingPropCollage",
    "SplitTimeline",
)
HYBRID_AND_LEGACY_MODULES = (
    "MediaKenBurns",
    "HookGate",
    "ComparisonBars",
    "FlippingCards",
    "ChecklistBoosters",
    "LeaderboardMeter",
)
BODY_VISUAL_MODULES = (
    "MediaKenBurns",
    "PhysicsCoinGate",
    "InteractiveAusMap",
    "LiveLineChart",
    "AnimatedBarRace",
    "CardFanDeck",
    "FloatingPropCollage",
    "SplitTimeline",
    "HookGate",
    "ComparisonBars",
    "FlippingCards",
    "ChecklistBoosters",
    "LeaderboardMeter",
)
VALID_VISUAL_MODULES = BODY_VISUAL_MODULES + ("StampOutro",)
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
VALID_SFX_NAMES = ("whoosh", "chime", "pop", "stamp", "ding")

MAX_REEL_VOICEOVER_WORDS = 142  # ~42-54s spoken aloud -> safely under 58s hard cap

VALID_PREFERRED_FRAMINGS = ("close-up", "wide", "motion")
VALID_MOTION_STYLES = (
    "kinetic_zoom",
    "parallax_pan",
    "stat_counter_pop",
    "split_reveal",
    "headline_wipe",
)
ABSTRACT_BUZZWORDS = {
    "innovation",
    "success",
    "growth",
    "synergy",
    "economy",
    "concept",
    "abstract",
    "background",
    "wallpaper",
    "generic",
    "lifestyle",
    "future",
    "digital",
    "modern",
    "business",
    "corporate",
    "finance",
    "money",
    "australia",
    "australian",
    "aussie",
    "cityscape",
    "skyline",
    "news",
    "update",
    "breaking",
    "template",
    "stock",
}

_QUERY_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "but", "by", "can", "do", "does",
    "for", "from", "get", "has", "have", "how", "in", "into", "is", "it", "its",
    "more", "new", "not", "of", "on", "or", "our", "out", "over", "should",
    "that", "the", "their", "this", "to", "up", "was", "what", "when", "where",
    "which", "who", "why", "will", "with", "you", "your", "just", "now", "here",
    "says", "said", "today", "across", "follow", "oz", "unpacked",
}


class RefinedVisualQuery(BaseModel):
    visual_meaning_query: str = Field(
        description=(
            "Concrete visual search query describing a specific subject + action + setting "
            "(4-8 words, zero abstract buzzwords like 'economy', 'success', or 'cityscape')."
        )
    )
    preferred_framing: str = Field(
        default="motion",
        description="Strictly ONE of: 'close-up', 'wide', or 'motion' (for 9:16 vertical video).",
    )
    forbidden_keywords: List[str] = Field(
        default_factory=list,
        description="3 to 6 concrete off-topic stock terms to block for this beat.",
    )


class StoryboardDataItem(BaseModel):
    label: str = Field(description="Concise item label (1-4 words).")
    value: str = Field(default="", description="Formatted display value or short detail (1-5 words).")
    numeric: float = Field(default=0.0, description="Optional positive numeric value for bars/charts/meters.")
    highlight: bool = Field(default=False, description="True for the key/winning item.")
    subtext: str = Field(default="", description="Optional crisp 3-8 word detail for cards or timelines.")


class CtaPoll(BaseModel):
    question: str = Field(
        default="",
        description="Short debate-sparking poll question tied directly to the story (max 7 words, e.g. 'Fair or too strict?').",
    )
    option_a: str = Field(
        default="",
        description="Crisp 1-3 word Option A label (e.g. 'Fair').",
    )
    option_b: str = Field(
        default="",
        description="Crisp 1-3 word Option B label (e.g. 'Too strict').",
    )


class StoryboardOnScreenData(BaseModel):
    headline: str = Field(description="Punchy bold scene headline (3-6 words).")
    subtitle: str = Field(default="", description="Short clarifying line (max 12 words).")
    primary_stat: str = Field(
        default="",
        description="Exact real stat/number from the article (e.g. '50%', '$8.3M', '90 pts'), or '' if none.",
    )
    secondary_stat: str = Field(
        default="",
        description="Optional before/baseline stat for PhysicsCoinGate/HookGate shift (e.g. '65 pts'), or ''.",
    )
    items: List[StoryboardDataItem] = Field(
        default_factory=list,
        description="2 to 4 concise items for LiveLineChart, AnimatedBarRace, CardFanDeck, FloatingPropCollage, or SplitTimeline.",
    )
    threshold_label: str = Field(default="", description="Optional threshold callout label, or ''.")
    threshold_value: float = Field(default=0.0, description="Optional numeric cutoff threshold.")
    cta_question: str = Field(default="", description="Debate-sparking CTA question for StampOutro (max 7 words).")
    cta_poll: Optional[CtaPoll] = Field(
        default=None,
        description="For StampOutro: interactive-style A/B debate poll tied directly to the story ({question, option_a, option_b}).",
    )
    sam_note: str = Field(default="", description="Short 2-5 word Sam speech bubble reaction.")
    map_cities: List[str] = Field(
        default_factory=list,
        description="For InteractiveAusMap: 3-5 Australian cities (e.g. ['Sydney', 'Melbourne', 'Brisbane', 'Adelaide', 'Perth']).",
    )
    prop_focus: str = Field(
        default="",
        description="For FloatingPropCollage: 'passport_stamp', 'spinning_coin', 'ticking_clock', 'aeroplane', or 'gavel'.",
    )


class StoryboardScene(BaseModel):
    beat_role: str = Field(
        default="Core Fact",
        description="Ordered narrative role: 'Hook', 'Context', 'Core Fact 1', 'Core Fact 2', ..., or 'Payoff/CTA'.",
    )
    narration_text: str = Field(
        default="",
        description=(
            "Exact spoken Australian broadcast narration for THIS beat (14-24 words for body beats; "
            "9-14 words for final Payoff/CTA; total 100-135 words -> 35-55s). Plain spoken text only."
        ),
    )
    visual_meaning_query: str = Field(
        default="",
        description=(
            "Concrete subject + action + setting matching THIS beat's narration_text "
            "(e.g. 'homeowner reviewing mortgage bill at kitchen table', 'commuters boarding sydney train platform'). "
            "ZERO abstract buzzwords ('economy', 'success', 'cityscape', 'generic')."
        ),
    )
    target_duration_sec: float = Field(
        default=6.0,
        description="Target spoken duration for this beat in seconds (3.5-11.0s; total <= 55s).",
    )
    preferred_framing: str = Field(
        default="motion",
        description="9:16 vertical camera framing for this beat: strictly 'close-up', 'wide', or 'motion'.",
    )
    motion_style: str = Field(
        default="kinetic_zoom",
        description=(
            "Beat-level kinetic motion choreography (NEVER repeat back-to-back!): strictly ONE of "
            "'kinetic_zoom', 'parallax_pan', 'stat_counter_pop', 'split_reveal', or 'headline_wipe'."
        ),
    )
    highlight_words: List[str] = Field(
        default_factory=list,
        description=(
            "2 to 3 high-impact keywords or exact numbers from this beat's narration_text to emphasize "
            "in kinetic captions (e.g. ['40°C', 'Christmas', 'record heat'])."
        ),
    )
    forbidden_keywords: List[str] = Field(
        default_factory=list,
        description=(
            "3 to 6 concrete off-topic terms to reject during stock media search for this beat "
            "(e.g. ['cryptocurrency', 'wall street', 'us dollar', 'generic skyline'])."
        ),
    )
    duration_sec: float = Field(
        default=6.0,
        description="Alias of target_duration_sec (3.5-11.0s per beat; total 35-55s, hard cap 58s).",
    )
    bg_theme: str = Field(
        description="Strictly 'navy' (#0F172A) or 'alabaster' (#F8FAFC) — MUST alternate across consecutive scenes."
    )
    accent_color: str = Field(
        description="Strictly 'mint' (#10B981), 'coral' (#F43F5E), or 'amber' (#F59E0B)."
    )
    visual_module: str = Field(
        description=(
            "Pick ONE animated module (NEVER repeat back-to-back): "
            "'MediaKenBurns', 'PhysicsCoinGate', 'InteractiveAusMap', 'LiveLineChart', "
            "'AnimatedBarRace', 'CardFanDeck', 'FloatingPropCollage', 'SplitTimeline', or 'StampOutro' (final scene only)."
        )
    )
    on_screen_data: StoryboardOnScreenData = Field(
        description="Concise on-screen headlines, stats, cards, charts, maps, or props for this scene."
    )
    sam_pose: str = Field(
        description="Articulated Sam pose: 'walking_in', 'pointing_at_graph', 'surprised_jump', 'thinking_tilt', or 'celebrating'."
    )
    camera_move: str = Field(
        default="zoom_into_data",
        description="Virtual camera move (never repeat back-to-back): 'zoom_into_data', 'map_flyin', 'pan_across', 'pull_back_reveal', 'orbit_focus'.",
    )
    transition_in: str = Field(
        default="diagonal_slash",
        description="Custom transition (never repeat back-to-back): 'diagonal_slash', 'circular_iris', 'whip_pan', 'morph_wipe', 'zoom_through'.",
    )
    sfx: str = Field(
        description="Scene entry SFX: 'whoosh', 'chime', 'pop', 'stamp', or 'ding'."
    )
    voiceover_text: str = Field(
        default="",
        description="Backward-compatible alias mirroring narration_text.",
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
    cta_poll: Optional[CtaPoll] = Field(
        default=None,
        description="Story-specific A/B debate poll for StampOutro ({question, option_a, option_b}, e.g. {'question': 'Fair or too strict?', 'option_a': 'Fair', 'option_b': 'Too strict'}).",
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


def _sanitize_visual_meaning_query(
    raw_query: str,
    narration_text: str = "",
    headline: str = "",
) -> str:
    """
    Ensure a beat's visual_meaning_query is concrete (subject + action + setting)
    with zero abstract buzzwords, publisher names, or URLs.
    """
    banned_substrings = ("abc", "sbs", "oz unpacked", "ozunpacked", "http", "www", "source", "credit")
    cleaned = re.sub(r"[^A-Za-z0-9\s-]+", " ", str(raw_query or "").lower())
    tokens = [
        t for t in cleaned.split()
        if len(t) >= 2 and t not in ABSTRACT_BUZZWORDS and not any(b in t for b in banned_substrings)
    ]
    if len(tokens) >= 2:
        return " ".join(tokens[:8]).strip()

    # Derive concrete subject/action tokens directly from THIS beat's narration + headline
    fallback_blob = re.sub(r"[^A-Za-z0-9\s]+", " ", f"{headline} {narration_text}".lower())
    derived: List[str] = []
    for tok in fallback_blob.split():
        if (
            len(tok) < 3
            or tok in _QUERY_STOPWORDS
            or tok in ABSTRACT_BUZZWORDS
            or tok.isdigit()
            or any(b in tok for b in banned_substrings)
        ):
            continue
        if tok not in derived:
            derived.append(tok)
        if len(derived) >= 5:
            break
    return " ".join(derived).strip()


def _normalize_preferred_framing(raw_framing: Any, is_first: bool = False, is_last: bool = False) -> str:
    text = str(raw_framing or "").strip().lower()
    if "close" in text:
        return "close-up"
    if "wide" in text:
        return "wide"
    if "motion" in text or "track" in text or "pan" in text:
        return "motion"
    if is_first:
        return "close-up"
    if is_last:
        return "wide"
    return "motion"


def _normalize_forbidden_keywords(raw_forbidden: Any) -> List[str]:
    cleaned: List[str] = []
    seen = set()
    for item in (raw_forbidden or []):
        phrase = re.sub(r"[^A-Za-z0-9\s-]+", " ", str(item or "").lower())
        phrase = " ".join(phrase.split()[:4]).strip()
        if len(phrase) < 3 or phrase in seen:
            continue
        seen.add(phrase)
        cleaned.append(phrase)
        if len(cleaned) >= 8:
            break
    return cleaned


def _normalize_highlight_words(
    raw_highlights: Any,
    narration_text: str = "",
    primary_stat: str = "",
) -> List[str]:
    """Return 2-3 crisp high-impact words/numbers for kinetic caption accent highlighting."""
    cleaned: List[str] = []
    seen = set()
    for item in (raw_highlights or []):
        w = strip_source_and_credit_links(str(item or "")).strip(" .,!?;:\"'")
        w = " ".join(w.split()[:3])
        if len(w) < 2 or w.lower() in seen:
            continue
        seen.add(w.lower())
        cleaned.append(w)
        if len(cleaned) >= 3:
            return cleaned

    if primary_stat:
        ps = str(primary_stat).strip()
        if ps and ps.lower() not in seen:
            cleaned.append(ps)
            seen.add(ps.lower())

    # Extract numeric tokens or impactful content words from narration_text if < 2 highlights
    for tok in re.findall(r"(?:\$?\d[\d,.]*(?:%|°C|C|M|B|K)?|[A-Za-z]{5,})", str(narration_text or "")):
        low = tok.lower()
        if low in _QUERY_STOPWORDS or low in seen:
            continue
        cleaned.append(tok)
        seen.add(low)
        if len(cleaned) >= 3:
            break
    return cleaned[:3]


def _normalize_broll_keywords(raw_keywords: Any, scenes: Optional[List[Dict[str, Any]]] = None) -> List[str]:
    """
    Collect concrete visual queries from per-beat `visual_meaning_query` fields first
    (zero generic category buzzword padding).
    """
    banned = {"abc", "sbs", "news", "source", "credit", "oz unpacked", "ozunpacked", "http", "www"}
    cleaned: List[str] = []
    seen = set()

    for sc in (scenes or []):
        q = _sanitize_visual_meaning_query(str(sc.get("visual_meaning_query") or ""))
        if q and q not in seen:
            seen.add(q)
            cleaned.append(q)

    for item in (raw_keywords or []):
        phrase = re.sub(r"[^A-Za-z0-9\s-]+", " ", str(item or "").lower())
        tokens = [t for t in phrase.split() if t not in ABSTRACT_BUZZWORDS]
        phrase = " ".join(tokens[:6]).strip()
        if not phrase or len(phrase) < 4:
            continue
        if any(b in phrase for b in banned):
            continue
        if phrase not in seen:
            seen.add(phrase)
            cleaned.append(phrase)
    return cleaned[:8]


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
        subtext = _clamp_words(strip_source_and_credit_links(str(it.get("subtext") or "")), 10)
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


_DEFAULT_CTA_POLL_BY_CATEGORY: Dict[str, Dict[str, str]] = {
    "BREAKING": {
        "question": "Right call or overreaction?",
        "option_a": "Right call",
        "option_b": "Overreaction",
    },
    "FINANCE": {
        "question": "Enough relief or too little?",
        "option_a": "Helps budgets",
        "option_b": "Too little",
    },
    "VISA_LAW": {
        "question": "Fair rule or too strict?",
        "option_a": "Fair rule",
        "option_b": "Too strict",
    },
    "WEATHER": {
        "question": "Are locals prepared enough?",
        "option_a": "Prepared",
        "option_b": "Need more",
    },
    "AUSTRALIA": {
        "question": "Good move or wrong call?",
        "option_a": "Good move",
        "option_b": "Wrong call",
    },
}


def _normalize_cta_poll(
    raw_poll: Any,
    fallback_question: str,
    category: str,
) -> Dict[str, str]:
    """
    Normalize a story-specific `{question, option_a, option_b}` poll object with clean
    word-length limits and a category-based fallback whenever omitted or incomplete.
    """
    defaults = _DEFAULT_CTA_POLL_BY_CATEGORY.get(
        str(category or "AUSTRALIA").upper(),
        _DEFAULT_CTA_POLL_BY_CATEGORY["AUSTRALIA"],
    )
    poll_dict = raw_poll if isinstance(raw_poll, dict) else {}

    raw_q = strip_source_and_credit_links(
        str(poll_dict.get("question") or fallback_question or defaults["question"])
    ).strip()
    q_clean = _clamp_words(raw_q, 7).rstrip(".,!;:")
    if not q_clean:
        q_clean = defaults["question"]
    elif not q_clean.endswith("?"):
        q_clean = f"{q_clean}?"

    opt_a = _clamp_words(
        strip_source_and_credit_links(str(poll_dict.get("option_a") or "")), 3
    ).strip(" .,!?:;-")
    opt_b = _clamp_words(
        strip_source_and_credit_links(str(poll_dict.get("option_b") or "")), 3
    ).strip(" .,!?:;-")

    if not opt_a:
        opt_a = defaults["option_a"]
    if not opt_b or opt_b.lower() == opt_a.lower():
        opt_b = defaults["option_b"]
        if opt_b.lower() == opt_a.lower():
            opt_b = "Disagree"

    return {
        "question": q_clean,
        "option_a": opt_a[:22],
        "option_b": opt_b[:22],
    }


def _normalize_storyboard_scenes(
    raw_scenes: Any,
    hook: str,
    cta_question: str,
    key_takeaway: str,
    category: str,
    cta_poll: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    """
    Guarantee 4-5 crisp storyboard scenes with:
    - Strictly alternating `bg_theme` (`navy` <-> `alabaster`)
    - Strictly non-repeating consecutive `visual_module` choices
    - Final scene always `StampOutro`
    - Valid `accent_color`, `sam_pose`, `sfx`, and balanced total duration (40-55s, cap <= 58s)
    """
    scenes_in = [s for s in (raw_scenes or []) if isinstance(s, dict)][:8]
    if not scenes_in:
        raise ValueError("Gemini storyboard returned zero beats; refusing to inject repetitive filler templates.")

    # Ensure the final beat is Payoff/CTA (StampOutro) without inventing repetitive body filler beats
    last_mod = _normalize_module_name(scenes_in[-1].get("visual_module"), "")
    if last_mod != "StampOutro":
        if len(scenes_in) < 8:
            scenes_in.append(
                {
                    "beat_role": "Payoff/CTA",
                    "target_duration_sec": 5.5,
                    "duration_sec": 5.5,
                    "bg_theme": "navy",
                    "accent_color": "amber",
                    "visual_module": "StampOutro",
                    "visual_meaning_query": _sanitize_visual_meaning_query("", key_takeaway or hook, hook),
                    "preferred_framing": "wide",
                    "forbidden_keywords": ["generic background", "abstract loop"],
                    "on_screen_data": {
                        "headline": "OZ UNPACKED",
                        "subtitle": key_takeaway,
                        "cta_question": cta_question,
                    },
                    "sam_pose": "celebrating",
                    "camera_move": "pull_back_reveal",
                    "transition_in": "circular_iris",
                    "sfx": "stamp",
                    "narration_text": f"{cta_question} Follow Oz Unpacked for your daily Australian news.",
                    "voiceover_text": f"{cta_question} Follow Oz Unpacked for your daily Australian news.",
                }
            )
        else:
            scenes_in[-1]["visual_module"] = "StampOutro"
            scenes_in[-1]["beat_role"] = "Payoff/CTA"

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
    prev_camera = ""
    prev_transition = ""
    prev_motion_style = ""
    used_body_modules: List[str] = []
    total_scenes = len(scenes_in)

    # Rotate opening bg_theme subtly using raw scene 0 preference (navy or alabaster), then strictly alternate
    start_light = str(scenes_in[0].get("bg_theme") or "").strip().lower() == "alabaster"

    for idx, raw in enumerate(scenes_in):
        is_first = idx == 0
        is_last = idx == total_scenes - 1

        # 1. Strict alternating bg_theme: navy <-> alabaster
        bg_theme = ("alabaster" if idx % 2 == 0 else "navy") if start_light else ("navy" if idx % 2 == 0 else "alabaster")

        # 2. Valid accent_color
        accent = str(raw.get("accent_color") or base_accent).strip().lower()
        if accent not in VALID_ACCENT_COLORS:
            accent = VALID_ACCENT_COLORS[idx % len(VALID_ACCENT_COLORS)]

        # 3. Valid non-repeating visual_module (preferring Hybrid MediaKenBurns + 7 Advanced SVG/Physics modules)
        if is_last:
            module = "StampOutro"
        else:
            fallback_mod = "MediaKenBurns" if is_first else ADVANCED_BODY_MODULES[idx % len(ADVANCED_BODY_MODULES)]
            module = _normalize_module_name(raw.get("visual_module"), fallback=fallback_mod)
            if module == "StampOutro":
                module = fallback_mod
            if module == prev_module:
                candidates = [m for m in ADVANCED_BODY_MODULES if m != prev_module and m not in used_body_modules]
                if not candidates:
                    candidates = [m for m in BODY_VISUAL_MODULES if m != prev_module]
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

        scene_poll = (
            _normalize_cta_poll(
                osd_raw.get("cta_poll") or cta_poll,
                fallback_question=scene_cta or cta_question,
                category=category,
            )
            if (is_last or module == "StampOutro")
            else None
        )
        if scene_poll:
            scene_cta = scene_poll["question"]

        sam_note = _clamp_words(strip_source_and_credit_links(str(osd_raw.get("sam_note") or "")), 6)
        map_cities = [
            strip_source_and_credit_links(str(c)).strip()[:18]
            for c in (osd_raw.get("map_cities") or [])
            if str(c).strip()
        ][:6]
        raw_prop = str(osd_raw.get("prop_focus") or "").strip().lower()
        prop_focus = raw_prop if raw_prop in VALID_PROP_FOCUSES else ("passport_stamp" if module == "FloatingPropCollage" else "")

        # 6. Beat role, narration_text, visual_meaning_query, preferred_framing, forbidden_keywords & target_duration_sec
        raw_vo = str(raw.get("narration_text") or raw.get("voiceover_text") or "").strip()
        vo = polish_narration_for_voiceover(raw_vo)
        if not vo:
            vo = (
                f"{cta_question} Follow Oz Unpacked for your daily Australian news."
                if is_last
                else f"{headline}. {subtitle}".strip(". ") + "."
            )

        raw_role = str(raw.get("beat_role") or "").strip()
        if is_first:
            beat_role = "Hook"
        elif is_last:
            beat_role = "Payoff/CTA"
        elif raw_role:
            beat_role = raw_role[:28]
        else:
            beat_role = f"Core Fact {idx}"

        try:
            raw_dur = raw.get("target_duration_sec") or raw.get("duration_sec") or (5.5 if is_last else 7.0)
            dur = float(raw_dur)
        except (TypeError, ValueError):
            dur = 5.5 if is_last else 7.0
        dur = round(max(3.5, min(12.0, dur)), 2)

        visual_meaning_query = _sanitize_visual_meaning_query(
            str(raw.get("visual_meaning_query") or ""),
            narration_text=vo,
            headline=headline,
        )
        preferred_framing = _normalize_preferred_framing(
            raw.get("preferred_framing"),
            is_first=is_first,
            is_last=is_last,
        )
        forbidden_keywords = _normalize_forbidden_keywords(raw.get("forbidden_keywords"))

        raw_ms = str(raw.get("motion_style") or "").strip().lower()
        if raw_ms not in VALID_MOTION_STYLES or raw_ms == prev_motion_style:
            if primary_stat and prev_motion_style != "stat_counter_pop" and not is_last:
                motion_style = "stat_counter_pop"
            elif is_first and prev_motion_style != "kinetic_zoom":
                motion_style = "kinetic_zoom"
            elif is_last and prev_motion_style != "headline_wipe":
                motion_style = "headline_wipe"
            else:
                ms_cands = [m for m in VALID_MOTION_STYLES if m != prev_motion_style]
                motion_style = ms_cands[idx % len(ms_cands)]
        else:
            motion_style = raw_ms

        highlight_words = _normalize_highlight_words(
            raw.get("highlight_words"),
            narration_text=vo,
            primary_stat=primary_stat,
        )

        normalized.append(
            {
                "scene_index": idx,
                "beat_role": beat_role,
                "narration_text": vo,
                "visual_meaning_query": visual_meaning_query,
                "target_duration_sec": dur,
                "preferred_framing": preferred_framing,
                "motion_style": motion_style,
                "highlight_words": highlight_words,
                "forbidden_keywords": forbidden_keywords,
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
                    "cta_poll": scene_poll,
                    "sam_note": sam_note,
                    "map_cities": map_cities,
                    "prop_focus": prop_focus,
                },
                "sam_pose": sam_pose,
                "camera_move": camera_move,
                "transition_in": transition_in,
                "sfx": sfx,
                "voiceover_text": vo,
            }
        )
        prev_module = module
        prev_camera = camera_move
        prev_transition = transition_in
        prev_motion_style = motion_style

    # Enforce hard voiceover word cap across scenes (<= 142 words -> safely <= 58s)
    total_words = sum(len(s["narration_text"].split()) for s in normalized)
    if total_words > MAX_REEL_VOICEOVER_WORDS:
        scale = MAX_REEL_VOICEOVER_WORDS / total_words
        for s in normalized:
            target_w = max(8, int(len(s["narration_text"].split()) * scale))
            words = s["narration_text"].split()
            if len(words) > target_w:
                clipped = " ".join(words[:target_w]).rstrip(",;:-") + "."
                s["narration_text"] = clipped
                s["voiceover_text"] = clipped

    # Clamp sum of planned durations cleanly to <= 55.0s
    total_dur = sum(s["target_duration_sec"] for s in normalized)
    if total_dur > 55.0:
        ratio = 54.0 / total_dur
        for s in normalized:
            clamped = round(max(3.5, s["target_duration_sec"] * ratio), 2)
            s["target_duration_sec"] = clamped
            s["duration_sec"] = clamped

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

    normalized_poll = _normalize_cta_poll(
        data.get("cta_poll"),
        fallback_question=cta_clean,
        category=category,
    )
    data["cta_poll"] = normalized_poll
    data["cta_question"] = normalized_poll["question"]

    raw_takeaway = strip_source_and_credit_links(str(data.get("key_takeaway") or "")).strip()
    if not raw_takeaway:
        raw_takeaway = _clamp_words(str(article.get("summary") or hook), 12)
    data["key_takeaway"] = _clamp_words(raw_takeaway, 12)

    scenes = _normalize_storyboard_scenes(
        raw_scenes=data.get("scenes") or data.get("storyboard_scenes"),
        hook=hook,
        cta_question=normalized_poll["question"],
        key_takeaway=data["key_takeaway"],
        category=category,
        cta_poll=normalized_poll,
    )
    data["scenes"] = scenes
    data["storyboard_scenes"] = scenes
    data["slides"] = _build_legacy_slides_from_storyboard(scenes)

    combined_vo = " ".join(s["narration_text"] for s in scenes if s.get("narration_text")).strip()
    data["voiceover_script"] = combined_vo
    data["broll_keywords"] = _normalize_broll_keywords(data.get("broll_keywords"), scenes=scenes)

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
    for fb_model in (FALLBACK_GEMINI_MODEL, SECONDARY_FALLBACK_GEMINI_MODEL):
        if fb_model not in candidate_models:
            candidate_models.append(fb_model)

    body_excerpt = str(article.get("full_text") or article.get("summary") or "")[:1800]

    prompt = f"""
You are the lead motion-graphics director and broadcast scriptwriter for "Oz Unpacked",
a crisp Vox/TLDR-style Australian news infographic Reel & Shorts studio.

Turn the following Australian news article into a **Fast-Paced Dynamic Motion Graphics JSON Storyboard**
with **6 to 7 crisp visual beats** (~4-7 seconds per beat) targeting **38 to 52 seconds** total (strictly under 58s!).

PUBLISHED: {article.get("published", "Recent")}
HEADLINE: {article.get("title", "")}
ARTICLE FACTS:
{body_excerpt}

STRICT STORYBOARD RULES:
1. FACTUAL ACCURACY ONLY: Use strictly real figures, dates, names, and locations from the
   article above. NEVER invent stats or quotes. If no number exists, leave `primary_stat` as "".
2. `category`: Strictly ONE of `"BREAKING"`, `"FINANCE"`, `"VISA_LAW"`, `"WEATHER"`, `"AUSTRALIA"`.
3. `scenes`: Break the script into **5 to 7 ordered semantic beats** (`Hook`, `Context` / `Core Fact 1..N`, `Payoff/CTA`) targeting **38 to 52 seconds** total.
   CRITICAL BEAT-BY-BEAT VISUAL PLANNING RULES (NO single generic visual query for the whole reel!):
   - Every single beat MUST define:
     * `beat_role`: `"Hook"`, `"Context"`, `"Core Fact 1"`, `"Core Fact 2"`, ..., `"Payoff/CTA"`.
     * `narration_text` (and mirror in `voiceover_text`): punchy Australian broadcast narration for THIS beat (14-22 words for body beats; 9-14 words for final Payoff/CTA; total 100-132 words; plain spoken text only, zero markdown/emojis/hashtags).
     * `visual_meaning_query`: a **unique, concrete subject + action + setting** that literally depicts THIS beat's `narration_text` (e.g. `"homeowner reading mortgage statement at kitchen table"`, `"commuters walking through sydney train barrier"`, `"supermarket shopper checking grocery shelf prices"`). ZERO abstract buzzwords (`"economy"`, `"success"`, `"cityscape"`, `"australia"`, `"finance"`, `"generic"`, `"background"`). Every beat's query MUST differ from all other beats!
     * `target_duration_sec` (and mirror in `duration_sec`): realistic spoken length for this beat (3.5-11.0s).
     * `preferred_framing`: strictly ONE of `"close-up"`, `"wide"`, or `"motion"` (all shot for 9:16 vertical video).
     * `motion_style` (NEVER repeat back-to-back!): strictly ONE of `"kinetic_zoom"`, `"parallax_pan"`, `"stat_counter_pop"` (use when `primary_stat` has a real number!), `"split_reveal"`, or `"headline_wipe"`.
     * `highlight_words`: 2 to 3 high-impact keywords or exact numbers from THIS beat's `narration_text` to accent-highlight in the kinetic captions (e.g. `["40°C", "Christmas", "ease"]`).
     * `forbidden_keywords`: 3 to 6 concrete off-topic stock terms to block for THIS beat (e.g. `["cryptocurrency", "wall street", "us dollar", "beach vacation"]`).
   - **`bg_theme` MUST ALTERNATE strictly**: `"navy"` (#0F172A) <-> `"alabaster"` (#F8FAFC) every beat!
   - **`accent_color`**: `"mint"` (#10B981), `"coral"` (#F43F5E), or `"amber"` (#F59E0B).
   - **`visual_module` (NEVER repeat back-to-back!)**: Alternate beat-matched 9:16 vertical B-roll (`"MediaKenBurns"`) with Advanced SVG/Physics modules (include `"MediaKenBurns"` on at least 2 to 3 non-consecutive body beats, e.g. Beat 0 Hook and Beat 2 Core Fact, so each beat showcases a distinct 9:16 vertical clip matching its `visual_meaning_query`):
     * `"MediaKenBurns"`: Full-bleed beat-matched 9:16 vertical B-roll (or real news photo on Hook only if video unavailable) inside Virtual Camera + animated floating stat & kinetic corner sweeps.
     * `"PhysicsCoinGate"`: Hydraulic sliding threshold gate + parabolic arcing coins + rolling scoreboard (`secondary_stat` -> `primary_stat`).
     * `"InteractiveAusMap"`: Stylized Australia SVG map zooming across cities/states with radar pins & dashed arcs (set `map_cities` e.g. `["Sydney", "Melbourne", "Brisbane", "Adelaide", "Perth"]`).
     * `"LiveLineChart"`: SVG `strokeDashoffset` live curve + moving dot tooltip (3-5 ordered numeric `items`).
     * `"AnimatedBarRace"`: Elastic overshoot bars with live rolling counters & winner shimmer sweep.
     * `"CardFanDeck"`: 3D-perspective flipping cards with glass shimmer sweep (2-3 `items`).
     * `"FloatingPropCollage"`: Custom animated vector props (`prop_focus`: `"passport_stamp"`, `"spinning_coin"`, `"ticking_clock"`, `"aeroplane"`, or `"gavel"`).
     * `"SplitTimeline"`: Continuous SVG timeline rail drawing downward with popping milestone nodes.
     * Final Scene: ALWAYS `"StampOutro"` (articulated celebrating Sam + slamming `OZ UNPACKED` stamp + story-specific A/B debate poll CTA).
   - **`cta_poll`** (top-level AND on the final `StampOutro` scene's `on_screen_data`): Include `{{"question": "<max 7 words?>", "option_a": "<1-3 words>", "option_b": "<1-3 words>"}}` directly tied to this story (e.g., `"Fair or too strict?"` -> `"Fair"` / `"Too strict"`).
   - **ARTICULATED SAM, CAMERA & TRANSITIONS (never repeat back-to-back!)**:
     * `sam_pose`: `"walking_in"`, `"pointing_at_graph"`, `"surprised_jump"`, `"thinking_tilt"`, or `"celebrating"` + crisp 2-5 word `sam_note`.
     * `camera_move`: `"zoom_into_data"`, `"map_flyin"`, `"pan_across"`, `"pull_back_reveal"`, or `"orbit_focus"`.
     * `transition_in`: `"diagonal_slash"`, `"circular_iris"`, `"whip_pan"`, `"morph_wipe"`, or `"zoom_through"`.
     * `sfx`: `"whoosh"`, `"chime"`, `"pop"`, `"stamp"` (best for StampOutro), or `"ding"`.
4. `broll_keywords`: Mirror the distinct concrete `visual_meaning_query` values from your body beats (NO abstract buzzwords, NO publisher names).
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
        "Generated %d-scene semantic storyboard: category=%s, modules=%s, themes=%s, total_words=%d",
        len(payload["storyboard_scenes"]),
        payload["category"],
        modules,
        themes,
        len(payload["voiceover_script"].split()),
    )
    payload["gemini_model"] = getattr(interaction, "model", None) or primary_model
    return payload


def refine_beat_visual_query(
    narration_text: str,
    failed_query: str,
    forbidden_keywords: Optional[List[str]] = None,
    category: str = "AUSTRALIA",
    article_title: str = "",
) -> Dict[str, Any]:
    """
    Re-query Gemini with a focused semantic refinement prompt when a beat's initial
    stock media search returns no clip passing strict 9:16 + duration + relevance gates.
    Never falls back to generic buzzwords; falls back deterministically to concrete
    narration nouns only if GEMINI_API_KEY is unset or the API call fails.
    """
    existing_forbidden = _normalize_forbidden_keywords(forbidden_keywords)
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if api_key:
        primary_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
        candidate_models = [primary_model]
        for fb_model in (FALLBACK_GEMINI_MODEL, SECONDARY_FALLBACK_GEMINI_MODEL):
            if fb_model not in candidate_models:
                candidate_models.append(fb_model)

        prompt = (
            "You are a stock-footage researcher for an Australian 9:16 vertical news reel.\n"
            "The previous visual search query returned ZERO usable 9:16 vertical video clips.\n"
            f"STORY TITLE: {article_title}\n"
            f"CATEGORY: {category}\n"
            f"BEAT NARRATION: {narration_text}\n"
            f"FAILED QUERY: {failed_query}\n"
            f"ALREADY FORBIDDEN: {', '.join(existing_forbidden)}\n\n"
            "Return a strict JSON object with a DIFFERENT, highly filmable, concrete stock video query "
            "(subject + action + setting, 2-4 simple English words that real Pexels/Pixabay vertical videos have), "
            "a preferred_framing ('close-up', 'wide', or 'motion'), and 3-6 forbidden_keywords. "
            "ZERO abstract buzzwords (no 'economy', 'success', 'cityscape', 'generic', 'australia')."
        )
        for model_name in candidate_models:
            try:
                client = genai.Client(
                    api_key=api_key,
                    http_options=types.HttpOptions(
                        timeout=18_000,
                        retry_options=types.HttpRetryOptions(attempts=1),
                    ),
                )
                interaction = client.interactions.create(
                    model=model_name,
                    input=prompt,
                    response_format={
                        "type": "text",
                        "mime_type": "application/json",
                        "schema": RefinedVisualQuery.model_json_schema(),
                    },
                    generation_config={"thinking_level": "low"},
                    timeout=18.0,
                )
                if interaction and interaction.output_text:
                    refined = RefinedVisualQuery.model_validate_json(interaction.output_text)
                    q = _sanitize_visual_meaning_query(refined.visual_meaning_query, narration_text=narration_text)
                    if q and q.lower() != failed_query.strip().lower():
                        merged_forb = _normalize_forbidden_keywords(existing_forbidden + refined.forbidden_keywords)
                        return {
                            "visual_meaning_query": q,
                            "preferred_framing": _normalize_preferred_framing(refined.preferred_framing),
                            "forbidden_keywords": merged_forb,
                            "refined_by": f"gemini:{model_name}",
                        }
            except Exception as exc:
                logger.warning(
                    "Gemini '%s' beat visual query refinement failed (%s); trying next fallback.",
                    model_name,
                    type(exc).__name__,
                )

    # Deterministic concrete noun extraction from narration_text (excluding failed query tokens)
    failed_tokens = set(re.sub(r"[^a-z0-9]+", " ", str(failed_query or "").lower()).split())
    alt_tokens: List[str] = []
    for tok in re.sub(r"[^a-z0-9]+", " ", str(narration_text or "").lower()).split():
        if (
            len(tok) < 3
            or tok in _QUERY_STOPWORDS
            or tok in ABSTRACT_BUZZWORDS
            or tok in failed_tokens
            or tok.isdigit()
        ):
            continue
        if tok not in alt_tokens:
            alt_tokens.append(tok)
        if len(alt_tokens) >= 4:
            break
    fallback_q = " ".join(alt_tokens).strip() or _sanitize_visual_meaning_query("", narration_text=narration_text)
    return {
        "visual_meaning_query": fallback_q,
        "preferred_framing": "motion",
        "forbidden_keywords": existing_forbidden,
        "refined_by": "deterministic_narration_extract",
    }
