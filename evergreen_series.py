"""
evergreen_series.py
Recurring Weekly Evergreen Explainer Photo Posts for "Oz Unpacked":
  - "Visa Update Wednesday" (Wednesdays -> VISA_LAW royal blue theme)
  - "Aus Finance Friday"    (Fridays    -> FINANCE gold theme)

Generates clean, original, link-free Australian explainer cards (1080x1350 via
post_maker.render_editorial_card) with Smart Hashtag Rotation and deduplicated
topic history (`posted_evergreen_posts.txt`).
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from news_fetcher import (
    MAX_POSTED_ENTRIES,
    apply_smart_hashtags_to_caption,
    extract_hashtags_from_text,
    generate_smart_hashtags,
)
from post_maker import (
    DEFAULT_GEMINI_MODEL,
    ENV_FILE,
    FALLBACK_GEMINI_MODEL,
    _clamp_words,
    _find_highlight_span,
    _has_fb_credentials,
    _is_dry_run,
    _load_local_env,
    render_editorial_card,
)
from uploader_fb import FacebookPublishingBlockedError, publish_photo_post

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("oz_unpacked_evergreen")

BASE_DIR = Path(__file__).resolve().parent
EVERGREEN_HISTORY_FILE = str(BASE_DIR / "posted_evergreen_posts.txt")
EVERGREEN_OUTPUT_IMAGE = str(BASE_DIR / "post_output.png")
EVERGREEN_METADATA_FILE = str(BASE_DIR / "post_metadata.json")

EVERGREEN_SLOTS: Dict[str, Dict[str, Any]] = {
    "visa_wednesday": {
        "slot_id": "visa_wednesday",
        "series_name": "Visa Update Wednesday",
        "weekday_aest": 2,  # Wednesday (Monday=0 .. Sunday=6)
        "category": "VISA_LAW",
        "series_hashtag": "#VisaUpdateWednesday",
        "focus": (
            "Practical Australian visa, skilled migration, student/graduate work rights "
            "(Subclass 500, 485, 482, 189, 190, 491), citizenship residency rules, income "
            "thresholds, or common migration mistakes everyday visa holders in Australia face."
        ),
    },
    "finance_friday": {
        "slot_id": "finance_friday",
        "series_name": "Aus Finance Friday",
        "weekday_aest": 4,  # Friday
        "category": "FINANCE",
        "series_hashtag": "#AusFinanceFriday",
        "focus": (
            "Practical Australian personal finance & cost-of-living explainers: RBA cash rate "
            "impact on mortgages, offset vs redraw accounts, superannuation concessional caps "
            "and fees, HECS-HELP indexation, Medicare levy surcharge thresholds, Stage 3 tax "
            "brackets, or energy/grocery saving traps for Australian households."
        ),
    },
}


class EvergreenSlotPayload(BaseModel):
    topic_slug: str = Field(description="Short lowercase kebab-case topic slug (no spaces).")
    hook_headline: str = Field(
        description="Punchy, scroll-stopping 6 to 8 word hook headline for the 4:5 image card."
    )
    highlight_phrase: str = Field(
        description="2 to 3 EXACT consecutive words verbatim inside `hook_headline` to highlight."
    )
    deck: str = Field(
        description="Crisp 1 to 2 line explanatory subtitle for the card (strictly max 18 words)."
    )
    fb_post_caption: str = Field(
        description=(
            "Complete, original, practical Australian explainer Facebook post: "
            "(1) strong opening series hook line, "
            "(2) 3-4 short scannable paragraphs explaining how the rule/system works in Australia, "
            "(3) 2-4 concise 'Key Takeaways:' bullet points (`• ...`), "
            "(4) a brief discussion question. "
            "STRICTLY NO URLs, NO links, NO 'Source:' or 'Credit:' text, NO hashtag blocks."
        )
    )
    topic_hashtags: List[str] = Field(
        default_factory=list,
        description="2 specific topic hashtags (NO publisher names like #ABCNews or #SBSNews).",
    )
    visual_keywords: List[str] = Field(
        default_factory=list,
        description="2 to 3 short English photo search phrases for optional stock visual fallback.",
    )
    takeaway_pills: List[str] = Field(
        default_factory=list,
        description="2 concise takeaway/stat callouts (max 10 words each, e.g. 'Offset Account: Instant access plus daily interest savings').",
    )


def resolve_slot_for_date(now_utc: Optional[datetime] = None) -> Optional[str]:
    """
    Determine whether today in Australia (UTC+10/+11 AEDT approx UTC+11) matches a
    recurring weekly slot: Wednesday -> 'visa_wednesday', Friday -> 'finance_friday'.
    """
    utc_dt = now_utc or datetime.now(timezone.utc)
    au_dt = utc_dt + timedelta(hours=11)
    wd = au_dt.weekday()
    for slot_id, cfg in EVERGREEN_SLOTS.items():
        if cfg["weekday_aest"] == wd:
            return slot_id
    return None


def load_evergreen_history(filepath: str = EVERGREEN_HISTORY_FILE) -> List[str]:
    path = Path(filepath)
    if not path.is_file():
        return []
    return [l.strip() for l in path.read_text(encoding="utf-8").splitlines() if l.strip() and not l.strip().startswith("#")]


def mark_evergreen_posted(
    slot_id: str,
    topic_slug: str,
    headline: str,
    filepath: str = EVERGREEN_HISTORY_FILE,
    max_entries: int = MAX_POSTED_ENTRIES,
) -> None:
    clean_slug = re.sub(r"[^a-z0-9-]+", "-", str(topic_slug or headline).lower()).strip("-")[:64]
    clean_head = re.sub(r"\s+", " ", str(headline or "").strip())
    date_tag = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    record = f"{date_tag} | {slot_id} | {clean_slug} | {clean_head}"

    path = Path(filepath)
    existing = load_evergreen_history(filepath)
    kept = [ln for ln in existing if f"| {clean_slug} |" not in ln]
    kept.append(record)
    if len(kept) > max_entries:
        kept = kept[-max_entries:]
    path.write_text("\n".join(kept) + "\n", encoding="utf-8")
    logger.info("Recorded evergreen post in %s: %s", filepath, clean_slug)


def normalize_evergreen_payload(
    raw_data: Dict[str, Any],
    slot_id: str,
    posted_file: str = EVERGREEN_HISTORY_FILE,
) -> Dict[str, Any]:
    """Enforce 6-8 word card hook, category theme, zero source links, and rotated smart hashtags."""
    if slot_id not in EVERGREEN_SLOTS:
        raise ValueError(f"Unknown evergreen slot '{slot_id}'. Expected one of {list(EVERGREEN_SLOTS)}.")
    cfg = EVERGREEN_SLOTS[slot_id]
    category = cfg["category"]

    raw_hook = str(raw_data.get("hook_headline") or raw_data.get("headline") or cfg["series_name"]).strip()
    hook_headline = _clamp_words(raw_hook, 8)
    h_words = hook_headline.split()
    highlight = str(raw_data.get("highlight_phrase") or "").strip()
    if _find_highlight_span(h_words, highlight) == (-1, -1) and len(h_words) >= 3:
        start = min(max(1, len(h_words) // 2 - 1), len(h_words) - 2)
        highlight = " ".join(h_words[start : min(start + 3, len(h_words))])

    deck = _clamp_words(raw_data.get("deck") or f"{cfg['series_name']}: practical Australian breakdown.", 18)
    topic_slug = re.sub(r"[^a-z0-9-]+", "-", str(raw_data.get("topic_slug") or hook_headline).lower()).strip("-")[:64]

    raw_caption = str(raw_data.get("fb_post_caption") or "")
    topic_candidates = list(raw_data.get("topic_hashtags") or []) + extract_hashtags_from_text(raw_caption)
    smart_tags = generate_smart_hashtags(
        category=category,
        story_text=f"{cfg['series_name']} {hook_headline} {deck} {raw_caption[:500]}",
        topic_tags=topic_candidates,
        extra_required_tag=cfg["series_hashtag"],
        posted_file=posted_file,
        min_tags=4,
        max_tags=5,
    )
    clean_caption = apply_smart_hashtags_to_caption(raw_caption, smart_tags)

    return {
        "slot_id": slot_id,
        "series_name": cfg["series_name"],
        "topic_slug": topic_slug,
        "category": category,
        "category_tag": cfg["series_name"].upper(),
        "relevance_score": 9,
        "hook_headline": hook_headline,
        "headline": hook_headline,
        "highlight_phrase": highlight,
        "deck": deck,
        "hashtags": smart_tags,
        "fb_post_caption": clean_caption,
        "visual_keywords": [str(k).strip() for k in (raw_data.get("visual_keywords") or []) if str(k).strip()][:3],
        "takeaway_pills": [str(p).strip() for p in (raw_data.get("takeaway_pills") or []) if str(p).strip()][:2],
    }


def generate_evergreen_slot_content(
    slot_id: str,
    history_file: str = EVERGREEN_HISTORY_FILE,
) -> Dict[str, Any]:
    """Generate a fresh, original, link-free explainer post for Visa Update Wednesday or Aus Finance Friday."""
    if slot_id not in EVERGREEN_SLOTS:
        raise ValueError(f"Unknown evergreen slot '{slot_id}'.")
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise ValueError("GEMINI_API_KEY environment variable is not set.")

    cfg = EVERGREEN_SLOTS[slot_id]
    history = load_evergreen_history(history_file)
    history_block = "\n".join(f"- {h}" for h in history[-30:]) if history else "(None yet)"

    prompt = f"""
You are the senior Australian explainer editor for "Oz Unpacked" on Facebook.
Create ONE practical, high-value, original explainer post for our recurring weekly series:

SERIES: {cfg["series_name"]}
CATEGORY: {cfg["category"]}
TOPIC FOCUS: {cfg["focus"]}

PREVIOUSLY COVERED TOPICS (DO NOT REPEAT):
{history_block}

STRICT GUIDELINES:
1. Grounded Australian accuracy: Explain real, well-known Australian rules, agencies
   (Home Affairs, ATO, RBA, ASIC, Fair Work, Services Australia), and practical thresholds.
   Use general factual phrasing ("typically", "under current rules") and note that readers
   should check personal eligibility—never fabricate fake breaking announcements.
2. `hook_headline`: Punchy, scroll-stopping **6 to 8 word** hook headline for the 4:5 image card.
3. `highlight_phrase`: 2 to 3 EXACT consecutive words from `hook_headline` to accent in brand color.
4. `deck`: Crisp 1 to 2 line explanatory subtitle for the card (strictly max 18 words).
5. `fb_post_caption`:
   - Start with a strong opening line referencing "{cfg['series_name']}" (plain text, no markdown `#` or `**`).
   - Follow with 3 to 4 short, clear, scannable paragraphs explaining how it works for everyday Aussies.
   - Include a "Key Takeaways:" section with 2 to 4 bullet points (`• ...`).
   - End with a short engaging discussion question.
   - CRITICAL: NEVER include any URLs, external links, "Source:", "Credit:", or hashtag blocks inside `fb_post_caption`.
6. `topic_hashtags`: 2 specific topic hashtags (NO publisher names like `#ABCNews` or `#SBSNews`).
7. `visual_keywords`: 2 to 3 short concrete English visual search phrases (e.g. `["australian home loan", "mortgage calculator"]`).
8. `takeaway_pills`: 2 concise takeaway/stat callouts (max 10 words each, e.g. `"Offset Account: Reduces daily interest while keeping instant cash access"`).
""".strip()

    primary_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    candidate_models = [primary_model]
    if FALLBACK_GEMINI_MODEL not in candidate_models:
        candidate_models.append(FALLBACK_GEMINI_MODEL)

    interaction = None
    last_exc: Optional[Exception] = None
    for idx, model_name in enumerate(candidate_models):
        is_primary = idx == 0 and len(candidate_models) > 1
        max_tries = 2 if is_primary else 3
        timeout_ms = 25_000 if is_primary else 35_000
        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                timeout=timeout_ms,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        for attempt in range(1, max_tries + 1):
            logger.info("Generating '%s' post with '%s' (attempt %d/%d)...", cfg["series_name"], model_name, attempt, max_tries)
            try:
                interaction = client.interactions.create(
                    model=model_name,
                    input=prompt,
                    response_format={
                        "type": "text",
                        "mime_type": "application/json",
                        "schema": EvergreenSlotPayload.model_json_schema(),
                    },
                    generation_config={"thinking_level": "low"},
                    timeout=timeout_ms / 1000.0,
                )
                break
            except Exception as exc:
                last_exc = exc
                if is_primary and ("429" in str(exc) or "resource_exhausted" in str(exc).lower()):
                    break
                if attempt < max_tries:
                    time.sleep(2.0 * attempt)
        if interaction is not None:
            break

    if interaction is None or not interaction.output_text:
        raise RuntimeError(f"All Gemini models failed for evergreen slot '{slot_id}': {last_exc}")

    parsed = EvergreenSlotPayload.model_validate_json(interaction.output_text)
    return normalize_evergreen_payload(parsed.model_dump(), slot_id=slot_id, posted_file=history_file)


def run_evergreen_slot(
    slot: str = "auto",
    force_dry_run: bool = False,
    history_file: str = EVERGREEN_HISTORY_FILE,
    output_image: str = EVERGREEN_OUTPUT_IMAGE,
    metadata_file: str = EVERGREEN_METADATA_FILE,
) -> int:
    _load_local_env(ENV_FILE)
    dry_run = force_dry_run or _is_dry_run()

    chosen_slot = resolve_slot_for_date() if slot == "auto" else slot
    if not chosen_slot:
        logger.info("Today is neither Wednesday nor Friday (AEST/AEDT); no evergreen slot scheduled. Exiting cleanly.")
        return 0
    if chosen_slot not in EVERGREEN_SLOTS:
        logger.error("Invalid evergreen slot '%s'.", chosen_slot)
        return 1

    if not dry_run and not _has_fb_credentials():
        logger.warning("DRY_RUN=false but Facebook credentials missing; exiting cleanly.")
        return 0

    meta_path = Path(metadata_file)
    if meta_path.is_file():
        try:
            meta_path.unlink()
        except OSError:
            pass

    payload = generate_evergreen_slot_content(chosen_slot, history_file=history_file)
    date_str = datetime.now(timezone.utc).strftime("%d %b %Y").upper()
    card_article = {"title": payload["hook_headline"], "date_str": date_str, "image_url": ""}
    out_path, photo_used = render_editorial_card(payload=payload, article=card_article, output_path=output_image)

    meta: Dict[str, Any] = {
        "article": {"title": payload["hook_headline"], "date_str": date_str, "relevance_score": 9},
        "photo_used": photo_used,
        "visual_mode": payload.get("visual_mode", "editorial_typographic"),
        "output_image": str(out_path),
        "generated": payload,
        "published_posts": [],
        "errors": [],
        "dry_run": dry_run,
    }

    if dry_run:
        meta["publish_result"] = {"status": "dry_run"}
        meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
        logger.info("DRY_RUN=true: Generated evergreen '%s' card at %s.", payload["series_name"], out_path)
        return 0

    try:
        fb_res = publish_photo_post(image_path=str(out_path), caption=payload["fb_post_caption"])
        meta["publish_result"] = {"status": "ok", "photo_id": fb_res.get("photo_id"), "post_id": fb_res.get("post_id")}
        meta["published_posts"].append(
            {
                "category": payload["category"],
                "relevance_score": 9,
                "headline": payload["hook_headline"],
                "photo_id": fb_res.get("photo_id"),
                "post_id": fb_res.get("post_id"),
            }
        )
        mark_evergreen_posted(
            slot_id=chosen_slot,
            topic_slug=payload["topic_slug"],
            headline=payload["hook_headline"],
            filepath=history_file,
        )
        meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
        logger.info("Published evergreen '%s' post (post_id=%s).", payload["series_name"], fb_res.get("post_id"))
        return 0
    except FacebookPublishingBlockedError as exc:
        logger.error("Facebook publishing blocked for evergreen slot: %s", exc)
        meta["publish_result"] = {"status": "failed"}
        meta["errors"].append(str(exc))
        meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
        return 1
    except Exception as exc:
        logger.exception("Failed publishing evergreen slot '%s': %s", chosen_slot, exc)
        meta["publish_result"] = {"status": "failed"}
        meta["errors"].append(str(exc))
        meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
        return 1


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Oz Unpacked Recurring Weekly Evergreen Slots")
    parser.add_argument(
        "--slot",
        default="auto",
        choices=["auto", "visa_wednesday", "finance_friday"],
        help="Target slot ('auto' selects Wednesday/Friday automatically).",
    )
    parser.add_argument("--dry-run", action="store_true", help="Generate card & caption without publishing.")
    args = parser.parse_args(argv)
    return run_evergreen_slot(slot=args.slot, force_dry_run=args.dry_run)


if __name__ == "__main__":
    sys.exit(main())
