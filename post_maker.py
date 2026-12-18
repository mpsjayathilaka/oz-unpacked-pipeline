"""
post_maker.py
Automated Facebook Editorial News Photo Post pipeline for "Oz Unpacked".
Fetches the latest unposted Australian news article (sharing posted_news.txt with
main.py), generates structured editorial copy + full-story Facebook caption via
Gemini (Interactions API), renders a 1080x1350 (4:5 portrait) magazine-style
editorial card with Pillow, and publishes via Meta Graph API (unless DRY_RUN=true).
"""

from __future__ import annotations

import io
import json
import logging
import os
import re
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests
from google import genai
from google.genai import types
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps
from pydantic import BaseModel, Field

from media_fallback import (
    VISUAL_MODE_EDITORIAL,
    resolve_post_visual,
)
from news_fetcher import (
    BROWSER_HEADERS,
    apply_smart_hashtags_to_caption,
    extract_hashtags_from_text,
    fetch_unposted_articles_rich,
    generate_smart_hashtags,
    mark_as_posted,
    strip_source_and_credit_links,
)
from uploader_fb import FacebookPublishingBlockedError, publish_photo_post

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("oz_unpacked_post")

BASE_DIR = Path(__file__).resolve().parent
ENV_FILE = BASE_DIR / ".env"
POSTED_FILE = str(BASE_DIR / "posted_news.txt")
POST_OUTPUT_FILE = str(BASE_DIR / "post_output.png")
POST_METADATA_FILE = str(BASE_DIR / "post_metadata.json")

DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"
FALLBACK_GEMINI_MODEL = "gemini-3.5-flash-lite"

# 1080x1350 (4:5 portrait) Facebook Feed optimal dimensions
CARD_WIDTH = 1080
CARD_HEIGHT = 1350
PHOTO_HEIGHT = 780  # Top ~58% photo zone
MARGIN_X = 56
CONTENT_WIDTH = CARD_WIDTH - (MARGIN_X * 2)

# Oz Unpacked Editorial Brand Palette & Category Themes
BG_NAVY = (15, 23, 42)          # #0F172A
BG_TOP_ALT = (23, 37, 66)       # #172542
SURFACE_SLATE = (30, 41, 59)    # #1E293B
DIVIDER_SLATE = (51, 65, 85)    # #334155
ACCENT_TEAL = (20, 184, 166)    # #14B8A6
ACCENT_AMBER = (245, 158, 11)   # #F59E0B
BREAKING_RED = (229, 9, 20)     # #E50914
TEXT_WHITE = (248, 250, 252)    # #F8FAFC
TEXT_DECK = (203, 213, 225)     # #CBD5E1
TEXT_MUTED = (148, 163, 184)    # #94A3B8

VALID_POST_CATEGORIES = ("BREAKING", "FINANCE", "VISA_LAW", "WEATHER", "AUSTRALIA")

CATEGORY_STYLES: Dict[str, Dict[str, Any]] = {
    "BREAKING": {
        "label": "BREAKING",
        "badge_bg": (229, 9, 20),       # #E50914 broadcast red
        "badge_fg": (255, 255, 255),
        "badge_border": (255, 110, 118),
        "accent": (229, 9, 20),
        "highlight": (251, 191, 36),    # warm gold for contrast on dark navy
    },
    "FINANCE": {
        "label": "FINANCE",
        "badge_bg": (212, 175, 55),     # #D4AF37 rich gold
        "badge_fg": (15, 23, 42),
        "badge_border": (245, 219, 128),
        "accent": (212, 175, 55),
        "highlight": (212, 175, 55),
    },
    "VISA_LAW": {
        "label": "VISA & LAW",
        "badge_bg": (37, 99, 235),      # #2563EB royal blue
        "badge_fg": (255, 255, 255),
        "badge_border": (96, 165, 250),
        "accent": (37, 99, 235),
        "highlight": (96, 165, 250),    # high-contrast sky blue on dark navy
    },
    "WEATHER": {
        "label": "WEATHER",
        "badge_bg": (245, 158, 11),     # #F59E0B amber/orange
        "badge_fg": (15, 23, 42),
        "badge_border": (253, 211, 77),
        "accent": (245, 158, 11),
        "highlight": (245, 158, 11),
    },
    "AUSTRALIA": {
        "label": "AUSTRALIA",
        "badge_bg": (51, 65, 85),       # #334155 dark slate
        "badge_fg": (247, 231, 206),    # #F7E7CE champagne
        "badge_border": (247, 231, 206),
        "accent": (247, 231, 206),
        "highlight": (247, 231, 206),
    },
}

FONT_BOLD_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "C:/Windows/Fonts/segoeuib.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
]

FONT_REGULAR_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "C:/Windows/Fonts/segoeui.ttf",
    "C:/Windows/Fonts/arial.ttf",
]


class EditorialPostPayload(BaseModel):
    category: str = Field(
        description=(
            "Strictly ONE of: 'BREAKING', 'FINANCE', 'VISA_LAW', 'WEATHER', or 'AUSTRALIA'."
        )
    )
    relevance_score: int = Field(
        default=7,
        description="Everyday Australian relevance score from 1 to 10.",
    )
    hook_headline: str = Field(
        description=(
            "Punchy, scroll-stopping 6 to 8 word hook headline for the editorial image card itself."
        )
    )
    highlight_phrase: str = Field(
        description=(
            "2 to 3 EXACT consecutive words that appear verbatim inside `hook_headline` "
            "to accent in the category's highlight color for visual punch."
        )
    )
    deck: str = Field(
        description="Crisp 1 to 2 line explanatory subtitle for the card (strictly max 18 words)."
    )
    fb_post_caption: str = Field(
        description=(
            "Complete, original, engaging Facebook post containing: "
            "(1) strong opening headline line, "
            "(2) full story details rewritten accurately from full_text in 3-5 short scannable "
            "paragraphs plus 2-4 bullet key facts (dates, locations, figures, official responses—no invented details), "
            "(3) a brief discussion question to invite comments. "
            "Do NOT append hashtag blocks or any URLs/links/'Source:'/'Credit:' text."
        )
    )
    topic_hashtags: List[str] = Field(
        default_factory=list,
        description=(
            "2 to 3 specific topic hashtags (e.g. ['#RBACashRate', '#MortgageRates'] or "
            "['#SkilledVisa', '#WorkRights']). NEVER include publisher names like #ABCNews or #SBSNews."
        ),
    )
    visual_keywords: List[str] = Field(
        default_factory=list,
        description=(
            "2 to 3 short, concrete English visual photo search phrases (e.g. ['sydney skyline', "
            "'mortgage calculator', 'australian currency']) for stock visual fallback if no article photo exists."
        ),
    )
    takeaway_pills: List[str] = Field(
        default_factory=list,
        description=(
            "2 concise, high-impact takeaway or stat callouts (max 10 words each, optionally formatted "
            "as 'Label: short insight') shown on the card if rendered in full-card Typographic Infographic mode."
        ),
    )


def _load_local_env(env_path: Path | str = ENV_FILE) -> None:
    """Load key=value pairs from a local .env file without overriding existing env vars."""
    path = Path(env_path)
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):].strip()
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
            value = value[1:-1]
        if key:
            os.environ.setdefault(key, value)


def _is_dry_run() -> bool:
    return os.getenv("DRY_RUN", "false").strip().lower() in {"1", "true", "yes", "on"}


def _has_fb_credentials() -> bool:
    return bool(
        os.getenv("FB_PAGE_ID", "").strip()
        and os.getenv("FB_PAGE_ACCESS_TOKEN", "").strip()
    )


def _load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    """Locate an installed sans-serif TrueType font across Linux/macOS/Windows."""
    candidates = FONT_BOLD_CANDIDATES if bold else FONT_REGULAR_CANDIDATES
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size=size)
    logger.warning("No TrueType sans-serif font found; falling back to Pillow default font.")
    return ImageFont.load_default()


def _clamp_words(text: str, max_words: int) -> str:
    words = str(text or "").strip().split()
    if len(words) <= max_words:
        return " ".join(words)
    return " ".join(words[:max_words]).rstrip(",;:-")


def _clean_token(word: str) -> str:
    return re.sub(r"[^a-z0-9]", "", word.lower())


def _find_highlight_span(headline_words: List[str], highlight_phrase: str) -> Tuple[int, int]:
    """
    Locate the [start, end) word index span of highlight_phrase inside headline_words
    using case-insensitive normalized word matching. Returns (-1, -1) if not found.
    """
    phrase_words = [w for w in str(highlight_phrase or "").strip().split() if w]
    if not phrase_words or not headline_words:
        return -1, -1

    h_clean = [_clean_token(w) for w in headline_words]
    p_clean = [_clean_token(w) for w in phrase_words]
    n = len(p_clean)
    if n == 0 or n > len(h_clean):
        return -1, -1

    for i in range(len(h_clean) - n + 1):
        if h_clean[i : i + n] == p_clean:
            return i, i + n

    return -1, -1


def normalize_post_category(raw_category: Any, fallback_text: str = "") -> str:
    """
    Map any raw model category/tag strictly into one of the 5 brand categories:
    BREAKING, FINANCE, VISA_LAW, WEATHER, or AUSTRALIA.
    """
    raw = re.sub(r"[^A-Z0-9_]+", "_", str(raw_category or "").strip().upper()).strip("_")
    if raw in VALID_POST_CATEGORIES:
        return raw

    aliases = {
        "BREAKING_NEWS": "BREAKING",
        "URGENT": "BREAKING",
        "ALERT": "BREAKING",
        "EMERGENCY": "BREAKING",
        "COST_OF_LIVING": "FINANCE",
        "ECONOMY": "FINANCE",
        "MONEY": "FINANCE",
        "HOUSING": "FINANCE",
        "PROPERTY": "FINANCE",
        "TAX": "FINANCE",
        "SUPER": "FINANCE",
        "VISA": "VISA_LAW",
        "MIGRATION": "VISA_LAW",
        "IMMIGRATION": "VISA_LAW",
        "LAW": "VISA_LAW",
        "LAWS": "VISA_LAW",
        "LAWS_FINES": "VISA_LAW",
        "COURT": "VISA_LAW",
        "POLICE": "VISA_LAW",
        "CRIME": "VISA_LAW",
        "VISA_AND_LAW": "VISA_LAW",
        "STORM": "WEATHER",
        "FLOOD": "WEATHER",
        "BUSHFIRE": "WEATHER",
        "CYCLONE": "WEATHER",
        "CLIMATE": "WEATHER",
        "AUS_NEWS": "AUSTRALIA",
        "AUS_POLITICS": "AUSTRALIA",
        "NATIONAL": "AUSTRALIA",
    }
    if raw in aliases:
        return aliases[raw]

    probe = f"{raw} {fallback_text}".upper()
    if any(k in probe for k in ("BREAKING", "URGENT", "EMERGENCY", "EVACUAT")):
        return "BREAKING"
    if any(k in probe for k in ("VISA", "MIGRAT", "IMMIGRAT", "CITIZEN", "FINE", "PENALT", "COURT", "LAW", "LEGAL", "BAN")):
        return "VISA_LAW"
    if any(k in probe for k in ("RBA", "INTEREST RATE", "INFLATION", "MORTGAGE", "COST OF LIVING", "SUPERANNUATION", "TAX", "GROCER", "RENT", "ENERGY BILL")):
        return "FINANCE"
    if any(k in probe for k in ("WEATHER", "CYCLONE", "FLOOD", "STORM", "HEATWAVE", "BUSHFIRE", "BOM ", "RAINFALL")):
        return "WEATHER"
    return "AUSTRALIA"


def _normalize_post_payload(data: Dict[str, Any], article: Dict[str, Any]) -> Dict[str, Any]:
    """Enforce editorial constraints, brand category, 6-8 word card hook, and zero source links."""
    category = normalize_post_category(
        data.get("category") or data.get("category_tag"),
        fallback_text=str(article.get("title") or ""),
    )
    style = CATEGORY_STYLES[category]
    data["category"] = category
    data["category_tag"] = style["label"]

    raw_hook = data.get("hook_headline") or data.get("headline") or article.get("title", "")
    hook_headline = _clamp_words(raw_hook, 8)
    data["hook_headline"] = hook_headline
    data["headline"] = hook_headline

    # Verify highlight_phrase appears verbatim in hook_headline (case-insensitive); fallback cleanly
    h_words = hook_headline.split()
    highlight = str(data.get("highlight_phrase") or "").strip()
    span = _find_highlight_span(h_words, highlight)
    if span == (-1, -1) and len(h_words) >= 3:
        start = min(max(1, len(h_words) // 2 - 1), len(h_words) - 2)
        end = min(start + 3, len(h_words))
        highlight = " ".join(h_words[start:end])
    data["highlight_phrase"] = highlight

    data["deck"] = _clamp_words(data.get("deck") or article.get("summary", ""), 18)

    # Preserve Smart News Scoring score if present on the article; otherwise clamp Gemini's score
    art_score = article.get("relevance_score")
    if isinstance(art_score, (int, float)) and 1 <= int(art_score) <= 10:
        data["relevance_score"] = int(art_score)
    else:
        try:
            data["relevance_score"] = max(1, min(10, int(data.get("relevance_score", 7))))
        except (TypeError, ValueError):
            data["relevance_score"] = 7

    # Strictly strip any URLs, credit links, or 'Source:' lines and attach 4-5 rotated Smart Hashtags
    raw_caption = str(data.get("fb_post_caption") or "")
    gemini_topic_tags = list(data.get("topic_hashtags") or []) + extract_hashtags_from_text(raw_caption)
    story_context_text = " ".join(
        [
            str(article.get("title") or ""),
            str(article.get("summary") or ""),
            hook_headline,
            data["deck"],
            raw_caption[:600],
        ]
    )
    smart_tags = generate_smart_hashtags(
        category=category,
        story_text=story_context_text,
        topic_tags=gemini_topic_tags,
        posted_file=POSTED_FILE,
        min_tags=4,
        max_tags=5,
    )
    data["hashtags"] = smart_tags
    data["fb_post_caption"] = apply_smart_hashtags_to_caption(raw_caption, smart_tags)
    data["visual_keywords"] = [
        strip_source_and_credit_links(str(k)).strip()
        for k in (data.get("visual_keywords") or [])
        if str(k).strip()
    ][:3]
    data["takeaway_pills"] = _extract_takeaway_pills(data, article)

    return data


def generate_editorial_post_content(article: Dict[str, Any]) -> Dict[str, Any]:
    """
    Generate structured editorial photo card text and full-story Facebook caption
    via Gemini (Interactions API, gemini-4-hydrogen with gemini-3.5-flash-lite fallback).
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise ValueError("GEMINI_API_KEY environment variable is not set.")

    primary_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    candidate_models = [primary_model]
    if FALLBACK_GEMINI_MODEL not in candidate_models:
        candidate_models.append(FALLBACK_GEMINI_MODEL)

    date_str = article.get("date_str") or ""
    full_text = article.get("full_text") or article.get("summary") or ""

    prompt = f"""
You are the senior news editor and social producer for "Oz Unpacked", a sharp,
trustworthy, modern Australian news brand on Facebook.

Write a high-impact 4:5 editorial news graphic card and a complete, original,
deeply informative Facebook post caption based strictly on the article below.

DATE: {date_str}
HEADLINE: {article.get("title", "")}
FULL ARTICLE TEXT:
{full_text}

STRICT GUIDELINES:
1. Factual accuracy ONLY: Use strictly the facts, figures, dates, locations, quotes,
   and official responses present in the article text above. NEVER invent details.
2. `category`: Classify this story into STRICTLY ONE of:
   - "BREAKING" (urgent breaking news, emergencies, major shock announcements)
   - "FINANCE" (cost of living, RBA rates, mortgages, housing, tax, super, energy bills, wages)
   - "VISA_LAW" (visas, migration, citizenship, new laws, road fines, court rulings, regulations)
   - "WEATHER" (storms, cyclones, floods, heatwaves, bushfires, BOM warnings)
   - "AUSTRALIA" (general national Australian news, politics, health, sport, society)
3. `relevance_score`: Rate relevance to everyday Australian life from 1 to 10.
4. `hook_headline`: Write a punchy, scroll-stopping **6 to 8 word** hook headline for the
   image card itself (never more than 8 words; make it bold, urgent, and clear on mobile).
5. `highlight_phrase`: Pick 2 to 3 EXACT consecutive words from `hook_headline` that carry
   the biggest impact—they will be highlighted in the category accent color. Must match verbatim!
6. `deck`: Crisp 1 to 2 line explanatory subtitle for the graphic card (strictly max 18 words).
7. `fb_post_caption`: Write a complete, original, well-structured Facebook post:
   - Start with a strong opening headline line (plain text, punchy, no markdown `#` or `**`).
   - Follow with the FULL informative story details rewritten originally in 3 to 5 short, scannable
     paragraphs so Facebook readers get complete context directly in the feed.
   - Include a "Key Facts:" section with 2 to 4 concise bullet points (`• ...`) highlighting
     real dates, locations, figures, or official statements from the article.
   - Add a brief, engaging discussion question inviting Aussie readers to comment.
   - CRITICAL: NEVER include any URLs, website links, credit links, publisher names as "Source:",
     or "Credit:" lines anywhere in `fb_post_caption`.
   - Use clean plain text with line breaks (no Markdown asterisks `**` or `##`).
8. `topic_hashtags`: Provide 2 to 3 specific topic hashtags tied to this story (e.g.
   `["#RBACashRate", "#MortgageRates"]` or `["#SkilledVisa", "#MigrationRules"]`).
   NEVER include publisher/source names like `#ABCNews` or `#SBSNews`.
9. `visual_keywords`: Provide 2 to 3 short, concrete English visual search phrases (2-3 words each)
   describing photography for this story (used only as a stock fallback if no article photo is present).
10. `takeaway_pills`: Provide 2 concise takeaway or stat callouts (max 10 words each, e.g.
    `"Offset Account: Daily interest reduction with instant cash access"`).
""".strip()

    interaction = None
    last_exc: Optional[Exception] = None

    for idx, model_name in enumerate(candidate_models):
        is_primary = idx == 0 and len(candidate_models) > 1
        max_tries = 2 if is_primary else 3
        timeout_ms = 25_000 if is_primary else 35_000
        timeout_sec = timeout_ms / 1000.0

        # Disable SDK-internal retries (attempts=1) so server Retry-After headers
        # never stall the process for minutes; control short capped retries below.
        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                timeout=timeout_ms,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )

        for attempt in range(1, max_tries + 1):
            logger.info(
                "Generating editorial photo post copy with '%s' (attempt %d/%d, %.0fs timeout)...",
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
                        "schema": EditorialPostPayload.model_json_schema(),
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
                is_rate_limited = "429" in err_str or "too many requests" in err_str.lower() or "resource_exhausted" in err_str.lower()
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

    parsed = EditorialPostPayload.model_validate_json(interaction.output_text)
    payload = _normalize_post_payload(parsed.model_dump(), article)

    logger.info(
        "Generated editorial copy: category='%s', score=%s/10, hook='%s', highlight='%s', caption_chars=%d",
        payload["category"],
        payload["relevance_score"],
        payload["hook_headline"],
        payload["highlight_phrase"],
        len(payload["fb_post_caption"]),
    )
    return payload


def _download_article_photo(image_url: str, timeout: int = 10) -> Optional[Image.Image]:
    """Download an editorial photo into memory and validate it is usable."""
    if not image_url:
        return None
    try:
        logger.info("Downloading article photo: %s", image_url)
        resp = requests.get(image_url, headers=BROWSER_HEADERS, timeout=timeout)
        resp.raise_for_status()
        img = Image.open(io.BytesIO(resp.content))
        img.load()
        w, h = img.size
        if w < 300 or h < 200:
            logger.warning("Skipping low-resolution image (%dx%d): %s", w, h, image_url)
            return None
        return img.convert("RGB")
    except Exception as exc:
        logger.warning("Failed to download or decode photo (%s): %s", image_url, exc)
        return None


def _create_fallback_top_banner(width: int, height: int) -> Image.Image:
    """
    Create a branded dark navy gradient with soft teal & amber ambient glows
    plus a subtle geometric grid when no article photo is available.
    """
    canvas = Image.new("RGBA", (width, height), BG_NAVY + (255,))

    # Subtle vertical navy gradient
    grad = Image.new("RGBA", (1, height))
    g_px = grad.load()
    for y in range(height):
        t = y / max(1, height - 1)
        r = int(BG_TOP_ALT[0] * (1 - t) + BG_NAVY[0] * t)
        g = int(BG_TOP_ALT[1] * (1 - t) + BG_NAVY[1] * t)
        b = int(BG_TOP_ALT[2] * (1 - t) + BG_NAVY[2] * t)
        g_px[0, y] = (r, g, b, 255)
    canvas.paste(grad.resize((width, height)), (0, 0))

    # Ambient teal & amber radial glows
    glow_layer = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow_layer)
    gdraw.ellipse([(-140, -120), (540, 520)], fill=ACCENT_TEAL + (68,))
    gdraw.ellipse([(560, 120), (1220, 740)], fill=ACCENT_AMBER + (54,))
    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(radius=110))
    canvas = Image.alpha_composite(canvas, glow_layer)

    # Faint geometric editorial grid
    grid_layer = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(grid_layer)
    step = 72
    for x in range(0, width, step):
        draw.line([(x, 0), (x, height)], fill=(148, 163, 184, 24), width=1)
    for y in range(0, height, step):
        draw.line([(0, y), (width, y)], fill=(148, 163, 184, 24), width=1)
    for x in range(0, width, step):
        for y in range(0, height, step):
            draw.ellipse([(x - 2, y - 2), (x + 2, y + 2)], fill=(20, 184, 166, 55))
    canvas = Image.alpha_composite(canvas, grid_layer)

    return canvas


def _fit_photo_smart(photo_rgb: Image.Image, target_w: int, target_h: int) -> Image.Image:
    """
    Fit an editorial news photo cleanly into (target_w, target_h):
    - Standard ratios (0.85..2.15): centered cover crop (`centering=(0.5, 0.5)`) so
      logos and central subjects stay framed without getting pushed off-edge.
    - Extreme ratios (<0.85 tall portrait or >2.15 ultra-wide): contain the full sharp
      subject centered over a softly dimmed, blurred cover backdrop so zero subject is
      clipped and zero blank borders appear.
    """
    w, h = photo_rgb.size
    ratio = w / max(1, h)

    if 0.85 <= ratio <= 2.15:
        return ImageOps.fit(
            photo_rgb,
            (target_w, target_h),
            method=Image.Resampling.LANCZOS,
            centering=(0.5, 0.5),
        )

    logger.info(
        "Extreme photo aspect ratio (%.2f, %dx%d) — using centered contain with blurred backdrop.",
        ratio,
        w,
        h,
    )
    backdrop = ImageOps.fit(
        photo_rgb,
        (target_w, target_h),
        method=Image.Resampling.LANCZOS,
        centering=(0.5, 0.5),
    )
    backdrop = backdrop.filter(ImageFilter.GaussianBlur(radius=28))
    backdrop = ImageEnhance.Brightness(backdrop).enhance(0.55)

    fg = ImageOps.contain(
        photo_rgb,
        (target_w, target_h),
        method=Image.Resampling.LANCZOS,
    )
    fg_w, fg_h = fg.size
    offset_x = (target_w - fg_w) // 2
    offset_y = (target_h - fg_h) // 2

    canvas = backdrop.convert("RGBA")
    # Subtle soft drop shadow behind contained photo for editorial depth
    shadow = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow)
    sdraw.rectangle(
        [(offset_x, offset_y), (offset_x + fg_w, offset_y + fg_h)],
        fill=(0, 0, 0, 140),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=14))
    canvas = Image.alpha_composite(canvas, shadow)
    canvas.paste(fg.convert("RGBA"), (offset_x, offset_y))
    return canvas.convert("RGB")


def _apply_photo_scrims(photo_rgb: Image.Image) -> Image.Image:
    """
    Fit photo cleanly into 1080x780 using centered cover (or blurred-backdrop contain
    for extreme aspect ratios), lightly boost contrast (~1.08), add subtle top scrim
    for badge readability, and apply a smooth multi-stop alpha gradient blending into
    #0F172A at the bottom.
    """
    fitted = _fit_photo_smart(photo_rgb, CARD_WIDTH, PHOTO_HEIGHT)
    fitted = ImageEnhance.Contrast(fitted).enhance(1.08)
    fitted = ImageEnhance.Color(fitted).enhance(1.04)

    base = fitted.convert("RGBA")

    # Build 1px-wide vertical RGBA overlay for both top scrim and bottom multi-stop fade
    overlay_col = Image.new("RGBA", (1, PHOTO_HEIGHT), (0, 0, 0, 0))
    px = overlay_col.load()

    top_scrim_h = 195
    fade_start = 350
    fade_span = PHOTO_HEIGHT - fade_start

    # Multi-stop alpha curve (normalized position -> alpha 0..1)
    stops = [
        (0.00, 0.00),
        (0.25, 0.12),
        (0.50, 0.42),
        (0.75, 0.80),
        (0.92, 0.96),
        (1.00, 1.00),
    ]

    def _interp_stops(u: float) -> float:
        for i in range(len(stops) - 1):
            x0, y0 = stops[i]
            x1, y1 = stops[i + 1]
            if x0 <= u <= x1:
                local = (u - x0) / max(1e-6, (x1 - x0))
                # Smoothstep easing between stops
                smooth = local * local * (3.0 - 2.0 * local)
                return y0 + (y1 - y0) * smooth
        return 1.0

    for y in range(PHOTO_HEIGHT):
        alpha_norm = 0.0
        if y < top_scrim_h:
            u_top = 1.0 - (y / top_scrim_h)
            alpha_norm = max(alpha_norm, 0.62 * (u_top ** 1.6))
        if y >= fade_start:
            u_bot = (y - fade_start) / max(1, fade_span - 1)
            alpha_norm = max(alpha_norm, _interp_stops(u_bot))
        px[0, y] = (BG_NAVY[0], BG_NAVY[1], BG_NAVY[2], int(round(alpha_norm * 255)))

    scrim = overlay_col.resize((CARD_WIDTH, PHOTO_HEIGHT), resample=Image.Resampling.NEAREST)
    return Image.alpha_composite(base, scrim)


def _wrap_words_indexed(
    draw: ImageDraw.ImageDraw,
    words: List[str],
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    max_width: int,
) -> List[List[Tuple[int, str]]]:
    """Wrap words into lines while preserving each word's original index."""
    if not words:
        return []
    lines: List[List[Tuple[int, str]]] = []
    current_line: List[Tuple[int, str]] = [(0, words[0])]
    current_text = words[0]

    for idx in range(1, len(words)):
        candidate = f"{current_text} {words[idx]}"
        bbox = draw.textbbox((0, 0), candidate, font=font)
        if (bbox[2] - bbox[0]) <= max_width:
            current_line.append((idx, words[idx]))
            current_text = candidate
        else:
            lines.append(current_line)
            current_line = [(idx, words[idx])]
            current_text = words[idx]
    lines.append(current_line)
    return lines


def _wrap_plain_lines(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    max_width: int,
) -> List[str]:
    words = text.split()
    if not words:
        return []
    lines: List[str] = []
    cur = words[0]
    for w in words[1:]:
        cand = f"{cur} {w}"
        bbox = draw.textbbox((0, 0), cand, font=font)
        if (bbox[2] - bbox[0]) <= max_width:
            cur = cand
        else:
            lines.append(cur)
            cur = w
    lines.append(cur)
    return lines


def _fit_editorial_typography(
    draw: ImageDraw.ImageDraw,
    headline_words: List[str],
    deck_text: str,
    max_width: int,
    max_total_height: int,
) -> Tuple[
    ImageFont.FreeTypeFont | ImageFont.ImageFont,
    List[List[Tuple[int, str]]],
    int,
    ImageFont.FreeTypeFont | ImageFont.ImageFont,
    List[str],
    int,
]:
    """
    Auto-fit headline (2-4 lines) and deck (1-3 lines) so both fit comfortably
    in the bottom editorial zone with crisp hierarchy and zero clipping.
    """
    accent_plus_gaps = 8 + 24 + 22  # teal bar + bar-to-headline + headline-to-deck

    for h_size in range(76, 44, -2):
        h_font = _load_font(h_size, bold=True)
        h_lines = _wrap_words_indexed(draw, headline_words, h_font, max_width)
        if len(h_lines) > 3:
            continue
        h_lh = int(h_size * 1.14)
        h_block = len(h_lines) * h_lh

        for d_size in (32, 30, 28, 26, 24):
            d_font = _load_font(d_size, bold=False)
            d_lines = _wrap_plain_lines(draw, deck_text, d_font, max_width)
            if len(d_lines) > 3:
                continue
            d_lh = int(d_size * 1.32)
            d_block = len(d_lines) * d_lh
            if accent_plus_gaps + h_block + d_block <= max_total_height:
                return h_font, h_lines, h_lh, d_font, d_lines, d_lh

    # Guaranteed safe fallback
    h_font = _load_font(42, bold=True)
    h_lines = _wrap_words_indexed(draw, headline_words, h_font, max_width)[:4]
    h_lh = int(42 * 1.15)
    d_font = _load_font(24, bold=False)
    d_lines = _wrap_plain_lines(draw, deck_text, d_font, max_width)[:3]
    d_lh = int(24 * 1.32)
    return h_font, h_lines, h_lh, d_font, d_lines, d_lh


def _extract_takeaway_pills(payload: Dict[str, Any], article: Optional[Dict[str, Any]] = None) -> List[str]:
    """
    Build 2 concise, high-impact takeaway/stat pill strings (max 11 words each)
    for the full-card Typographic Infographic layout when no reference/stock photo is used.
    """
    pills: List[str] = []

    def _push(raw_text: str) -> None:
        cleaned = strip_source_and_credit_links(str(raw_text or "")).strip()
        cleaned = re.sub(r"^[•\-\*\u2022]+\s*", "", cleaned).strip()
        cleaned = _clamp_words(cleaned, 15)
        if len(cleaned) >= 6 and cleaned.lower() not in {p.lower() for p in pills}:
            pills.append(cleaned)

    # 1. Explicit takeaway_pills / key_points on payload
    for item in (payload.get("takeaway_pills") or payload.get("key_points") or []):
        _push(str(item))
        if len(pills) >= 2:
            return pills[:2]

    # 2. Extract bullet points (`• ...` or `- ...`) from fb_post_caption
    caption = str(payload.get("fb_post_caption") or "")
    for line in caption.splitlines():
        s = line.strip()
        if s.startswith(("•", "- ", "* ", "\u2022")):
            _push(s)
            if len(pills) >= 2:
                return pills[:2]

    # 3. Clean fallback split from caption sentences or deck
    category = str(payload.get("category") or "AUSTRALIA").upper()
    cat_defaults = {
        "FINANCE": [
            "Compare Interest Impact: Check how daily balance offsets reduce loan cost",
            "Watch Access & Fees: Weigh redraw restrictions against annual package fees",
        ],
        "VISA_LAW": [
            "Check Eligibility Early: Review exact Australian criteria before lodging",
            "Know Your Obligations: Keep visa conditions and key dates on track",
        ],
        "BREAKING": [
            "Developing Story: Verified updates confirmed across Australian authorities",
            "What It Means: Full breakdown and key facts unpacked in the caption",
        ],
        "WEATHER": [
            "Active Conditions: Monitor official local alerts and travel impacts",
            "Stay Prepared: Review safety guidance and regional updates below",
        ],
        "AUSTRALIA": [
            "Key Impact: How this development affects everyday Australians right now",
            "What Happens Next: Full timeline and context unpacked in the caption",
        ],
    }
    for fb in cat_defaults.get(category, cat_defaults["AUSTRALIA"]):
        if len(pills) >= 2:
            break
        _push(fb)

    return pills[:2]


def _create_editorial_typographic_backdrop(
    width: int,
    height: int,
    accent_rgb: Tuple[int, int, int],
    highlight_rgb: Tuple[int, int, int],
) -> Image.Image:
    """
    Create a rich full-card 1080x1350 category-themed editorial canvas with
    deep obsidian-navy vertical gradient, soft category ambient radial glows,
    and an ultra-subtle architectural grid (zero blank top box!).
    """
    top_tint = (
        min(255, int(BG_NAVY[0] * 0.85 + accent_rgb[0] * 0.15)),
        min(255, int(BG_NAVY[1] * 0.85 + accent_rgb[1] * 0.15)),
        min(255, int(BG_NAVY[2] * 0.85 + accent_rgb[2] * 0.15)),
    )
    bot_deep = (8, 13, 26)  # #080D1A

    canvas = Image.new("RGBA", (width, height), BG_NAVY + (255,))
    grad = Image.new("RGBA", (1, height))
    g_px = grad.load()
    for y in range(height):
        t = y / max(1, height - 1)
        r = int(top_tint[0] * (1 - t) + bot_deep[0] * t)
        g = int(top_tint[1] * (1 - t) + bot_deep[1] * t)
        b = int(top_tint[2] * (1 - t) + bot_deep[2] * t)
        g_px[0, y] = (r, g, b, 255)
    canvas.paste(grad.resize((width, height)), (0, 0))

    # Category-synced ambient radial glows across full card
    glow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([(440, -140), (1260, 680)], fill=accent_rgb + (78,))
    gd.ellipse([(-220, 660), (540, 1420)], fill=highlight_rgb + (52,))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=140))
    canvas = Image.alpha_composite(canvas, glow)

    # Fine editorial architectural grid across entire canvas
    grid = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    gr = ImageDraw.Draw(grid)
    step = 68
    for x in range(0, width, step):
        gr.line([(x, 0), (x, height)], fill=(148, 163, 184, 18), width=1)
    for y in range(0, height, step):
        gr.line([(0, y), (width, y)], fill=(148, 163, 184, 18), width=1)
    canvas = Image.alpha_composite(canvas, grid)

    # Bold 8px vertical accent rail along the far left edge for editorial authority
    rail = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rail)
    rd.rectangle([(0, 0), (10, height)], fill=accent_rgb + (235,))
    canvas = Image.alpha_composite(canvas, rail)

    return canvas


def _render_typographic_infographic_card(
    payload: Dict[str, Any],
    article: Dict[str, Any],
    category: str,
    style: Dict[str, Any],
    output_path: str,
) -> Path:
    """
    Full-card 1080x1350 Typographic Infographic layout used whenever
    `visual_mode == "editorial_typographic"` (no article image and no matching stock photo).
    Vertically centers the bold hook_headline, explanatory subtitle, and 2 concise
    takeaway/stat pills on a rich category-themed canvas with zero blank top box.
    """
    accent_rgb = style["accent"]
    highlight_rgb = style["highlight"]
    canvas = _create_editorial_typographic_backdrop(
        CARD_WIDTH, CARD_HEIGHT, accent_rgb, highlight_rgb
    )
    draw = ImageDraw.Draw(canvas)

    # --- TOP BAR (y = 50, pill_h = 58) ---
    top_y = 50
    pill_h = 58

    brand_font = _load_font(25, bold=True)
    brand_label = "OZ UNPACKED"
    b_bbox = draw.textbbox((0, 0), brand_label, font=brand_font)
    b_text_w = b_bbox[2] - b_bbox[0]
    b_text_h = b_bbox[3] - b_bbox[1]
    brand_w = 26 + 16 + 14 + b_text_w + 26

    draw.rounded_rectangle(
        [(MARGIN_X, top_y), (MARGIN_X + brand_w, top_y + pill_h)],
        radius=pill_h // 2,
        fill=(15, 23, 42, 232),
        outline=accent_rgb + (235,),
        width=2,
    )
    dot_r = 7
    dot_cx = MARGIN_X + 26 + dot_r
    dot_cy = top_y + pill_h // 2
    draw.ellipse(
        [(dot_cx - dot_r, dot_cy - dot_r), (dot_cx + dot_r, dot_cy + dot_r)],
        fill=accent_rgb + (255,),
    )
    draw.text(
        (dot_cx + dot_r + 14, top_y + (pill_h - b_text_h) // 2 - b_bbox[1]),
        brand_label,
        font=brand_font,
        fill=TEXT_WHITE + (255,),
    )

    # Right Category / Series Badge
    series_name = str(payload.get("series_name") or "").strip()
    cat_label = series_name.upper() if series_name else style["label"]
    cat_font = _load_font(22 if len(cat_label) > 14 else 24, bold=True)
    c_bbox = draw.textbbox((0, 0), cat_label, font=cat_font)
    c_text_w = c_bbox[2] - c_bbox[0]
    c_text_h = c_bbox[3] - c_bbox[1]
    cat_w = c_text_w + 46
    cat_x0 = CARD_WIDTH - MARGIN_X - cat_w

    draw.rounded_rectangle(
        [(cat_x0, top_y), (CARD_WIDTH - MARGIN_X, top_y + pill_h)],
        radius=pill_h // 2,
        fill=style["badge_bg"] + (250,),
        outline=style["badge_border"] + (240,),
        width=2,
    )
    draw.text(
        (cat_x0 + 23, top_y + (pill_h - c_text_h) // 2 - c_bbox[1]),
        cat_label,
        font=cat_font,
        fill=style["badge_fg"] + (255,),
    )

    # --- VERTICALLY CENTERED FULL-CARD TYPOGRAPHIC ZONE (y = 148 .. 1196) ---
    zone_top = 152
    divider_y = 1226
    zone_bottom = divider_y - 34
    zone_avail_h = zone_bottom - zone_top

    headline = str(payload.get("hook_headline") or payload.get("headline") or "").strip()
    highlight_phrase = str(payload.get("highlight_phrase") or "").strip()
    deck = str(payload.get("deck") or "").strip()
    takeaways = _extract_takeaway_pills(payload, article)[:2]

    headline_words = headline.split()
    hl_start, hl_end = _find_highlight_span(headline_words, highlight_phrase)

    # Auto-fit bold hero typography (larger than photo card since full canvas is dedicated!)
    kicker_h = 46
    bar_h = 9
    kicker_to_bar_gap = 20
    bar_to_hl_gap = 28
    hl_to_deck_gap = 30
    deck_to_pills_gap = 46
    pill_gap = 22

    # Measure takeaway pills cleanly first
    pill_title_font = _load_font(28, bold=True)
    pill_body_font = _load_font(27, bold=False)
    pill_text_max_w = CONTENT_WIDTH - (28 + 64 + 24 + 28)  # padding + badge circle + gap + right pad

    measured_pills: List[Dict[str, Any]] = []
    for idx_p, raw_pill in enumerate(takeaways):
        if ":" in raw_pill and len(raw_pill.split(":", 1)[0].split()) <= 4:
            p_head, p_body = [part.strip() for part in raw_pill.split(":", 1)]
        else:
            p_head, p_body = "", raw_pill

        body_lines = _wrap_plain_lines(draw, p_body, pill_body_font, pill_text_max_w)[:2]
        line_h = int(27 * 1.30)
        head_h = 36 if p_head else 0
        inner_h = head_h + (len(body_lines) * line_h) + (6 if (p_head and body_lines) else 0)
        card_h = max(108, inner_h + 44)
        measured_pills.append(
            {
                "num": f"0{idx_p + 1}",
                "head": p_head,
                "lines": body_lines,
                "line_h": line_h,
                "head_h": head_h,
                "card_h": card_h,
            }
        )

    pills_total_h = sum(p["card_h"] for p in measured_pills) + (
        pill_gap * max(0, len(measured_pills) - 1)
    )

    chosen_h_font = _load_font(62, bold=True)
    chosen_h_lines = _wrap_words_indexed(draw, headline_words, chosen_h_font, CONTENT_WIDTH)[:4]
    chosen_h_lh = int(62 * 1.12)
    chosen_d_font = _load_font(32, bold=False)
    chosen_d_lines = _wrap_plain_lines(draw, deck, chosen_d_font, CONTENT_WIDTH)[:3]
    chosen_d_lh = int(32 * 1.36)

    fixed_h = (
        kicker_h
        + kicker_to_bar_gap
        + bar_h
        + bar_to_hl_gap
        + hl_to_deck_gap
        + deck_to_pills_gap
        + pills_total_h
    )
    for h_size in range(92, 54, -2):
        hf = _load_font(h_size, bold=True)
        hl = _wrap_words_indexed(draw, headline_words, hf, CONTENT_WIDTH)
        if len(hl) > 3:
            continue
        hl_lh = int(h_size * 1.10)
        hl_h = len(hl) * hl_lh
        matched = False
        for d_size in (36, 34, 32, 30, 28):
            df = _load_font(d_size, bold=False)
            dl = _wrap_plain_lines(draw, deck, df, CONTENT_WIDTH)
            if len(dl) > 3:
                continue
            dl_lh = int(d_size * 1.35)
            dl_h = len(dl) * dl_lh
            if fixed_h + hl_h + dl_h <= zone_avail_h:
                chosen_h_font, chosen_h_lines, chosen_h_lh = hf, hl, hl_lh
                chosen_d_font, chosen_d_lines, chosen_d_lh = df, dl, dl_lh
                matched = True
                break
        if matched:
            break

    total_content_h = (
        fixed_h
        + (len(chosen_h_lines) * chosen_h_lh)
        + (len(chosen_d_lines) * chosen_d_lh)
    )
    y_cursor = zone_top + max(0, (zone_avail_h - total_content_h) // 2)

    # 1. Eyebrow Kicker Pill ("FINANCE  •  KEY BREAKDOWN") — solid dark frosted fill so gold/accent text stays razor-sharp
    kicker_text = f"{style['label']}  •  KEY BREAKDOWN"
    k_font = _load_font(21, bold=True)
    k_bbox = draw.textbbox((0, 0), kicker_text, font=k_font)
    k_w = (k_bbox[2] - k_bbox[0]) + 42
    k_h = k_bbox[3] - k_bbox[1]
    draw.rounded_rectangle(
        [(MARGIN_X, y_cursor), (MARGIN_X + k_w, y_cursor + kicker_h)],
        radius=kicker_h // 2,
        fill=(18, 28, 48, 255),
        outline=accent_rgb + (235,),
        width=2,
    )
    draw.text(
        (MARGIN_X + 21, y_cursor + (kicker_h - k_h) // 2 - k_bbox[1]),
        kicker_text,
        font=k_font,
        fill=highlight_rgb + (255,),
    )
    y_cursor += kicker_h + kicker_to_bar_gap

    # 2. Bold Category Accent Bar
    draw.rounded_rectangle(
        [(MARGIN_X, y_cursor), (MARGIN_X + 144, y_cursor + bar_h)],
        radius=5,
        fill=accent_rgb + (255,),
    )
    y_cursor += bar_h + bar_to_hl_gap

    # 3. Bold Hook Headline with Highlight Phrase Accented
    space_w = draw.textlength(" ", font=chosen_h_font)
    for line in chosen_h_lines:
        x_cursor = float(MARGIN_X)
        for pos, (word_idx, word_str) in enumerate(line):
            is_hl = hl_start <= word_idx < hl_end
            fill_col = highlight_rgb + (255,) if is_hl else TEXT_WHITE + (255,)
            draw.text((x_cursor, y_cursor), word_str, font=chosen_h_font, fill=fill_col)
            x_cursor += draw.textlength(word_str, font=chosen_h_font)
            if pos < len(line) - 1:
                x_cursor += space_w
        y_cursor += chosen_h_lh

    y_cursor += hl_to_deck_gap

    # 4. Crisp Explanatory Subtitle (Deck)
    for d_line in chosen_d_lines:
        draw.text((MARGIN_X, y_cursor), d_line, font=chosen_d_font, fill=TEXT_DECK + (255,))
        y_cursor += chosen_d_lh

    y_cursor += deck_to_pills_gap

    # 5. Two Concise Takeaway / Stat Pills (Elevated Solid Dark Editorial Cards)
    badge_font = _load_font(26, bold=True)
    for pill in measured_pills:
        ch = pill["card_h"]
        # Card surface + subtle left accent bar (alpha=255 so convert("RGB") preserves deep slate cleanly)
        draw.rounded_rectangle(
            [(MARGIN_X, y_cursor), (CARD_WIDTH - MARGIN_X, y_cursor + ch)],
            radius=24,
            fill=(18, 29, 50, 255),
            outline=accent_rgb + (210,),
            width=2,
        )
        draw.rounded_rectangle(
            [(MARGIN_X, y_cursor + 18), (MARGIN_X + 7, y_cursor + ch - 18)],
            radius=4,
            fill=accent_rgb + (255,),
        )

        # Numbered circle badge (01 / 02)
        b_size = 62
        bx0 = MARGIN_X + 28
        by0 = y_cursor + (ch - b_size) // 2
        draw.ellipse(
            [(bx0, by0), (bx0 + b_size, by0 + b_size)],
            fill=accent_rgb + (255,),
        )
        nb = draw.textbbox((0, 0), pill["num"], font=badge_font)
        nw = nb[2] - nb[0]
        nh = nb[3] - nb[1]
        draw.text(
            (bx0 + (b_size - nw) // 2 - nb[0], by0 + (b_size - nh) // 2 - nb[1]),
            pill["num"],
            font=badge_font,
            fill=style["badge_fg"] + (255,),
        )

        # Pill text block vertically centered inside card
        tx = bx0 + b_size + 24
        text_total_h = (
            pill["head_h"]
            + (len(pill["lines"]) * pill["line_h"])
            + (4 if (pill["head"] and pill["lines"]) else 0)
        )
        ty = y_cursor + (ch - text_total_h) // 2

        if pill["head"]:
            draw.text(
                (tx, ty),
                pill["head"],
                font=pill_title_font,
                fill=highlight_rgb + (255,),
            )
            ty += pill["head_h"] + 4
        for ln in pill["lines"]:
            draw.text(
                (tx, ty),
                ln,
                font=pill_body_font,
                fill=TEXT_WHITE + (255,),
            )
            ty += pill["line_h"]

        y_cursor += ch + pill_gap

    # --- FOOTER RULE & BRAND ROW (clean, zero source/credit links) ---
    draw.rectangle(
        [(MARGIN_X, divider_y), (CARD_WIDTH - MARGIN_X, divider_y + 2)],
        fill=DIVIDER_SLATE + (255,),
    )
    date_str = str(article.get("date_str") or "")
    cta_font = _load_font(25, bold=True)
    meta_font = _load_font(23, bold=True)

    draw.text(
        (MARGIN_X, divider_y + 34),
        "Full details in caption ↓",
        font=cta_font,
        fill=highlight_rgb + (255,),
    )
    right_primary = f"OZ UNPACKED  •  {date_str}" if date_str else "OZ UNPACKED"
    rp_bbox = draw.textbbox((0, 0), right_primary, font=meta_font)
    rp_w = rp_bbox[2] - rp_bbox[0]
    draw.text(
        (CARD_WIDTH - MARGIN_X - rp_w, divider_y + 35),
        right_primary,
        font=meta_font,
        fill=TEXT_MUTED + (255,),
    )

    out_file = Path(output_path)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(out_file, format="PNG", optimize=True)
    logger.info(
        "Rendered full-card Typographic Infographic card to %s (%d KB, category=%s, visual_mode=%s).",
        out_file,
        out_file.stat().st_size // 1024,
        category,
        VISUAL_MODE_EDITORIAL,
    )
    return out_file


def render_editorial_card(
    payload: Dict[str, Any],
    article: Dict[str, Any],
    output_path: str = POST_OUTPUT_FILE,
    visual_mode_override: Optional[str] = None,
) -> Tuple[Path, bool]:
    """
    Render the 1080x1350 (4:5 portrait) Oz Unpacked editorial card to `output_path`
    using the unified 3-step Smart Visual Fallback Chain:
      1. Reference Image (`article["image_url"]`)
      2. Stock HD Photo Fallback (Pixabay / Pexels with strict tag verification)
      3. Full-Card Typographic Infographic Mode (`visual_mode = "editorial_typographic"`)
    Returns `(Path, photo_used)` and records `payload["visual_mode"]`.
    """
    category = normalize_post_category(
        payload.get("category") or payload.get("category_tag"),
        fallback_text=str(payload.get("hook_headline") or payload.get("headline") or ""),
    )
    style = CATEGORY_STYLES[category]

    image_url = str(article.get("image_url") or "").strip()
    if visual_mode_override == VISUAL_MODE_EDITORIAL:
        visual = {
            "visual_mode": VISUAL_MODE_EDITORIAL,
            "image": None,
            "provider": "override",
            "matched_keyword": "",
        }
    else:
        visual = resolve_post_visual(
            image_url=image_url,
            keywords=payload.get("visual_keywords") or [],
            title=str(payload.get("hook_headline") or article.get("title") or ""),
            deck=str(payload.get("deck") or article.get("summary") or ""),
            category=category,
        )

    visual_mode = str(visual["visual_mode"])
    payload["visual_mode"] = visual_mode
    payload["visual_provider"] = str(visual.get("provider") or "none")

    photo_img: Optional[Image.Image] = visual.get("image")
    photo_used = photo_img is not None

    # Step 3: Switch seamlessly to the full-card Typographic Infographic layout (NO blank top grid box!)
    if not photo_used or visual_mode == VISUAL_MODE_EDITORIAL:
        payload["visual_mode"] = VISUAL_MODE_EDITORIAL
        out_file = _render_typographic_infographic_card(
            payload=payload,
            article=article,
            category=category,
            style=style,
            output_path=output_path,
        )
        return out_file, False

    canvas = Image.new("RGBA", (CARD_WIDTH, CARD_HEIGHT), BG_NAVY + (255,))
    top_zone = _apply_photo_scrims(photo_img)
    canvas.paste(top_zone, (0, 0), top_zone)
    draw = ImageDraw.Draw(canvas)

    accent_rgb = style["accent"]
    highlight_rgb = style["highlight"]

    # --- TOP BAR (padding 56px, y = 46px) ---
    top_y = 46
    pill_h = 58

    # Left: Dark frosted "OZ UNPACKED" brand pill with category-synced accent dot
    brand_font = _load_font(25, bold=True)
    brand_label = "OZ UNPACKED"
    b_bbox = draw.textbbox((0, 0), brand_label, font=brand_font)
    b_text_w = b_bbox[2] - b_bbox[0]
    b_text_h = b_bbox[3] - b_bbox[1]
    brand_w = 26 + 16 + 14 + b_text_w + 26

    draw.rounded_rectangle(
        [(MARGIN_X, top_y), (MARGIN_X + brand_w, top_y + pill_h)],
        radius=pill_h // 2,
        fill=(15, 23, 42, 228),
        outline=accent_rgb + (225,),
        width=2,
    )
    dot_r = 7
    dot_cx = MARGIN_X + 26 + dot_r
    dot_cy = top_y + pill_h // 2
    draw.ellipse(
        [(dot_cx - dot_r, dot_cy - dot_r), (dot_cx + dot_r, dot_cy + dot_r)],
        fill=accent_rgb + (255,),
    )
    draw.text(
        (dot_cx + dot_r + 14, top_y + (pill_h - b_text_h) // 2 - b_bbox[1]),
        brand_label,
        font=brand_font,
        fill=TEXT_WHITE + (255,),
    )

    # Right: Category-themed badge pill (BREAKING red, FINANCE gold, VISA_LAW royal blue, WEATHER amber, AUSTRALIA slate/champagne)
    cat_label = style["label"]
    cat_bg = style["badge_bg"] + (248,)
    cat_fg = style["badge_fg"] + (255,)
    cat_border = style["badge_border"] + (235,)

    cat_font = _load_font(24, bold=True)
    c_bbox = draw.textbbox((0, 0), cat_label, font=cat_font)
    c_text_w = c_bbox[2] - c_bbox[0]
    c_text_h = c_bbox[3] - c_bbox[1]
    cat_w = c_text_w + 48
    cat_x0 = CARD_WIDTH - MARGIN_X - cat_w

    draw.rounded_rectangle(
        [(cat_x0, top_y), (CARD_WIDTH - MARGIN_X, top_y + pill_h)],
        radius=pill_h // 2,
        fill=cat_bg,
        outline=cat_border,
        width=2,
    )
    draw.text(
        (cat_x0 + 24, top_y + (pill_h - c_text_h) // 2 - c_bbox[1]),
        cat_label,
        font=cat_font,
        fill=cat_fg,
    )

    # --- BOTTOM EDITORIAL ZONE (y = 708 .. 1218) ---
    zone_top = 708
    divider_y = 1226
    zone_avail_h = (divider_y - 24) - zone_top

    headline = str(payload.get("hook_headline") or payload.get("headline") or "").strip()
    highlight_phrase = str(payload.get("highlight_phrase") or "").strip()
    deck = str(payload.get("deck") or "").strip()

    headline_words = headline.split()
    hl_start, hl_end = _find_highlight_span(headline_words, highlight_phrase)

    h_font, h_lines, h_lh, d_font, d_lines, d_lh = _fit_editorial_typography(
        draw=draw,
        headline_words=headline_words,
        deck_text=deck,
        max_width=CONTENT_WIDTH,
        max_total_height=zone_avail_h,
    )

    total_block_h = 8 + 24 + (len(h_lines) * h_lh) + 22 + (len(d_lines) * d_lh)
    # Anchor smoothly in the lower editorial zone with slight downward magazine weight
    y_cursor = zone_top + max(0, int((zone_avail_h - total_block_h) * 0.55))

    # Horizontal category-themed accent bar
    draw.rounded_rectangle(
        [(MARGIN_X, y_cursor), (MARGIN_X + 108, y_cursor + 8)],
        radius=4,
        fill=accent_rgb + (255,),
    )
    y_cursor += 8 + 24

    # Render hook headline word-by-word with category highlight_phrase
    space_w = draw.textlength(" ", font=h_font)
    for line in h_lines:
        x_cursor = float(MARGIN_X)
        for pos, (word_idx, word_str) in enumerate(line):
            is_highlighted = hl_start <= word_idx < hl_end
            fill_color = highlight_rgb + (255,) if is_highlighted else TEXT_WHITE + (255,)
            draw.text((x_cursor, y_cursor), word_str, font=h_font, fill=fill_color)
            x_cursor += draw.textlength(word_str, font=h_font)
            if pos < len(line) - 1:
                x_cursor += space_w
        y_cursor += h_lh

    y_cursor += 22

    # Render slate-gray deck subtitle
    for line in d_lines:
        draw.text((MARGIN_X, y_cursor), line, font=d_font, fill=TEXT_DECK + (255,))
        y_cursor += d_lh

    # --- FOOTER RULE & BRAND ROW (clean, no source/credit links) ---
    draw.rectangle(
        [(MARGIN_X, divider_y), (CARD_WIDTH - MARGIN_X, divider_y + 2)],
        fill=DIVIDER_SLATE + (255,),
    )

    date_str = str(article.get("date_str") or "")

    cta_font = _load_font(25, bold=True)
    meta_font = _load_font(23, bold=True)

    cta_text = "Full details in caption ↓"
    draw.text((MARGIN_X, divider_y + 34), cta_text, font=cta_font, fill=highlight_rgb + (255,))

    right_primary = f"OZ UNPACKED  •  {date_str}" if date_str else "OZ UNPACKED"
    rp_bbox = draw.textbbox((0, 0), right_primary, font=meta_font)
    rp_w = rp_bbox[2] - rp_bbox[0]
    draw.text(
        (CARD_WIDTH - MARGIN_X - rp_w, divider_y + 35),
        right_primary,
        font=meta_font,
        fill=TEXT_MUTED + (255,),
    )

    out_file = Path(output_path)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(out_file, format="PNG", optimize=True)
    logger.info(
        "Rendered editorial photo card to %s (%d KB, photo_used=%s).",
        out_file,
        out_file.stat().st_size // 1024,
        photo_used,
    )
    return out_file, photo_used


DEFAULT_MAX_POSTS_PER_RUN = 1


def _get_max_posts_per_run(override: Optional[int] = None) -> int:
    if override is not None:
        return max(1, int(override))
    raw = os.getenv("MAX_POSTS_PER_RUN", str(DEFAULT_MAX_POSTS_PER_RUN)).strip()
    try:
        return max(1, int(raw))
    except ValueError:
        logger.warning("Invalid MAX_POSTS_PER_RUN='%s'; falling back to %d.", raw, DEFAULT_MAX_POSTS_PER_RUN)
        return DEFAULT_MAX_POSTS_PER_RUN


def run_post_pipeline(
    posted_file: str = POSTED_FILE,
    max_posts: Optional[int] = None,
    metadata_file: str = POST_METADATA_FILE,
    output_image_file: str = POST_OUTPUT_FILE,
) -> int:
    _load_local_env()
    dry_run = _is_dry_run()
    limit = _get_max_posts_per_run(max_posts)
    meta_path = Path(metadata_file)

    logger.info(
        "Starting Oz Unpacked Editorial Photo Post pipeline (DRY_RUN=%s, MAX_POSTS_PER_RUN=%d)...",
        dry_run,
        limit,
    )

    # Clear any stale metadata from a previous run so notifier.py never fires
    # a false success email if this run finds 0 new unseen articles.
    if meta_path.is_file():
        try:
            meta_path.unlink()
        except OSError:
            pass

    # Validate Facebook credentials upfront when not in dry-run so we never waste
    # Gemini API quota or PNG rendering if live credentials are missing.
    if not dry_run and not _has_fb_credentials():
        logger.warning(
            "DRY_RUN=false but FB_PAGE_ID / FB_PAGE_ACCESS_TOKEN are missing. "
            "Skipping Gemini generation and card rendering; exiting cleanly."
        )
        return 0

    # 1. Fetch up to MAX_POSTS_PER_RUN newest unseen Australian news articles
    #    (passing exact URL + semantic headline duplicate guard across feeds & batch)
    articles = fetch_unposted_articles_rich(
        posted_file=posted_file,
        skip_platform="facebook",
        max_items=limit,
    )
    if not articles:
        logger.info("No new unposted articles found. Exiting cleanly (0 posts published).")
        return 0

    logger.info("Found %d new unseen article(s) to process (limit=%d).", len(articles), limit)

    processed_posts: List[Dict[str, Any]] = []
    published_posts: List[Dict[str, Any]] = []
    errors: List[str] = []

    for idx, article in enumerate(articles, start=1):
        logger.info(
            "--- Processing breaking news photo post [%d/%d]: %s ---",
            idx,
            len(articles),
            article.get("title", ""),
        )
        try:
            # 2. Generate editorial headline, amber highlight, deck, and full-story Facebook caption
            payload = generate_editorial_post_content(article)

            # 3. Render 1080x1350 editorial card PNG
            out_path, photo_used = render_editorial_card(
                payload=payload,
                article=article,
                output_path=output_image_file,
            )

            item_record: Dict[str, Any] = {
                "article": {
                    "title": article.get("title", ""),
                    "summary": article.get("summary", ""),
                    "link": article.get("link", ""),
                    "published": article.get("published", ""),
                    "source_name": article.get("source_name", article.get("source", "")),
                    "date_str": article.get("date_str", ""),
                    "image_url": article.get("image_url", ""),
                    "full_text_chars": len(article.get("full_text", "")),
                    "relevance_score": payload.get("relevance_score", article.get("relevance_score")),
                    "relevance_reason": article.get("relevance_reason", ""),
                },
                "photo_used": photo_used,
                "visual_mode": payload.get("visual_mode", VISUAL_MODE_EDITORIAL),
                "output_image": str(out_path),
                "generated": payload,
            }

            if dry_run:
                item_record["publish_result"] = {"status": "dry_run"}
                processed_posts.append(item_record)
                logger.info(
                    "DRY_RUN=true [%d/%d]: Skipped Facebook upload; left %s untouched.",
                    idx,
                    len(articles),
                    posted_file,
                )
                continue

            # 4. Publish photo post to Facebook Page and record posted URL (+ title signature) immediately
            fb_res = publish_photo_post(
                image_path=str(out_path),
                caption=payload["fb_post_caption"],
            )
            pub_info = {
                "status": "ok",
                "photo_id": fb_res.get("photo_id"),
                "post_id": fb_res.get("post_id"),
                "published": fb_res.get("published", True),
            }
            item_record["publish_result"] = pub_info
            processed_posts.append(item_record)
            published_posts.append(
                {
                    "category": payload.get("category", "AUSTRALIA"),
                    "relevance_score": payload.get("relevance_score", article.get("relevance_score")),
                    "headline": payload.get("hook_headline") or payload.get("headline") or article.get("title", ""),
                    "photo_id": fb_res.get("photo_id"),
                    "post_id": fb_res.get("post_id"),
                }
            )
            mark_as_posted(
                article["link"],
                filepath=posted_file,
                title=article.get("title", ""),
            )
            logger.info(
                "Published Facebook Editorial Photo Post [%d/%d] successfully (post_id=%s).",
                idx,
                len(articles),
                fb_res.get("post_id"),
            )
        except FacebookPublishingBlockedError as exc:
            logger.error(
                "Facebook publishing is blocked by Meta (%s). Aborting remaining %d article(s) in this run "
                "to avoid wasting Gemini quota or worsening the block.",
                exc,
                len(articles) - idx,
            )
            errors.append(f"{article.get('title', 'article')}: {exc}")
            break
        except Exception as exc:
            logger.exception("Failed processing article '%s': %s", article.get("title", ""), exc)
            errors.append(f"{article.get('title', 'article')}: {exc}")

    # Save complete post metadata for inspection/artifacts & notifier.py summary
    latest = processed_posts[-1] if processed_posts else None
    metadata_dump: Dict[str, Any] = {
        "article": latest["article"] if latest else {},
        "photo_used": latest["photo_used"] if latest else False,
        "visual_mode": latest.get("visual_mode", VISUAL_MODE_EDITORIAL) if latest else VISUAL_MODE_EDITORIAL,
        "output_image": latest["output_image"] if latest else output_image_file,
        "generated": latest["generated"] if latest else {},
        "publish_result": (
            latest["publish_result"]
            if (latest and latest.get("publish_result", {}).get("status") == "ok")
            else {"status": "dry_run" if dry_run else "failed"}
        ),
        "max_posts_per_run": limit,
        "processed_count": len(processed_posts),
        "published_count": len(published_posts),
        "processed_posts": processed_posts,
        "published_posts": published_posts,
        "errors": errors,
        "dry_run": dry_run,
    }
    meta_path.write_text(
        json.dumps(metadata_dump, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    logger.info("Saved editorial post metadata to %s.", meta_path)

    if dry_run:
        logger.info(
            "DRY_RUN=true: Processed %d article(s) without uploading. "
            "Inspect '%s' and '%s' to preview the output.",
            len(processed_posts),
            output_image_file,
            meta_path,
        )
        return 0 if processed_posts else 1

    if not published_posts:
        logger.error("No photo posts succeeded (errors=%s).", errors)
        return 1

    if errors:
        logger.warning(
            "Published %d photo post(s), with %d partial failure(s): %s",
            len(published_posts),
            len(errors),
            errors,
        )
    else:
        logger.info("Published %d Facebook Editorial Photo Post(s) successfully.", len(published_posts))
    return 0


if __name__ == "__main__":
    sys.exit(run_post_pipeline())
