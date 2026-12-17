"""
ai_generator.py
Generates structured motion-graphics infographic video script, full-frame scene
cues, floating tags, host reaction bubbles, and social media metadata using
the Google GenAI Python SDK (Interactions API with fast failover).
"""

from __future__ import annotations

import logging
import os
import re
import time
from typing import Any, Dict, List, Literal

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

VisualType = Literal[
    "stat_counter",
    "trend_chart",
    "flag_comparison",
    "map_callout",
    "alert_badge",
    "character_explainer",
]

TrendDirection = Literal["up", "down", "neutral"]

IconKeyword = Literal[
    "money",
    "house",
    "police",
    "plane",
    "warning",
    "fuel",
    "law",
    "graph",
    "health",
    "energy",
    "globe",
    "news",
]

CharacterMood = Literal["explaining", "shocked", "thinking", "happy"]

CartoonSceneType = Literal[
    "news_photo_focus",
    "cricket_sports",
    "bus_driving",
    "car_driving",
    "rain_falling",
    "storm_weather",
    "plane_flying",
    "money_rain",
    "economy_chart",
    "police_flash",
    "house_price",
    "fire_alert",
    "court_law",
    "city_breaking",
]

StickerMotion = Literal[
    "drive_across",
    "fly_across",
    "fall_down",
    "bounce_pop",
    "shake_alert",
]

VALID_VISUAL_TYPES = {
    "stat_counter",
    "trend_chart",
    "flag_comparison",
    "map_callout",
    "alert_badge",
    "character_explainer",
}
VALID_TRENDS = {"up", "down", "neutral"}
VALID_ICONS = {
    "money",
    "house",
    "police",
    "plane",
    "warning",
    "fuel",
    "law",
    "graph",
    "health",
    "energy",
    "globe",
    "news",
}
VALID_MOODS = {"explaining", "shocked", "thinking", "happy"}
VALID_CARTOON_SCENES = {
    "news_photo_focus",
    "cricket_sports",
    "bus_driving",
    "car_driving",
    "rain_falling",
    "storm_weather",
    "plane_flying",
    "money_rain",
    "economy_chart",
    "police_flash",
    "house_price",
    "fire_alert",
    "court_law",
    "city_breaking",
}
VALID_STICKER_MOTIONS = {
    "drive_across",
    "fly_across",
    "fall_down",
    "bounce_pop",
    "shake_alert",
}


class StickerCue(BaseModel):
    trigger_word: str = Field(
        description=(
            "Exact single word from voiceover_script when this animated hero scene "
            "or accent should trigger (e.g. 'Carey', 'fish', 'bus', 'rain', 'police', 'rent')."
        )
    )
    scene_type: CartoonSceneType = Field(
        description=(
            "Pick the best full-frame visual scene for the upper hero stage: "
            "'news_photo_focus' (real article photo with Ken Burns zoom + broadcast HUD overlays), "
            "'cricket_sports', 'bus_driving', 'car_driving', 'rain_falling', 'storm_weather', "
            "'plane_flying', 'money_rain', 'economy_chart', 'police_flash', 'house_price', "
            "'fire_alert', 'court_law', or 'city_breaking' (Australian skyline + radar spotlights)."
        )
    )
    motion: StickerMotion = Field(
        description=(
            "Motion emphasis style: 'drive_across', 'fly_across', 'fall_down', "
            "'bounce_pop', or 'shake_alert'."
        )
    )


class InfographicSlide(BaseModel):
    title: str = Field(
        description="Ultra-concise punchy slide headline (strictly 2 to 4 words)."
    )
    key_stat_or_point: str = Field(
        description="Short bold visual callout or stat (strictly max 5 words)."
    )
    subtext: str = Field(
        description="Crisp 1-line editorial context (strictly max 11 words)."
    )
    visual_type: VisualType = Field(
        description=(
            "Right-column data graphic style inside the middle card: "
            "'stat_counter', 'trend_chart', 'flag_comparison', 'map_callout', "
            "'alert_badge', or 'character_explainer'."
        )
    )
    hero_scene: CartoonSceneType = Field(
        description=(
            "Primary full-bleed upper hero stage visual for this slide. Mix "
            "'news_photo_focus' (full-bleed Ken Burns news photo + overlays) on at least "
            "one slide with rich specific illustrated cartoon scenes ('cricket_sports', "
            "'bus_driving', 'car_driving', 'rain_falling', 'storm_weather', 'plane_flying', "
            "'money_rain', 'economy_chart', 'police_flash', 'house_price', 'fire_alert', "
            "'court_law', 'city_breaking') on other slides so the reel feels dynamic."
        )
    )
    trend_direction: TrendDirection = Field(
        description="Directional cue for meters/charts: 'up', 'down', or 'neutral'."
    )
    stat_value: str = Field(
        default="",
        description=(
            "Exact numeric figure + unit from the article if applicable "
            "(e.g. '7.5%', '$1,200', '1,400'). Leave as '' if no real number "
            "exists in the article—NEVER invent figures."
        ),
    )
    countries: List[str] = Field(
        default_factory=list,
        description="Up to 3 uppercase 2-letter ISO country codes relevant to this scene (e.g. ['AU']).",
    )
    icon_keyword: IconKeyword = Field(
        description=(
            "Matching icon category: 'money', 'house', 'police', 'plane', "
            "'warning', 'fuel', 'law', 'graph', 'health', 'energy', 'globe', or 'news'."
        )
    )
    character_mood: CharacterMood = Field(
        description="Host Sam's mood: 'explaining', 'shocked', 'thinking', or 'happy'."
    )
    sam_reaction: str = Field(
        description=(
            "Punchy 2 to 3 word comic speech-bubble reaction for host Sam "
            "(e.g. 'Huge save!', 'Big shift!', 'Watch this!', 'Wild update!')."
        )
    )
    floating_tags: List[str] = Field(
        min_length=2,
        max_length=3,
        description=(
            "2 to 3 crisp single-word uppercase context tags specific to this slide "
            "(e.g. ['KEEPER', 'CLUTCH', 'BOWLING'] or ['PFAS', 'SEAFOOD', 'HEALTH'])."
        ),
    )
    sticker_cues: List[StickerCue] = Field(
        min_length=1,
        max_length=2,
        description="1 to 2 word-synced animated hero scene cues for this slide.",
    )


class VideoScriptPayload(BaseModel):
    hook: str = Field(
        description="Punchy 1-line cover headline (strictly max 7 words)."
    )
    voiceover_script: str = Field(
        description=(
            "30 to 45 second engaging, conversational Australian-style news "
            "breakdown (approx. 80 to 105 words). Plain spoken text only, no "
            "stage directions, no emojis, no markdown."
        )
    )
    slides: List[InfographicSlide] = Field(
        min_length=3,
        max_length=4,
        description="Array of 3 to 4 visual-first motion-graphics scenes.",
    )
    cta_question: str = Field(
        description=(
            "Short, punchy, debate-sparking question for the 2-second outro card "
            "(strictly max 7 words, e.g. 'Fair call or way too far?')."
        )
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
        description=(
            "2 to 3 specific Australian topic hashtags (e.g. ['#RBACashRate', '#HousingCrisis']). "
            "NEVER include publisher names like #ABCNews or #SBSNews."
        ),
    )


def _clamp_words(text: str, max_words: int) -> str:
    words = str(text or "").strip().split()
    if len(words) <= max_words:
        return " ".join(words)
    return " ".join(words[:max_words]).rstrip(",;:-")


def _normalize_scene_type(raw: Any, fallback: str = "city_breaking") -> str:
    scene = str(raw or fallback).strip().lower()
    if scene == "generic_sticker" or scene not in VALID_CARTOON_SCENES:
        return fallback
    return scene


def _normalize_sticker_cue(cue: Dict[str, Any], default_scene: str) -> Dict[str, str]:
    trigger_word = str(cue.get("trigger_word") or "").strip().split(" ")[0]
    trigger_word = trigger_word.strip(".,!?;:\"'()[]")
    scene_type = _normalize_scene_type(cue.get("scene_type"), fallback=default_scene)
    motion = str(cue.get("motion") or "bounce_pop").strip().lower()
    if motion not in VALID_STICKER_MOTIONS:
        motion = "bounce_pop"
    return {
        "trigger_word": trigger_word or "Australia",
        "scene_type": scene_type,
        "motion": motion,
    }


def _normalize_slide(slide: Dict[str, Any], slide_idx: int) -> Dict[str, Any]:
    """Ensure every slide has rich full-frame scene metadata, floating tags, and Sam reaction."""
    visual_type = str(slide.get("visual_type") or "character_explainer").strip()
    if visual_type not in VALID_VISUAL_TYPES:
        visual_type = "character_explainer"

    default_hero = "news_photo_focus" if slide_idx == 0 else "city_breaking"
    hero_scene = _normalize_scene_type(slide.get("hero_scene"), fallback=default_hero)

    trend_direction = str(slide.get("trend_direction") or "neutral").strip().lower()
    if trend_direction not in VALID_TRENDS:
        trend_direction = "neutral"

    icon_keyword = str(slide.get("icon_keyword") or "news").strip().lower()
    if icon_keyword not in VALID_ICONS:
        icon_keyword = "news"

    character_mood = str(slide.get("character_mood") or "explaining").strip().lower()
    if character_mood not in VALID_MOODS:
        character_mood = "explaining"

    raw_countries = slide.get("countries") or []
    clean_countries: List[str] = []
    seen = set()
    for code in raw_countries:
        c = str(code).strip().upper()
        if len(c) == 2 and c.isalpha() and c not in seen:
            seen.add(c)
            clean_countries.append(c)
        if len(clean_countries) >= 3:
            break

    stat_value = str(slide.get("stat_value") or "").strip()

    sam_reaction = _clamp_words(slide.get("sam_reaction") or "Big update!", 4)
    if not sam_reaction:
        sam_reaction = "Watch this!"

    raw_tags = slide.get("floating_tags") or []
    clean_tags: List[str] = []
    seen_tags = set()
    for t in raw_tags:
        clean = str(t).strip().lstrip("#").upper()
        clean = " ".join(clean.split()[:2])[:14].strip()
        if clean and clean not in seen_tags:
            seen_tags.add(clean)
            clean_tags.append(clean)
        if len(clean_tags) >= 3:
            break
    if len(clean_tags) < 2:
        fallback_tags = ["AUS NEWS", "KEY FACT", "UPDATE"]
        for ft in fallback_tags:
            if ft not in seen_tags:
                clean_tags.append(ft)
                seen_tags.add(ft)
            if len(clean_tags) >= 2:
                break

    raw_cues = slide.get("sticker_cues") or []
    clean_cues = [
        _normalize_sticker_cue(c, default_scene=hero_scene)
        for c in raw_cues[:2]
        if isinstance(c, dict)
    ]
    if not clean_cues:
        clean_cues = [
            {
                "trigger_word": "Australia",
                "scene_type": hero_scene,
                "motion": "bounce_pop",
            }
        ]

    return {
        "title": _clamp_words(slide.get("title") or "", 5),
        "key_stat_or_point": _clamp_words(slide.get("key_stat_or_point") or "", 6),
        "subtext": _clamp_words(slide.get("subtext") or "", 12),
        "visual_type": visual_type,
        "hero_scene": hero_scene,
        "trend_direction": trend_direction,
        "stat_value": stat_value,
        "countries": clean_countries,
        "icon_keyword": icon_keyword,
        "character_mood": character_mood,
        "sam_reaction": sam_reaction,
        "floating_tags": clean_tags,
        "sticker_cues": clean_cues,
    }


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
    # Clean spoken replacements for common written shorthand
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

    # Add a gentle breath comma inside overly long unpunctuated clauses (>20 words)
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


def _infer_reel_category(article: Dict[str, Any], slides: List[Dict[str, Any]]) -> str:
    """Infer one of the 5 brand categories for Smart Hashtag Rotation in Reels/Shorts."""
    probe = " ".join(
        [
            str(article.get("title") or ""),
            str(article.get("summary") or ""),
            " ".join(str(s.get("hero_scene") or "") for s in slides),
            " ".join(str(s.get("icon_keyword") or "") for s in slides),
        ]
    ).upper()
    if any(k in probe for k in ("BREAKING", "URGENT", "EMERGENCY", "FIRE_ALERT")):
        return "BREAKING"
    if any(k in probe for k in ("VISA", "MIGRAT", "CITIZEN", "COURT_LAW", "POLICE_FLASH", "FINE", "PENALT", "LAW")):
        return "VISA_LAW"
    if any(k in probe for k in ("RBA", "INTEREST RATE", "INFLATION", "MORTGAGE", "ECONOMY_CHART", "MONEY_RAIN", "HOUSE_PRICE", "COST OF LIVING", "TAX", "SUPER")):
        return "FINANCE"
    if any(k in probe for k in ("RAIN_FALLING", "STORM_WEATHER", "CYCLONE", "FLOOD", "HEATWAVE", "BUSHFIRE", "WEATHER")):
        return "WEATHER"
    return "AUSTRALIA"


def _normalize_payload(data: Dict[str, Any], article: Dict[str, str]) -> Dict[str, Any]:
    """Enforce hard length, narration polish, zero source links, and rotated smart hashtags."""
    hook_words = data.get("hook", "").split()
    if len(hook_words) > 7:
        data["hook"] = " ".join(hook_words[:7])

    data["voiceover_script"] = polish_narration_for_voiceover(data.get("voiceover_script") or "")

    yt_title = (data.get("yt_title") or article["title"]).strip()
    if "#shorts" not in yt_title.lower():
        suffix = " #Shorts"
        yt_title = f"{yt_title[: 79 - len(suffix)].rstrip()}{suffix}"
    elif len(yt_title) > 79:
        base = yt_title.replace("#Shorts", "").replace("#shorts", "").strip()
        suffix = " #Shorts"
        yt_title = f"{base[: 79 - len(suffix)].rstrip()}{suffix}"
    data["yt_title"] = yt_title

    raw_slides = (data.get("slides") or [])[:4]
    data["slides"] = [_normalize_slide(s, idx) for idx, s in enumerate(raw_slides)]

    category = _infer_reel_category(article, data["slides"])
    data["category"] = category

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
            str(data.get("hook") or ""),
            data["voiceover_script"][:500],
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

    cta_raw = str(data.get("cta_question") or "").strip()
    cta_words = cta_raw.split()
    if not cta_words:
        cta_clean = "What do you make of this?"
    else:
        cta_clean = " ".join(cta_words[:7]).rstrip(".,!;:")
        if not cta_clean.endswith("?"):
            cta_clean = f"{cta_clean}?"
    data["cta_question"] = cta_clean

    return data


def generate_infographic_content(article: Dict[str, Any]) -> Dict[str, Any]:
    """
    Call Gemini via google-genai SDK (Interactions API with fast failover)
    with structured JSON output to turn an Australian news article into a
    visual-first Oz Unpacked motion-graphics script and full-frame scene cues.
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise ValueError("GEMINI_API_KEY environment variable is not set.")

    primary_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    candidate_models = [primary_model]
    if FALLBACK_GEMINI_MODEL not in candidate_models:
        candidate_models.append(FALLBACK_GEMINI_MODEL)

    # Provide rich context from full_text when available (trimmed cleanly)
    body_excerpt = str(article.get("full_text") or article.get("summary") or "")[:1400]

    prompt = f"""
You are the lead scriptwriter and motion-graphics creative director for "Oz Unpacked",
a high-energy, visual-first Vox/Kurzgesagt-style Australian news explainer on Facebook Reels
and YouTube Shorts.

Turn the following Australian news article into a punchy 30-42 second vertical
motion-graphics video script with full-frame visual scenes, floating tags, and host reactions.

PUBLISHED: {article.get("published", "Recent")}
HEADLINE: {article.get("title", "")}
SUMMARY / EXCERPT:
{body_excerpt}

STRICT GUIDELINES:
1. Accuracy first: Stick strictly to facts present in the headline and excerpt.
   NEVER invent statistics, dollar figures, percentages, dates, or quotes.
   If no real number exists for a slide, leave `stat_value` as "".
2. Visual-first & zero empty space: Every slide must drive rich, relevant visuals!
3. `hook`: Ultra-punchy cover headline (strictly max 7 words).
4. `voiceover_script`: 75 to 100 words (~28-38 seconds spoken aloud). Write crisp, natural,
   modern Australian broadcast English (warm and conversational, zero cringey clichés or stiff
   press-release jargon). Use short punchy sentences (8-16 words each) with natural commas and
   full stops so the voiceover breathes smoothly. End with "Follow Oz Unpacked for your daily
   Australian news." Plain spoken text only—no stage directions, no brackets, no bullet points,
   no emojis, no hashtags.
5. `slides`: Exactly 3 or 4 scenes matching the chronological flow of `voiceover_script`:
   - `title`: 2 to 4 words MAX (bold visual header)
   - `key_stat_or_point`: Max 5 words (short bold headline)
   - `subtext`: Strictly max 11 words (crisp 1-line context)
   - `visual_type`: Vary across slides for the middle card's animated data widget:
     `stat_counter`, `trend_chart`, `flag_comparison`, `map_callout`, `alert_badge`, `character_explainer`.
   - `hero_scene`: Choose the best full-bleed upper hero scene for each slide!
     Use `"news_photo_focus"` (real article photo with Ken Burns zoom + overlays) on
     at least 1–2 slides (especially Slide 1!), and mix in the most specific full-frame
     illustrated cartoon scene on other slides:
       * `"cricket_sports"` for cricket, sport, matches, athletes
       * `"bus_driving"` / `"car_driving"` for transport, traffic, roads, fuel
       * `"rain_falling"` / `"storm_weather"` for storms, rain, floods, cyclones, water/coastal warnings
       * `"plane_flying"` for flights, aviation, travel, rockets, border news
       * `"money_rain"` / `"economy_chart"` for inflation, RBA, jobs, prices, budgets, cost of living
       * `"police_flash"` for police, crime, investigations, emergencies
       * `"house_price"` for housing, rent, property, mortgages
       * `"fire_alert"` for bushfires, toxic/hazard alerts, heat, energy crises
       * `"court_law"` for courts, Senate/Parliament votes, trials, convictions, law changes
       * `"city_breaking"` for general Australian city, state, health, or national breaking news
   - `trend_direction`: `"up"`, `"down"`, or `"neutral"`.
   - `stat_value`: Exact figure + unit from the article (e.g. `"7.5%"`, `"$1,200"`, `"1,400"`), or `""`.
   - `countries`: Up to 3 uppercase 2-letter ISO codes (e.g. `["AU"]`, `["AU", "NZ"]`).
   - `icon_keyword`: `"money"`, `"house"`, `"police"`, `"plane"`, `"warning"`, `"fuel"`,
     `"law"`, `"graph"`, `"health"`, `"energy"`, `"globe"`, or `"news"`.
   - `character_mood`: `"explaining"`, `"shocked"`, `"thinking"`, or `"happy"`.
   - `sam_reaction`: Short 2 to 3 word punchy speech-bubble comment for host Sam
     matching the slide's mood (e.g. `"Huge save!"`, `"Big warning!"`, `"Watch this!"`, `"Major shift!"`).
   - `floating_tags`: 2 to 3 crisp 1-word uppercase context tags directly tied to this slide
     (e.g. `["KEEPER", "CLUTCH", "ADELAIDE"]` or `["PFAS", "SEAFOOD", "WARNING"]`).
   - `sticker_cues`: 1 to 2 cues with exact `trigger_word` from `voiceover_script`,
     a specific `scene_type` (never generic), and matching `motion`.
6. `cta_question`: Debate-sparking question for the 2-second outro card (strictly max 7 words).
7. `fb_caption`: Engaging 2-3 line Facebook Reel caption with a discussion question.
   NEVER include any URLs, links, or "Source:" / "Credit:" lines.
8. `yt_title`: Catchy YouTube Shorts title strictly under 80 characters, MUST include `#Shorts`.
9. `yt_description`: Short engaging summary for YouTube Shorts. NEVER include any URLs, links,
   or "Source:" / "Credit:" lines.
10. `topic_hashtags`: 2 to 3 specific topic hashtags for this story (e.g. `["#RBACashRate", "#MortgagePressure"]`).
    NEVER include publisher names like `#ABCNews` or `#SBSNews`.
""".strip()

    interaction = None
    last_exc: Exception | None = None
    for idx, model_name in enumerate(candidate_models):
        is_primary = idx == 0 and len(candidate_models) > 1
        max_tries = 2 if is_primary else 3
        timeout_ms = 25_000 if is_primary else 35_000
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
                "Generating visual-first motion script with '%s' (attempt %d/%d, %.0fs timeout)...",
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
                        "schema": VideoScriptPayload.model_json_schema(),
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
                        "Gemini '%s' exhausted %d attempts (%s). Failing over if fallback is available...",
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

    parsed = VideoScriptPayload.model_validate_json(interaction.output_text)
    payload = _normalize_payload(parsed.model_dump(), article)

    scenes_summary = [s.get("hero_scene") for s in payload["slides"]]
    logger.info(
        "Generated motion script: hook='%s', slides=%d, hero_scenes=%s, voiceover_words=%d",
        payload["hook"],
        len(payload["slides"]),
        scenes_summary,
        len(payload["voiceover_script"].split()),
    )
    return payload
