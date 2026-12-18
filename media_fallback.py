"""
media_fallback.py
Unified 3-Step Smart Visual Fallback Chain shared by BOTH:
  - Editorial Photo Posts (`post_maker.py` & `evergreen_series.py`)
  - 9:16 Reels / Shorts (`video_maker.py` & Remotion)

Fallback Chain:
  Step 1 (Reference Image): Use the fetched news article `image_url` (or local photo) when valid.
  Step 2 (Stock Visual Fallback): If Step 1 is missing/fails, search Pixabay / Pexels using
         visual keywords with strict tag/slug verification (`video_matches_keyword`) so
         unrelated stock media is NEVER inserted.
  Step 3 (No-Media Editorial Mode): If both Step 1 and Step 2 return nothing, flag
         `visual_mode = "editorial_typographic"` so renderers switch cleanly to full-frame
         typographic / kinetic infographic layouts with zero blank boxes or empty frames.

Security: Never prints, logs, or exposes PIXABAY_API_KEY or PEXELS_API_KEY.
"""

from __future__ import annotations

import io
import logging
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence
from urllib.parse import urlparse

import requests
from PIL import Image

from broll_fetcher import (
    DEFAULT_USED_BROLL_FILE,
    fetch_broll_clip,
    video_matches_keyword,
)
from news_fetcher import BROWSER_HEADERS

logger = logging.getLogger(__name__)

VISUAL_MODE_REFERENCE = "reference_image"
VISUAL_MODE_STOCK = "stock_visual"
VISUAL_MODE_EDITORIAL = "editorial_typographic"

MIN_REFERENCE_WIDTH = 300
MIN_REFERENCE_HEIGHT = 200
MIN_STOCK_PHOTO_EDGE = 800

_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "but", "by", "can", "do", "does",
    "for", "from", "get", "has", "have", "how", "in", "into", "is", "it", "its",
    "more", "new", "not", "of", "on", "or", "our", "out", "over", "save", "saves",
    "should", "that", "the", "their", "this", "to", "up", "versus", "vs", "was",
    "what", "when", "where", "which", "who", "why", "will", "with", "you", "your",
    "abc", "sbs", "news", "australia", "australian", "aussie", "oz", "unpacked",
    "friday", "wednesday", "update", "report", "breaking", "latest",
}


def extract_visual_keywords(
    explicit_keywords: Optional[Sequence[str]] = None,
    title: str = "",
    deck: str = "",
    category: str = "",
    max_keywords: int = 3,
) -> List[str]:
    """
    Build 2-3 clean English visual search phrases from explicit Gemini keywords
    (preferred) or by deriving concrete 2-word phrases from title/deck.
    """
    banned_substrings = ("http", "www", "abc", "sbs", "oz unpacked", "ozunpacked", "source", "credit")
    cleaned: List[str] = []
    seen = set()

    for kw in (explicit_keywords or []):
        phrase = re.sub(r"[^A-Za-z0-9\s-]+", " ", str(kw or "").lower())
        phrase = " ".join(phrase.split()[:4]).strip()
        if len(phrase) < 4 or any(b in phrase for b in banned_substrings):
            continue
        if phrase not in seen:
            seen.add(phrase)
            cleaned.append(phrase)
        if len(cleaned) >= max_keywords:
            return cleaned

    # Derive clean visual noun phrases from title + deck if fewer than 2 explicit keywords exist
    raw_blob = re.sub(r"[^A-Za-z0-9\s]+", " ", f"{title} {deck}".lower())
    tokens: List[str] = []
    for tok in raw_blob.split():
        if len(tok) < 3 or tok in _STOPWORDS or tok.isdigit():
            continue
        if tok not in tokens:
            tokens.append(tok)

    if len(tokens) >= 2:
        pair_1 = f"{tokens[0]} {tokens[1]}"
        if pair_1 not in seen:
            seen.add(pair_1)
            cleaned.append(pair_1)
    if len(tokens) >= 4 and len(cleaned) < max_keywords:
        pair_2 = f"{tokens[2]} {tokens[3]}"
        if pair_2 not in seen:
            seen.add(pair_2)
            cleaned.append(pair_2)
    if len(tokens) >= 1 and len(cleaned) < max_keywords:
        cat_hint = {
            "FINANCE": "finance",
            "VISA_LAW": "passport",
            "WEATHER": "weather",
            "BREAKING": "city",
            "AUSTRALIA": "sydney",
        }.get(str(category or "").upper(), "")
        if cat_hint and cat_hint != tokens[0]:
            cand = f"{tokens[0]} {cat_hint}"
            if cand not in seen:
                seen.add(cand)
                cleaned.append(cand)

    return cleaned[:max_keywords]


def download_and_validate_photo(
    image_url: str,
    timeout: int = 10,
    min_w: int = MIN_REFERENCE_WIDTH,
    min_h: int = MIN_REFERENCE_HEIGHT,
) -> Optional[Image.Image]:
    """Download an image URL into a validated RGB PIL.Image; returns None on failure."""
    clean_url = str(image_url or "").strip()
    if not clean_url:
        return None
    try:
        resp = requests.get(clean_url, headers=BROWSER_HEADERS, timeout=timeout)
        resp.raise_for_status()
        img = Image.open(io.BytesIO(resp.content))
        img.load()
        w, h = img.size
        if w < min_w or h < min_h:
            logger.warning("Skipping low-resolution photo (%dx%d).", w, h)
            return None
        return img.convert("RGB")
    except Exception as exc:
        logger.warning("Photo download/decode failed (%s).", type(exc).__name__)
        return None


def _search_pixabay_photo(
    keywords: Sequence[str],
    api_key: str,
    orientation: str = "all",
) -> Optional[Dict[str, Any]]:
    """
    Search Pixabay Images with strict tag/URL slug verification so unrelated photos
    are rejected. Never logs API key or raw query URL.
    """
    for kw in keywords:
        try:
            resp = requests.get(
                "https://pixabay.com/api/",
                headers={"User-Agent": "OzUnpackedMediaFallback/1.0"},
                params={
                    "key": api_key,
                    "q": kw,
                    "image_type": "photo",
                    "orientation": orientation,
                    "per_page": 10,
                    "safesearch": "true",
                    "min_width": MIN_STOCK_PHOTO_EDGE,
                },
                timeout=12,
            )
            resp.raise_for_status()
            payload = resp.json()
        except Exception as exc:
            logger.warning("Pixabay photo search failed for '%s' (%s).", kw, type(exc).__name__)
            continue

        for hit in payload.get("hits") or []:
            w = int(hit.get("imageWidth") or hit.get("webformatWidth") or 0)
            h = int(hit.get("imageHeight") or hit.get("webformatHeight") or 0)
            if max(w, h) < MIN_STOCK_PHOTO_EDGE:
                continue

            tags_blob = str(hit.get("tags") or "")
            page_slug = urlparse(str(hit.get("pageURL") or "")).path.replace("-", " ").replace("/", " ")
            matched, ratio = video_matches_keyword(kw, f"{tags_blob} {page_slug}")
            if not matched:
                continue

            img_url = str(hit.get("largeImageURL") or hit.get("webformatURL") or "").strip()
            if not img_url:
                continue

            logger.info(
                "Step 2 Pixabay HD photo match: id=%s, keyword='%s' (score=%.2f, %dx%d)",
                hit.get("id"),
                kw,
                ratio,
                w,
                h,
            )
            return {
                "provider": "pixabay",
                "photo_id": f"pixabay:{hit.get('id')}",
                "image_url": img_url,
                "matched_keyword": kw,
            }
    return None


def _search_pexels_photo(
    keywords: Sequence[str],
    api_key: str,
    orientation: str = "portrait",
) -> Optional[Dict[str, Any]]:
    """
    Search Pexels Photos with strict alt/URL slug verification so unrelated photos
    are rejected. Never logs API key.
    """
    headers = {"Authorization": api_key, "User-Agent": "OzUnpackedMediaFallback/1.0"}
    for kw in keywords:
        try:
            params: Dict[str, Any] = {"query": kw, "per_page": 10}
            if orientation in ("portrait", "landscape", "square"):
                params["orientation"] = orientation
            resp = requests.get(
                "https://api.pexels.com/v1/search",
                headers=headers,
                params=params,
                timeout=12,
            )
            resp.raise_for_status()
            payload = resp.json()
        except Exception as exc:
            logger.warning("Pexels photo search failed for '%s' (%s).", kw, type(exc).__name__)
            continue

        for photo in payload.get("photos") or []:
            w = int(photo.get("width") or 0)
            h = int(photo.get("height") or 0)
            if max(w, h) < MIN_STOCK_PHOTO_EDGE:
                continue

            alt_text = str(photo.get("alt") or "")
            slug = urlparse(str(photo.get("url") or "")).path.replace("-", " ").replace("/", " ")
            matched, ratio = video_matches_keyword(kw, f"{alt_text} {slug}")
            if not matched:
                continue

            src = photo.get("src") or {}
            img_url = str(src.get("large2x") or src.get("large") or src.get("original") or "").strip()
            if not img_url:
                continue

            logger.info(
                "Step 2 Pexels HD photo match: id=%s, keyword='%s' (score=%.2f, %dx%d)",
                photo.get("id"),
                kw,
                ratio,
                w,
                h,
            )
            return {
                "provider": "pexels",
                "photo_id": f"pexels:{photo.get('id')}",
                "image_url": img_url,
                "matched_keyword": kw,
            }
    return None


def search_stock_photo(
    keywords: Sequence[str],
    orientation: str = "all",
) -> Optional[Dict[str, Any]]:
    """
    Step 2 Stock Photo lookup: tries Pixabay (`PIXABAY_API_KEY`) then Pexels (`PEXELS_API_KEY`)
    using strict keyword/tag matching. Returns dict with downloaded RGB PIL `image` on match,
    or None if keys are unset or no relevant HD photo passes tag verification.
    """
    clean_kws = [str(k).strip() for k in (keywords or []) if str(k).strip()]
    if not clean_kws:
        return None

    pixabay_key = os.getenv("PIXABAY_API_KEY", "").strip()
    pexels_key = os.getenv("PEXELS_API_KEY", "").strip()
    if not pixabay_key and not pexels_key:
        logger.info("Step 2 Stock Photo skipped: PIXABAY_API_KEY and PEXELS_API_KEY are unset.")
        return None

    match: Optional[Dict[str, Any]] = None
    if pixabay_key:
        pb_orient = "vertical" if orientation == "portrait" else ("horizontal" if orientation == "landscape" else "all")
        match = _search_pixabay_photo(clean_kws, pixabay_key, orientation=pb_orient)
    if match is None and pexels_key:
        px_orient = orientation if orientation in ("portrait", "landscape", "square") else ""
        match = _search_pexels_photo(clean_kws, pexels_key, orientation=px_orient)

    if match is None:
        logger.info("Step 2 Stock Photo found no strict keyword match for %s.", clean_kws)
        return None

    img = download_and_validate_photo(match["image_url"], timeout=12, min_w=480, min_h=360)
    if img is None:
        logger.warning("Step 2 Stock Photo download failed after match; continuing fallback.")
        return None

    match["image"] = img
    return match


def resolve_post_visual(
    image_url: str = "",
    keywords: Optional[Sequence[str]] = None,
    title: str = "",
    deck: str = "",
    category: str = "",
    local_image_path: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """
    Unified 3-Step Visual Fallback Chain for 4:5 Editorial Photo Posts (`post_maker.py`):
      1. Reference Image (`image_url` or `local_image_path`) -> `visual_mode = "reference_image"`
      2. Stock Photo Fallback (Pixabay / Pexels + strict tag check) -> `visual_mode = "stock_visual"`
      3. No-Media Editorial Mode -> `visual_mode = "editorial_typographic"`
    """
    # --- STEP 1: Reference Image ---
    if local_image_path and Path(local_image_path).is_file():
        try:
            with Image.open(local_image_path) as im:
                im.load()
                if im.size[0] >= MIN_REFERENCE_WIDTH and im.size[1] >= MIN_REFERENCE_HEIGHT:
                    logger.info("Step 1 Reference Image loaded from local file (%dx%d).", im.size[0], im.size[1])
                    return {
                        "visual_mode": VISUAL_MODE_REFERENCE,
                        "image": im.convert("RGB"),
                        "provider": "local_reference",
                        "matched_keyword": "",
                    }
        except Exception as exc:
            logger.warning("Failed to open local reference image (%s).", type(exc).__name__)

    if str(image_url or "").strip():
        logger.info("Step 1 Reference Image: downloading article photo...")
        ref_img = download_and_validate_photo(image_url, timeout=10)
        if ref_img is not None:
            return {
                "visual_mode": VISUAL_MODE_REFERENCE,
                "image": ref_img,
                "provider": "reference_url",
                "matched_keyword": "",
            }
        logger.warning("Step 1 Reference Image unavailable; escalating to Step 2 stock visual fallback.")

    # --- STEP 2: Stock HD Photo Fallback (Pixabay / Pexels with strict tag verification) ---
    search_kws = extract_visual_keywords(
        explicit_keywords=keywords,
        title=title,
        deck=deck,
        category=category,
    )
    stock = search_stock_photo(search_kws, orientation="all")
    if stock is not None and stock.get("image") is not None:
        return {
            "visual_mode": VISUAL_MODE_STOCK,
            "image": stock["image"],
            "provider": stock["provider"],
            "matched_keyword": stock.get("matched_keyword", ""),
        }

    # --- STEP 3: No-Media Editorial Typographic Infographic Mode ---
    logger.info(
        "Step 3 No-Media Fallback active: visual_mode='%s' (switching to full-card Typographic Infographic layout).",
        VISUAL_MODE_EDITORIAL,
    )
    return {
        "visual_mode": VISUAL_MODE_EDITORIAL,
        "image": None,
        "provider": "none",
        "matched_keyword": "",
    }


def resolve_reel_visuals(
    image_url: str = "",
    keywords: Optional[Sequence[str]] = None,
    dest_photo_path: str | Path = Path("remotion_studio/public/news_photo.jpg"),
    dest_broll_path: str | Path = Path("remotion_studio/public/media/broll.mp4"),
    *,
    title: str = "",
    category: str = "",
    direct_cc_video_url: str = "",
    news_photo_local_path: Optional[str | Path] = None,
    used_broll_path: str | Path = DEFAULT_USED_BROLL_FILE,
    persist_used: bool = True,
    skip_broll: bool = False,
) -> Dict[str, Any]:
    """
    Unified 3-Step Visual Fallback Chain for 9:16 Reels (`video_maker.py` / Remotion):
      1. Reference Image (`image_url` / local file) staged to `dest_photo_path`.
      2. Stock Visual Fallback:
         - Stock Video via `broll_fetcher.fetch_broll_clip` (Tier 1 CC BY -> Tier 2 Pexels/Pixabay).
         - If Step 1 had no reference image, also try Pixabay/Pexels HD vertical Stock Photo
           staged to `dest_photo_path` with strict tag check.
      3. If NEITHER photo NOR stock B-roll video exists -> `visual_mode = "editorial_typographic"`
         so Remotion renders full-screen Kinetic Typography & Animated Fact-Card mode (never blank!).
    """
    photo_dest = Path(dest_photo_path)
    broll_dest = Path(dest_broll_path)

    if photo_dest.exists():
        try:
            photo_dest.unlink()
        except OSError:
            pass

    search_kws = extract_visual_keywords(
        explicit_keywords=keywords,
        title=title,
        category=category,
    )

    news_photo_file = ""
    photo_source = "none"

    # --- STEP 1: Reference Article Photo ---
    if news_photo_local_path and Path(news_photo_local_path).is_file():
        try:
            with Image.open(news_photo_local_path) as im:
                im.load()
                if im.size[0] >= MIN_REFERENCE_WIDTH and im.size[1] >= MIN_REFERENCE_HEIGHT:
                    photo_dest.parent.mkdir(parents=True, exist_ok=True)
                    im.convert("RGB").save(photo_dest, format="JPEG", quality=92, optimize=True)
                    news_photo_file = photo_dest.name
                    photo_source = "reference"
        except Exception as exc:
            logger.warning("Could not stage local Reel photo (%s).", type(exc).__name__)
    elif str(image_url or "").strip():
        ref_img = download_and_validate_photo(image_url, timeout=10)
        if ref_img is not None:
            photo_dest.parent.mkdir(parents=True, exist_ok=True)
            ref_img.save(photo_dest, format="JPEG", quality=92, optimize=True)
            news_photo_file = photo_dest.name
            photo_source = "reference"
            logger.info("Step 1 Reel Reference Photo staged at %s (%dx%d).", photo_dest, ref_img.size[0], ref_img.size[1])

    # --- STEP 2A: Stock Video B-Roll (Tier 1 CC BY -> Tier 2 Pexels/Pixabay) ---
    if skip_broll:
        if broll_dest.exists():
            try:
                broll_dest.unlink()
            except OSError:
                pass
        broll_info: Dict[str, Any] = {
            "tier": 3,
            "provider": "none",
            "clip_id": None,
            "video_path": "",
            "matched_keyword": "",
        }
    else:
        broll_info = fetch_broll_clip(
            keywords=search_kws,
            output_mp4_path=broll_dest,
            direct_cc_video_url=direct_cc_video_url,
            used_ids_path=used_broll_path,
            persist_used=persist_used,
        )

    broll_rel_file = "media/broll.mp4" if broll_info.get("video_path") and broll_dest.is_file() else ""

    # --- STEP 2B: Stock HD Photo Fallback when Step 1 Reference Photo is absent ---
    if not news_photo_file:
        stock_photo = search_stock_photo(search_kws, orientation="portrait")
        if stock_photo is not None and stock_photo.get("image") is not None:
            st_img: Image.Image = stock_photo["image"]
            photo_dest.parent.mkdir(parents=True, exist_ok=True)
            st_img.save(photo_dest, format="JPEG", quality=92, optimize=True)
            news_photo_file = photo_dest.name
            photo_source = f"stock_{stock_photo['provider']}"
            logger.info(
                "Step 2 Reel Stock Photo staged at %s (%s, keyword='%s').",
                photo_dest,
                stock_photo["provider"],
                stock_photo.get("matched_keyword", ""),
            )

    # --- STEP 3: Determine Unified visual_mode ---
    if photo_source == "reference":
        visual_mode = VISUAL_MODE_REFERENCE
    elif news_photo_file or broll_rel_file:
        visual_mode = VISUAL_MODE_STOCK
    else:
        visual_mode = VISUAL_MODE_EDITORIAL
        logger.info(
            "Step 3 Reel Fallback active: visual_mode='%s' (full-screen Kinetic Typography & Animated Fact-Card mode).",
            VISUAL_MODE_EDITORIAL,
        )

    return {
        "visual_mode": visual_mode,
        "news_photo_file": news_photo_file,
        "photo_source": photo_source,
        "broll_file": broll_rel_file,
        "broll_tier": int(broll_info.get("tier") or 3),
        "broll": broll_info,
        "keywords_used": search_kws,
    }
