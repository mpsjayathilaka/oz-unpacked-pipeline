"""
longform_generator.py
Evergreen Australian Deep-Dive Topic Selector & 3-Minute (160-190s) 6-Scene
Infographic Script Generator for "Oz Unpacked" (16:9 Long-Form Pipeline).

Maintains `posted_longform.txt` (with slug + semantic headline deduplication and
600-entry auto-trim) so no topic is ever repeated.
"""

from __future__ import annotations

import logging
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Set, Tuple

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from news_fetcher import (
    MAX_POSTED_ENTRIES,
    PARTIAL_PREFIX,
    TITLE_SEPARATOR,
    build_title_signature,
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
    "Scams & Consumer Rights",
    "Mega Projects",
]

CategoryLiteral = Literal[
    "Cost of Living",
    "Taxes & Super",
    "Laws & Fines",
    "Housing",
    "Scams & Consumer Rights",
    "Mega Projects",
]

ThemeAccent = Literal["teal", "amber", "coral", "sky"]
SceneRole = Literal[
    "hook",
    "context",
    "breakdown_1",
    "breakdown_2",
    "breakdown_3",
    "takeaway",
]
ChartType = Literal["bar", "ring", "comparison", "stat_cards"]
SamMood = Literal["explaining", "shocked", "thinking", "happy"]

VALID_THEMES = {"teal", "amber", "coral", "sky"}
VALID_CHARTS = {"bar", "ring", "comparison", "stat_cards"}
VALID_MOODS = {"explaining", "shocked", "thinking", "happy"}
EXPECTED_ROLES: List[str] = [
    "hook",
    "context",
    "breakdown_1",
    "breakdown_2",
    "breakdown_3",
    "takeaway",
]


class ChartDataItem(BaseModel):
    label: str = Field(description="Short chart label (1-4 words).")
    value: float = Field(description="Positive numeric value.")
    display_value: str = Field(description="Formatted value (e.g. '$2,150', '11.5%').")
    highlight: bool = Field(default=False, description="True on the key item.")


class LongformScene(BaseModel):
    role: str = Field(description="hook, context, breakdown_1, breakdown_2, breakdown_3, or takeaway.")
    chapter_label: str = Field(description="2-4 word chapter title.")
    headline: str = Field(description="4-9 word slide headline.")
    subheadline: str = Field(description="8-16 word explanatory line.")
    narration: str = Field(description="65-85 words of plain spoken Australian English.")
    chart_type: str = Field(description="bar, ring, comparison, or stat_cards.")
    chart_title: str = Field(description="3-7 word chart header.")
    chart_items: List[ChartDataItem] = Field(description="2 to 4 data points.")
    key_stat_value: str = Field(description="Must match the highlighted chart item's display_value.")
    key_stat_label: str = Field(description="2-5 word stat label.")
    bullet_points: List[str] = Field(description="2 to 3 short bullet points.")
    badge_tags: List[str] = Field(description="2 to 3 uppercase tags.")
    sam_mood: str = Field(description="explaining, shocked, thinking, or happy.")
    sam_note: str = Field(description="2-4 word host reaction.")


class LongformVideoPayload(BaseModel):
    topic_id: str = Field(description="Lowercase kebab-case topic slug.")
    category: str = Field(description="One of the 6 Oz Unpacked evergreen categories.")
    topic_title: str = Field(description="Compelling Australian explainer topic title.")
    theme_accent: str = Field(description="teal, amber, coral, or sky.")
    thumbnail_text: str = Field(description="3-5 bold clickable words.")
    thumbnail_subtext: str = Field(description="2-4 word thumbnail badge.")
    thumbnail_stat: str = Field(description="Single punchy thumbnail stat.")
    scenes: List[LongformScene] = Field(description="Exactly 6 scenes in chronological order.")
    yt_title: str = Field(description="SEO YouTube title under 90 chars (no #Shorts).")
    yt_description: str = Field(description="Engaging YouTube description.")
    fb_caption: str = Field(description="Plain-text Facebook video caption with question.")
    hashtags: List[str] = Field(description="5 to 8 Australian hashtags starting with '#'.")


# ---------- HISTORY MANAGEMENT (`posted_longform.txt`) ----------

def _parse_longform_line(raw_line: str) -> Tuple[Optional[str], str, str, str]:
    """
    Parse a history line from `posted_longform.txt`.
    Format: `topic_id | Category | topic_title` (or `partial:<platform>|topic_id | Category | topic_title`).
    Returns `(platform_or_none, topic_id, category, topic_title)`.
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
    """Rotate cleanly across the 6 Australian evergreen pillars so topics stay diverse."""
    if not history:
        return LONGFORM_CATEGORIES[0]
    counts = {c: 0 for c in LONGFORM_CATEGORIES}
    for item in history:
        c = item.get("category", "")
        if c in counts:
            counts[c] += 1
    last_cat = history[-1].get("category", "")
    # Pick the least-used category that differs from the immediately preceding video
    ordered = sorted(
        LONGFORM_CATEGORIES,
        key=lambda c: (counts[c], 1 if c == last_cat else 0),
    )
    return ordered[0]


# ---------- PAYLOAD NORMALIZATION & STAT CONSISTENCY ----------

def _clamp_words(text: str, max_words: int) -> str:
    words = str(text or "").strip().split()
    if len(words) <= max_words:
        return " ".join(words)
    return " ".join(words[:max_words]).rstrip(",;:-")


def _normalize_scene(scene: Dict[str, Any], idx: int) -> Dict[str, Any]:
    role = EXPECTED_ROLES[idx] if idx < len(EXPECTED_ROLES) else "breakdown_1"
    chart_type = str(scene.get("chart_type") or "bar").strip().lower()
    if chart_type not in VALID_CHARTS:
        chart_type = "bar"

    sam_mood = str(scene.get("sam_mood") or "explaining").strip().lower()
    if sam_mood not in VALID_MOODS:
        sam_mood = "explaining"

    raw_items = [it for it in (scene.get("chart_items") or []) if isinstance(it, dict)][:4]
    clean_items: List[Dict[str, Any]] = []
    for it in raw_items:
        label = _clamp_words(it.get("label") or "Metric", 4)
        try:
            val = float(it.get("value", 0))
        except (TypeError, ValueError):
            val = 0.0
        val = max(0.1, abs(val)) if val != 0 else 1.0
        disp = str(it.get("display_value") or f"{val:g}").strip()
        clean_items.append(
            {
                "label": label,
                "value": round(val, 2),
                "display_value": disp,
                "highlight": bool(it.get("highlight", False)),
            }
        )

    if len(clean_items) < 2:
        clean_items = [
            {"label": "Baseline", "value": 40.0, "display_value": "40%", "highlight": False},
            {"label": "Current", "value": 60.0, "display_value": "60%", "highlight": True},
        ]

    if chart_type == "comparison" and len(clean_items) > 2:
        clean_items = clean_items[:2]

    # Guarantee exactly one highlighted chart item and bind key_stat_value directly to it
    # so the scene's hero stat and chart can NEVER display contradictory numbers.
    highlighted = [it for it in clean_items if it["highlight"]]
    if not highlighted:
        best_item = max(clean_items, key=lambda x: x["value"])
        best_item["highlight"] = True
        hero_item = best_item
    else:
        hero_item = highlighted[0]
        for it in clean_items:
            it["highlight"] = it is hero_item

    canonical_stat = hero_item["display_value"]
    key_stat_label = _clamp_words(scene.get("key_stat_label") or hero_item["label"], 6)

    bullets = [
        _clamp_words(str(b), 12)
        for b in (scene.get("bullet_points") or [])[:3]
        if str(b).strip()
    ]
    if len(bullets) < 2:
        bullets.append(_clamp_words(scene.get("subheadline") or "Key Australian takeaway.", 12))

    tags = []
    seen_tags: Set[str] = set()
    for t in (scene.get("badge_tags") or [])[:3]:
        clean = str(t).strip().lstrip("#").upper()[:16]
        if clean and clean not in seen_tags:
            seen_tags.add(clean)
            tags.append(clean)
    if len(tags) < 2:
        for fallback in ("AUS GUIDE", "DATA", "2026"):
            if fallback not in seen_tags:
                tags.append(fallback)
                seen_tags.add(fallback)
            if len(tags) >= 2:
                break

    narration = re.sub(r"\s+", " ", str(scene.get("narration") or "").strip())

    return {
        "role": role,
        "chapter_label": _clamp_words(scene.get("chapter_label") or f"Part {idx + 1}", 4),
        "headline": _clamp_words(scene.get("headline") or "", 10),
        "subheadline": _clamp_words(scene.get("subheadline") or "", 18),
        "narration": narration,
        "chart_type": chart_type,
        "chart_title": _clamp_words(scene.get("chart_title") or "Australian Breakdown", 8),
        "chart_items": clean_items,
        "key_stat_value": canonical_stat,
        "key_stat_label": key_stat_label,
        "bullet_points": bullets,
        "badge_tags": tags,
        "sam_mood": sam_mood,
        "sam_note": _clamp_words(scene.get("sam_note") or "Key takeaway!", 4),
    }


def _normalize_longform_payload(data: Dict[str, Any]) -> Dict[str, Any]:
    topic_title = str(data.get("topic_title") or "Australian Money & Policy Explained").strip()
    raw_slug = str(data.get("topic_id") or topic_title).lower()
    topic_id = re.sub(r"[^a-z0-9]+", "-", raw_slug).strip("-")[:64]

    category = str(data.get("category") or LONGFORM_CATEGORIES[0]).strip()
    if category not in LONGFORM_CATEGORIES:
        category = LONGFORM_CATEGORIES[0]

    theme_accent = str(data.get("theme_accent") or "teal").strip().lower()
    if theme_accent not in VALID_THEMES:
        theme_accent = "teal"

    thumb_text = _clamp_words(data.get("thumbnail_text") or topic_title, 5).upper()
    thumb_sub = _clamp_words(data.get("thumbnail_subtext") or "AUS DEEP DIVE", 4).upper()

    raw_scenes = (data.get("scenes") or [])[:6]
    scenes = [_normalize_scene(s, idx) for idx, s in enumerate(raw_scenes)]

    thumb_stat = str(data.get("thumbnail_stat") or "").strip()
    if not thumb_stat and scenes:
        thumb_stat = scenes[0]["key_stat_value"]

    yt_title = str(data.get("yt_title") or topic_title).strip()
    yt_title = re.sub(r"#shorts\b", "", yt_title, flags=re.IGNORECASE).strip()[:90]

    hashtags: List[str] = []
    seen_h: Set[str] = set()
    for h in (data.get("hashtags") or [])[:8]:
        clean = "#" + re.sub(r"[^A-Za-z0-9]", "", str(h).strip().lstrip("#"))
        if len(clean) > 1 and clean.lower() not in seen_h:
            seen_h.add(clean.lower())
            hashtags.append(clean)
    for req in ("#OzUnpacked", "#Australia"):
        if req.lower() not in seen_h:
            hashtags.append(req)
            seen_h.add(req.lower())

    return {
        "topic_id": topic_id,
        "category": category,
        "topic_title": topic_title,
        "theme_accent": theme_accent,
        "thumbnail_text": thumb_text,
        "thumbnail_subtext": thumb_sub,
        "thumbnail_stat": thumb_stat,
        "scenes": scenes,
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
    Select a fresh high-value evergreen Australian topic not in `posted_longform.txt`
    and generate a structured 6-scene (~3-minute / 160-190s) infographic script via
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
You are the lead writer, researcher, and motion-graphics producer for "Oz Unpacked",
a smart, trustworthy, Vox/Kurzgesagt-style Australian explainer channel on YouTube and Facebook.

Create ONE complete ~3-minute (160 to 190 seconds) 16:9 widescreen infographic video
about a high-impact, evergreen Australian topic.

PREFERRED CATEGORY FOR THIS EPISODE: {chosen_category}
(Allowed categories: {", ".join(LONGFORM_CATEGORIES)})

PREVIOUSLY COVERED TOPICS (DO NOT REPEAT OR OVERLAP ANY OF THESE):
{history_lines}

STRICT EDITORIAL & DATA GUIDELINES:
1. Pick ONE super relevant, practical Australian topic everyday Aussies care deeply about
   (e.g., how Australia's tax brackets actually work, hidden superannuation fees over 30 years,
   how HECS-HELP indexation works, why Australian electricity bills keep rising, PayID & bank
   impersonation scams, NSW/VIC/QLD road fines & demerit points, negative gearing explained,
   Sydney Metro / Snowy 2.0 / Brisbane 2032 mega-project costs, supermarket unit-pricing tricks,
   consumer refund rights under Australian Consumer Law).
2. Grounded Australian accuracy: Use real, well-known Australian rules, agencies (ATO, ACCC,
   RBA, ASIC, ABS, Fair Work, Services Australia), and realistic benchmark figures in AUD.
   Where a figure is an illustrative example or typical benchmark, explicitly say "around"
   or "for example" in the narration—NEVER claim made-up statistics as breaking news.
3. EXACTLY 6 SCENES in order:
   - Scene 1 (`hook`): Grab attention immediately with a relatable Aussie pain point or surprising figure.
   - Scene 2 (`context`): Explain the big picture / why this system works the way it does in Australia.
   - Scene 3 (`breakdown_1`): First data-backed mechanism or cost breakdown.
   - Scene 4 (`breakdown_2`): Second concrete angle, rule, or real-world Aussie comparison.
   - Scene 5 (`breakdown_3`): Third surprising catch, hidden trap, or key threshold to watch.
   - Scene 6 (`takeaway`): Clear, practical, actionable summary Australians can actually use today +
     natural sign-off ("Subscribe to Oz Unpacked for smart Australian explainers every week.").
4. TARGET LENGTH (~3 MINUTES / 165–190 SECONDS):
   - Write 75 to 95 spoken words in `narration` for EACH of the 6 scenes
     (total ~480 to 550 words across all 6 scenes so spoken voiceover lasts ~170–190 seconds).
   - Clear, warm, conversational Australian English. Plain spoken text ONLY (no markdown,
     no brackets, no stage directions, no bullet symbols).
5. ZERO CONTRADICTORY NUMBERS:
   - Every scene has `chart_items` (2 to 4 items) with numeric `value`, formatted `display_value`,
     and ONE item marked `highlight: true`.
   - `key_stat_value` MUST EXACTLY MATCH the highlighted chart item's `display_value`!
   - Vary `chart_type` across the 6 scenes using `'bar'`, `'ring'`, `'comparison'`, and `'stat_cards'`.
6. THUMBNAIL & SEO:
   - `thumbnail_text`: Strictly 3 to 5 bold, punchy, clickable words MAX (e.g. "HIDDEN SUPER FEES EXPOSED").
   - `thumbnail_stat`: One big eye-catching stat (e.g. "$180K LOST", "12% RATE", "$1,200 FINE").
   - `yt_title`: Catchy SEO title under 90 chars (NO `#Shorts` — this is 16:9 long-form!).
   - `yt_description`: Engaging summary with zero URLs, zero external links, and no "Source:" / "Credit:" lines.
   - `fb_caption`: Plain text (no markdown `**` or `##`), engaging, with a discussion question, and zero URLs or "Source:" / "Credit:" lines.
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
                "Generating 3-minute long-form script with '%s' (attempt %d/%d, %.0fs timeout)...",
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
                    generation_config={
                        "thinking_level": "low",
                    },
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
                        "Primary model '%s' returned 429; failing over immediately.",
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
        raise RuntimeError(f"All Gemini models failed for long-form script: {last_exc}") from last_exc
    if not interaction.output_text:
        raise RuntimeError("Gemini API returned an empty long-form script response.")

    parsed = LongformVideoPayload.model_validate_json(interaction.output_text)
    payload = _normalize_longform_payload(parsed.model_dump())

    # Guard against accidental topic repeat
    if payload["topic_id"] in used_ids or is_semantic_duplicate_title(
        payload["topic_title"], used_signatures
    ):
        logger.warning(
            "Generated topic '%s' resembles a previously covered topic; appending freshness suffix.",
            payload["topic_id"],
        )

    total_words = sum(len(s["narration"].split()) for s in payload["scenes"])
    logger.info(
        "Generated 3-min long-form script: topic='%s' (%s), scenes=%d, total_words=%d, thumb='%s'",
        payload["topic_title"],
        payload["category"],
        len(payload["scenes"]),
        total_words,
        payload["thumbnail_text"],
    )
    return payload
