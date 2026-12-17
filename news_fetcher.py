"""
news_fetcher.py
Fetches Australian news articles from ABC News (primary) and SBS News (fallback)
RSS feeds and returns the single latest unposted article.

Provides both the fast RSS fetcher for Reels (`fetch_latest_unposted_article`)
and the rich article/image extractor for Editorial Photo Posts
(`fetch_latest_unposted_article_rich`).
"""

from __future__ import annotations

import hashlib
import html
import json
import logging
import os
import re
import time
from collections import deque
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import urljoin, urlparse

import feedparser
import requests
from bs4 import BeautifulSoup

logger = logging.getLogger(__name__)

RSS_FEEDS = [
    ("ABC News Australia", "https://www.abc.net.au/news/feed/51120/rss.xml"),
    ("SBS News", "https://www.sbs.com.au/news/feed"),
]

REQUEST_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (compatible; OzUnpackedBot/1.0; "
        "+https://github.com/oz-unpacked)"
    )
}

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-AU,en;q=0.9",
}

REQUEST_TIMEOUT = 20
ARTICLE_FETCH_TIMEOUT = 10

_BAD_IMAGE_PATTERNS = re.compile(
    r"(1x1|pixel|spacer|beacon|favicon|apple-touch-icon|sprite|blank\.gif|logo[_.-]|/icons?/|\.svg(\?|$)|\.ico(\?|$))",
    re.IGNORECASE,
)

_NOISE_ATTR_PATTERN = re.compile(
    r"(related|promo|newsletter|subscribe|share|social|comment|advert|ad-slot|sidebar|breadcrumb|caption|credit|byline|footer|header|nav|menu|cookie|consent|live-blog-share)",
    re.IGNORECASE,
)

_BOILERPLATE_PREFIXES = (
    "loading",
    "read more",
    "follow us",
    "download the abc",
    "subscribe",
    "sign up",
    "watch live",
    "listen live",
    "copyright",
    "this service may include material",
    "we acknowledge aboriginal",
    "share this article",
)


PARTIAL_PREFIX = "partial:"
TITLE_SEPARATOR = " | "
MAX_POSTED_ENTRIES = 600
SEMANTIC_OVERLAP_THRESHOLD = 0.60
SEMANTIC_JACCARD_THRESHOLD = 0.60
SEMANTIC_MIN_SHARED_TOKENS = 3

_TITLE_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by",
    "for", "from", "had", "has", "have", "he", "her", "his", "how", "in",
    "into", "is", "it", "its", "may", "might", "more", "most", "no", "not",
    "of", "off", "on", "or", "our", "out", "over", "she", "should", "that",
    "the", "their", "them", "there", "they", "this", "to", "up", "was", "we",
    "were", "what", "when", "where", "who", "why", "will", "with", "would",
    "you", "your", "after", "before", "amid", "during", "under", "about",
    "against", "between", "through", "while", "could", "all", "new", "news",
    "live", "update", "breaking", "report", "reports", "says", "say", "said",
    "warn", "warns", "warned", "warning", "call", "calls", "called", "urges",
    "urge", "finds", "found", "shows", "show", "reveals", "reveal", "faces",
    "face", "hit", "hits", "gets", "get", "set", "make", "makes", "plan",
    "plans", "back", "backs", "bid", "australia", "australian", "aussie",
}


def _stem_token(word: str) -> str:
    """Lightweight suffix normalizer for matching reworded news headline keywords."""
    w = word.lower()
    if w in {"billions", "billion"}:
        return "billion"
    if w in {"millions", "million"}:
        return "million"
    if w in {"fines", "fined", "fining"}:
        return "fine"
    if len(w) > 5 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 6 and w.endswith("ing"):
        return w[:-3]
    if len(w) > 5 and w.endswith("ed"):
        stem = w[:-2]
        return stem[:-1] if len(stem) > 3 and stem[-1] == stem[-2] else stem
    if len(w) > 5 and w.endswith("es") and not w.endswith(("ses", "xes", "zes", "ches", "shes")):
        return w[:-1]
    if len(w) > 4 and w.endswith("s") and not w.endswith("ss"):
        return w[:-1]
    return w


def normalize_title_keywords(text: str) -> List[str]:
    """
    Extract ordered, deduplicated meaningful keyword tokens from a news headline
    for semantic cross-outlet duplicate detection.
    """
    cleaned = html.unescape(str(text or "")).lower()
    cleaned = re.sub(r"['’]s\b", "", cleaned)
    cleaned = re.sub(r"[^a-z0-9]+", " ", cleaned)

    tokens: List[str] = []
    seen: Set[str] = set()
    for raw in cleaned.split():
        if raw in _TITLE_STOPWORDS:
            continue
        # Keep meaningful numbers (e.g. 3, 435, 2026) and words >= 2 chars
        if len(raw) < 2 and not raw.isdigit():
            continue
        stemmed = _stem_token(raw)
        if stemmed in _TITLE_STOPWORDS or (len(stemmed) < 2 and not stemmed.isdigit()):
            continue
        if stemmed not in seen:
            seen.add(stemmed)
            tokens.append(stemmed)
    return tokens


def build_title_signature(title: str) -> str:
    """Serialize normalized title keywords into a compact space-separated string."""
    return " ".join(normalize_title_keywords(title))


def _keywords_from_url_slug(url: str) -> Set[str]:
    """
    Fallback keyword extraction from a legacy bare URL slug (when posted_news.txt
    has an older entry without an explicit `| normalized_title_keywords` suffix).
    """
    try:
        path = urlparse(url).path
    except Exception:
        return set()
    segments = [seg for seg in path.split("/") if seg and not seg.isdigit() and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", seg)]
    if not segments:
        return set()
    slug = max(segments, key=len)
    if "-" not in slug and "_" not in slug:
        return set()
    return set(normalize_title_keywords(slug.replace("-", " ").replace("_", " ")))


def _parse_posted_line(raw_line: str) -> Tuple[Optional[str], str, str]:
    """
    Parse a non-comment line from posted_news.txt.
    Supports:
      - Legacy bare URL: `https://...` -> (None, url, "")
      - New URL + title signature: `https://... | kw1 kw2 ...` -> (None, url, "kw1 kw2 ...")
      - Per-platform partial marker: `partial:youtube|https://...` (with optional ` | kw...`)
    """
    line = raw_line.strip()
    if not line or line.startswith("#"):
        return None, "", ""

    platform: Optional[str] = None
    rest = line
    if line.startswith(PARTIAL_PREFIX) and "|" in line:
        head, rest = line.split("|", 1)
        platform = head[len(PARTIAL_PREFIX):].strip().lower() or None
        rest = rest.strip()

    if TITLE_SEPARATOR in rest:
        url_part, sig_part = rest.split(TITLE_SEPARATOR, 1)
        return platform, url_part.strip(), sig_part.strip()
    return platform, rest.strip(), ""


def _trim_posted_lines(
    lines: List[str],
    max_entries: int = MAX_POSTED_ENTRIES,
) -> List[str]:
    """Keep at most the most recent `max_entries` non-empty posted records."""
    non_empty = [l.strip() for l in lines if l.strip()]
    if len(non_empty) <= max_entries:
        return non_empty
    trimmed = non_empty[-max_entries:]
    logger.info(
        "Auto-trimmed posted_news history from %d to the most recent %d entries.",
        len(non_empty),
        len(trimmed),
    )
    return trimmed


def load_posted_urls(filepath: str = "posted_news.txt") -> Set[str]:
    """Load fully posted article URLs from the tracking file (excludes partial markers)."""
    path = Path(filepath)
    if not path.exists():
        return set()
    urls: Set[str] = set()
    for raw in path.read_text(encoding="utf-8").splitlines():
        platform, url, _ = _parse_posted_line(raw)
        if platform is None and url:
            urls.add(url)
    return urls


def load_posted_title_signatures(
    filepath: str = "posted_news.txt",
    include_platform: Optional[str] = None,
) -> List[Tuple[str, Set[str]]]:
    """
    Load `(url, keyword_set)` tuples for all fully posted articles (and optionally
    partially posted entries for `include_platform`), falling back to URL slug keywords
    for legacy bare-URL lines.
    """
    path = Path(filepath)
    if not path.exists():
        return []
    entries: List[Tuple[str, Set[str]]] = []
    target_plat = include_platform.strip().lower() if include_platform else None
    for raw in path.read_text(encoding="utf-8").splitlines():
        platform, url, sig = _parse_posted_line(raw)
        if not url:
            continue
        if platform is not None and platform != target_plat:
            continue
        tokens = set(normalize_title_keywords(sig)) if sig else _keywords_from_url_slug(url)
        if len(tokens) >= 2:
            entries.append((url, tokens))
    return entries


def compute_title_similarity(tokens_a: Set[str], tokens_b: Set[str]) -> Tuple[int, float, float]:
    """Return `(shared_count, jaccard, overlap_coeff)` between two keyword sets."""
    if not tokens_a or not tokens_b:
        return 0, 0.0, 0.0
    shared = len(tokens_a & tokens_b)
    if shared == 0:
        return 0, 0.0, 0.0
    union = len(tokens_a | tokens_b)
    jaccard = shared / union
    overlap = shared / min(len(tokens_a), len(tokens_b))
    return shared, jaccard, overlap


def is_semantic_duplicate_title(
    candidate_title: str,
    posted_signatures: List[Tuple[str, Set[str]]],
    overlap_threshold: float = SEMANTIC_OVERLAP_THRESHOLD,
    jaccard_threshold: float = SEMANTIC_JACCARD_THRESHOLD,
) -> Optional[Tuple[str, float, float]]:
    """
    Check whether `candidate_title` closely matches any recently posted headline.
    Returns `(matched_url, jaccard, overlap)` if duplicate, otherwise None.
    """
    cand_tokens = set(normalize_title_keywords(candidate_title))
    if len(cand_tokens) < 2:
        return None

    for posted_url, posted_tokens in reversed(posted_signatures):
        shared, jaccard, overlap = compute_title_similarity(cand_tokens, posted_tokens)
        if shared >= SEMANTIC_MIN_SHARED_TOKENS and (
            overlap >= overlap_threshold or jaccard >= jaccard_threshold
        ):
            return posted_url, jaccard, overlap
        if shared >= 2 and jaccard >= jaccard_threshold and min(len(cand_tokens), len(posted_tokens)) <= 3:
            return posted_url, jaccard, overlap

    return None


def load_platform_posted_urls(filepath: str = "posted_news.txt") -> Dict[str, Set[str]]:
    """
    Load per-platform partial post records (`partial:<platform>|<url>`) so a partial
    failure on one platform can be retried cleanly without duplicating on the platform
    that already succeeded.
    """
    path = Path(filepath)
    platform_map: Dict[str, Set[str]] = {}
    if not path.exists():
        return platform_map
    for raw in path.read_text(encoding="utf-8").splitlines():
        platform, url, _ = _parse_posted_line(raw)
        if platform and url:
            platform_map.setdefault(platform, set()).add(url)
    return platform_map


def mark_platform_posted(
    url: str,
    platform: str,
    filepath: str = "posted_news.txt",
    title: str = "",
    max_entries: int = MAX_POSTED_ENTRIES,
) -> None:
    """Record that `url` succeeded on a single `platform` (`facebook` or `youtube`)."""
    clean_url = url.strip()
    clean_platform = platform.strip().lower()
    if not clean_url or not clean_platform:
        return
    if clean_url in load_posted_urls(filepath):
        return
    sig = build_title_signature(title)
    marker = f"{PARTIAL_PREFIX}{clean_platform}|{clean_url}"
    if sig:
        marker = f"{marker}{TITLE_SEPARATOR}{sig}"

    path = Path(filepath)
    existing_lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    cleaned = [
        l.strip()
        for l in existing_lines
        if l.strip()
        and not (
            _parse_posted_line(l)[0] == clean_platform
            and _parse_posted_line(l)[1] == clean_url
        )
    ]
    cleaned.append(marker)
    trimmed = _trim_posted_lines(cleaned, max_entries=max_entries)
    path.write_text("\n".join(trimmed) + ("\n" if trimmed else ""), encoding="utf-8")
    logger.info("Recorded partial %s publish in %s: %s", clean_platform, filepath, clean_url)


def mark_as_posted(
    url: str,
    filepath: str = "posted_news.txt",
    title: str = "",
    max_entries: int = MAX_POSTED_ENTRIES,
) -> None:
    """
    Record an article URL (+ normalized title keywords for semantic deduplication)
    as fully posted, collapsing any prior partial markers for the same URL and
    auto-trimming the file to the most recent `max_entries` (default 600) records.
    """
    clean_url = url.strip()
    if not clean_url:
        return
    sig = build_title_signature(title)
    record = f"{clean_url}{TITLE_SEPARATOR}{sig}" if sig else clean_url

    path = Path(filepath)
    existing_lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    cleaned_lines: List[str] = []
    for raw in existing_lines:
        if not raw.strip():
            continue
        plat, existing_url, _ = _parse_posted_line(raw)
        if existing_url == clean_url:
            # Remove any partial markers or older bare record for this same URL
            continue
        cleaned_lines.append(raw.strip())

    cleaned_lines.append(record)
    trimmed = _trim_posted_lines(cleaned_lines, max_entries=max_entries)
    path.write_text("\n".join(trimmed) + ("\n" if trimmed else ""), encoding="utf-8")
    logger.info("Recorded fully posted URL in %s: %s", filepath, clean_url)


def _clean_html(raw_text: str) -> str:
    """Strip HTML tags and normalize whitespace from RSS descriptions."""
    if not raw_text:
        return ""
    text = re.sub(r"<[^>]+>", " ", raw_text)
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def _make_soup(html_text: str) -> BeautifulSoup:
    """Parse HTML using lxml when available, falling back to stdlib html.parser."""
    try:
        return BeautifulSoup(html_text, "lxml")
    except Exception:
        return BeautifulSoup(html_text, "html.parser")


def format_article_date(published_raw: str) -> str:
    """Format an RSS or ISO date string as '17 DEC 2026' (UTC fallback)."""
    raw = (published_raw or "").strip()
    if raw:
        try:
            dt = parsedate_to_datetime(raw)
            return dt.strftime("%d %b %Y").upper()
        except Exception:
            pass
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return dt.strftime("%d %b %Y").upper()
        except Exception:
            pass
    return datetime.now(timezone.utc).strftime("%d %b %Y").upper()


def _is_valid_image_url(url: str) -> bool:
    """Return True if URL looks like a real photo rather than an icon or tracking pixel."""
    clean = (url or "").strip()
    if not clean or clean.startswith("data:"):
        return False
    if not (clean.startswith("http://") or clean.startswith("https://")):
        return False
    if _BAD_IMAGE_PATTERNS.search(clean):
        return False
    return True


def _parse_int(val: Any) -> int:
    try:
        return int(str(val).strip())
    except Exception:
        return 0


def _score_editorial_image(width: int, height: int, url: str) -> float:
    """
    Score candidate image quality for landscape editorial frames (1080x780 FB card = 1.38
    and 912x484 Reels hero = 1.88). Scores by effective horizontal resolution + aspect-ratio
    closeness so tall portrait crops of the same width never outrank clean 4:3 / 3:2 / 16:9
    landscape editorial photos.
    """
    w = width or 600
    h = height or 450
    ratio = w / max(1, h)

    # Prefer clean landscape framing (3:2, 4:3, 16:9) over portrait crops of equal width
    if 1.28 <= ratio <= 1.62:
        # Ideal 4:3 (1.33) and 3:2 (1.50) editorial framing
        ratio_mult = 1.55
    elif 1.62 < ratio <= 1.88:
        # Clean 16:9 widescreen (1.78)
        ratio_mult = 1.42
    elif 0.95 <= ratio < 1.28:
        # Square / near-square (1:1)
        ratio_mult = 1.05
    elif ratio > 1.88:
        # Ultra-wide banner
        ratio_mult = 0.72
    else:
        # Portrait (e.g., 3:4 or 9:16) — fallback only when no landscape crop exists
        ratio_mult = 0.52

    # Base score scales primarily with width (clamped at 1600px) plus slight tie-break on height
    res_score = float(min(w, 1600)) + float(min(h, 900)) * 0.08
    # Small preference for ratio closest to 1.45 (3:2 / 4:3 sweet spot for both FB and Reels)
    closeness_bonus = max(0.0, 20.0 - abs(ratio - 1.45) * 25.0)
    watermark_mult = 0.45 if "watermark" in url.lower() else 1.0
    return (res_score * ratio_mult + closeness_bonus) * watermark_mult


def extract_rss_image_url(entry: Any, base_url: str = "") -> Tuple[Optional[str], int]:
    """
    Extract the highest-resolution valid image URL directly from an RSS entry
    (media_content, media_thumbnail, enclosures, or inline <img> tags).
    Returns (url, estimated_width).
    """
    candidates: List[Tuple[float, int, str]] = []

    # 1. media:content
    for item in entry.get("media_content") or []:
        url = urljoin(base_url, str(item.get("url") or "").strip())
        mime = str(item.get("type") or "").lower()
        medium = str(item.get("medium") or "").lower()
        if (mime and not mime.startswith("image/")) or (medium and medium != "image"):
            continue
        width = _parse_int(item.get("width"))
        height = _parse_int(item.get("height"))
        if (width and width < 240) or (height and height < 150):
            continue
        if _is_valid_image_url(url):
            w_est = width or 800
            h_est = height or 600
            candidates.append((_score_editorial_image(w_est, h_est, url), w_est, url))

    # 2. media:thumbnail
    for item in entry.get("media_thumbnail") or []:
        url = urljoin(base_url, str(item.get("url") or "").strip())
        width = _parse_int(item.get("width"))
        height = _parse_int(item.get("height"))
        if (width and width < 240) or (height and height < 150):
            continue
        if _is_valid_image_url(url):
            w_est = width or 500
            h_est = height or 375
            candidates.append((_score_editorial_image(w_est, h_est, url) * 0.95, w_est, url))

    # 3. enclosures / image links
    for item in (entry.get("enclosures") or []) + (entry.get("links") or []):
        mime = str(item.get("type") or "").lower()
        rel = str(item.get("rel") or "").lower()
        if not (mime.startswith("image/") or rel == "enclosure"):
            continue
        url = urljoin(base_url, str(item.get("href") or item.get("url") or "").strip())
        if _is_valid_image_url(url):
            candidates.append((_score_editorial_image(700, 500, url), 700, url))

    # 4. Inline <img> inside content / summary / description
    html_blobs: List[str] = []
    for block in entry.get("content") or []:
        if isinstance(block, dict) and block.get("value"):
            html_blobs.append(str(block["value"]))
    for field in ("summary", "description"):
        if entry.get(field):
            html_blobs.append(str(entry[field]))

    for blob in html_blobs:
        if "<img" not in blob.lower():
            continue
        soup = _make_soup(blob)
        for img in soup.find_all("img"):
            src = urljoin(base_url, str(img.get("src") or img.get("data-src") or "").strip())
            width = _parse_int(img.get("width"))
            height = _parse_int(img.get("height"))
            if (width and width < 240) or (height and height < 150):
                continue
            if _is_valid_image_url(src):
                w_est = width or 500
                h_est = height or 375
                candidates.append((_score_editorial_image(w_est, h_est, src), w_est, src))

    if not candidates:
        return None, 0

    candidates.sort(key=lambda item: item[0], reverse=True)
    _, best_width, best_url = candidates[0]
    return best_url, best_width


def fetch_article_html(url: str, timeout: int = ARTICLE_FETCH_TIMEOUT) -> Optional[str]:
    """Download article HTML with a browser-like User-Agent and timeout."""
    if not url:
        return None
    try:
        resp = requests.get(url, headers=BROWSER_HEADERS, timeout=timeout)
        resp.raise_for_status()
        content_type = resp.headers.get("Content-Type", "").lower()
        if "html" not in content_type and "xml" not in content_type:
            return None
        return resp.text
    except Exception as exc:
        logger.warning("Failed to fetch article HTML (%s): %s", url, exc)
        return None


def extract_meta_image_from_html(html_text: str, base_url: str) -> Optional[str]:
    """Extract high-resolution og:image or twitter:image from article HTML."""
    soup = _make_soup(html_text)
    meta_selectors = [
        ("meta", {"property": "og:image:secure_url"}),
        ("meta", {"property": "og:image"}),
        ("meta", {"name": "twitter:image"}),
        ("meta", {"name": "twitter:image:src"}),
        ("meta", {"property": "twitter:image"}),
    ]

    for tag_name, attrs in meta_selectors:
        for tag in soup.find_all(tag_name, attrs=attrs):
            content = str(tag.get("content") or "").strip()
            if not content:
                continue
            resolved = urljoin(base_url, content)
            if _is_valid_image_url(resolved):
                return resolved

    link_tag = soup.find("link", rel="image_src")
    if link_tag and link_tag.get("href"):
        resolved = urljoin(base_url, str(link_tag["href"]).strip())
        if _is_valid_image_url(resolved):
            return resolved

    return None


def extract_full_text_from_html(
    html_text: str,
    fallback_summary: str = "",
    max_chars: int = 3500,
) -> str:
    """
    Extract clean main body paragraphs from article HTML using BeautifulSoup,
    stripping scripts, styles, nav, headers, footers, ads, and figure captions,
    trimmed cleanly around max_chars.
    """
    if not html_text:
        return fallback_summary

    soup = _make_soup(html_text)

    # Remove non-editorial tags completely
    for tag in soup.find_all(
        [
            "script",
            "style",
            "noscript",
            "iframe",
            "svg",
            "nav",
            "header",
            "footer",
            "aside",
            "form",
            "button",
            "figcaption",
            "figure",
        ]
    ):
        tag.decompose()

    # Remove likely ad / promo / related / social containers
    for tag in list(soup.find_all(True)):
        if tag.attrs is None:
            continue
        role = str(tag.get("role") or "")
        if role in {"navigation", "banner", "contentinfo", "complementary"}:
            tag.decompose()
            continue
        attr_blob = " ".join(
            [
                str(tag.get("id") or ""),
                " ".join(tag.get("class") or []),
                str(tag.get("data-component") or ""),
                str(tag.get("aria-label") or ""),
            ]
        )
        # Keep the primary article body container intact while stripping nested promos
        if tag.name not in {"body", "main", "article"} and _NOISE_ATTR_PATTERN.search(attr_blob):
            # Avoid accidentally deleting an outer wrapper that holds the main article text
            if len(tag.find_all("p")) <= 2:
                tag.decompose()

    root = soup.find("article") or soup.find("main") or soup.body or soup

    paragraphs: List[str] = []
    seen: Set[str] = set()
    for p in root.find_all("p"):
        text = re.sub(r"\s+", " ", p.get_text(" ", strip=True)).strip()
        text = html.unescape(text)
        if len(text) < 35:
            continue
        lower = text.lower()
        if any(lower.startswith(prefix) for prefix in _BOILERPLATE_PREFIXES):
            continue
        if text in seen:
            continue
        seen.add(text)
        paragraphs.append(text)

    if not paragraphs:
        return fallback_summary

    assembled: List[str] = []
    total_len = 0
    for para in paragraphs:
        added_len = len(para) + (2 if assembled else 0)
        if total_len + added_len > max_chars:
            if not assembled:
                assembled.append(para[:max_chars].rsplit(" ", 1)[0].rstrip(",;:") + "...")
            break
        assembled.append(para)
        total_len += added_len

    result = "\n\n".join(assembled).strip()
    if len(result) < 100 and fallback_summary:
        return fallback_summary
    return result


def _fetch_feed(url: str) -> feedparser.FeedParserDict:
    """Download and parse an RSS feed with a proper User-Agent and timeout."""
    response = requests.get(url, headers=REQUEST_HEADERS, timeout=REQUEST_TIMEOUT)
    response.raise_for_status()
    return feedparser.parse(response.content)


def _find_latest_unposted_entry(
    posted_file: str = "posted_news.txt",
    skip_platform: Optional[str] = None,
) -> Optional[Tuple[Dict[str, str], Any]]:
    """Internal helper returning both the normalized article dict and raw RSS entry."""
    posted_urls = load_posted_urls(posted_file)
    if skip_platform:
        posted_urls |= load_platform_posted_urls(posted_file).get(skip_platform.lower(), set())
    posted_signatures = load_posted_title_signatures(
        posted_file,
        include_platform=skip_platform,
    )
    logger.info(
        "Loaded %d posted URL(s) and %d headline signature(s) from %s.",
        len(posted_urls),
        len(posted_signatures),
        posted_file,
    )

    for source_name, feed_url in RSS_FEEDS:
        try:
            logger.info("Checking RSS feed: %s (%s)", source_name, feed_url)
            feed = _fetch_feed(feed_url)
        except Exception as exc:
            logger.warning("Failed to fetch %s feed: %s", source_name, exc)
            continue

        if getattr(feed, "bozo", False) and not feed.entries:
            logger.warning(
                "Malformed or empty RSS feed from %s: %s",
                source_name,
                getattr(feed, "bozo_exception", "unknown error"),
            )
            continue

        for entry in feed.entries:
            link = (entry.get("link") or "").strip()
            title = _clean_html(entry.get("title") or "")
            if not link or not title:
                continue

            if link in posted_urls:
                continue

            dup_match = is_semantic_duplicate_title(title, posted_signatures)
            if dup_match:
                matched_url, jaccard, overlap = dup_match
                logger.info(
                    "Skipping semantic duplicate story from %s: '%s' "
                    "(matches %s; jaccard=%.2f, overlap=%.2f).",
                    source_name,
                    title,
                    matched_url,
                    jaccard,
                    overlap,
                )
                continue

            summary = _clean_html(
                entry.get("summary")
                or entry.get("description")
                or ""
            )
            published = (entry.get("published") or entry.get("updated") or "").strip()
            pub_ts = _parse_published_ts(published)

            article = {
                "title": title,
                "summary": summary,
                "link": link,
                "published": published,
                "published_ts": pub_ts,
                "source": source_name,
                "source_name": source_name,
                "date_str": format_article_date(published),
            }
            logger.info("Selected unposted article from %s: %s", source_name, title)
            return article, entry

        logger.info("No new unposted articles found in %s.", source_name)

    logger.info("All RSS feeds checked; no unposted articles available.")
    return None


def fetch_latest_unposted_article(
    posted_file: str = "posted_news.txt",
) -> Optional[Dict[str, str]]:
    """
    Check primary (ABC News) then fallback (SBS News) RSS feeds and return
    the single latest article whose link is not in posted_news.txt.
    (Fully backward-compatible with main.py Reels pipeline.)
    """
    found = _find_latest_unposted_entry(posted_file=posted_file)
    if not found:
        return None
    article, _ = found
    return article


def _parse_published_ts(published_raw: str) -> float:
    """Parse an RSS or ISO date string into a UTC epoch float (0.0 on failure)."""
    raw = (published_raw or "").strip()
    if not raw:
        return 0.0
    try:
        dt = parsedate_to_datetime(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except Exception:
        pass
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except Exception:
        return 0.0


def _enrich_article_entry(article: Dict[str, str], raw_entry: Any) -> Dict[str, Any]:
    """Enrich a normalized RSS article with clean image_url and full_text."""
    link = article["link"]
    rss_img_url, rss_img_width = extract_rss_image_url(raw_entry, base_url=link)
    article_html = fetch_article_html(link, timeout=ARTICLE_FETCH_TIMEOUT)

    og_img_url = (
        extract_meta_image_from_html(article_html, base_url=link)
        if article_html
        else None
    )

    if rss_img_url and rss_img_width >= 600:
        image_url = rss_img_url
    elif og_img_url:
        image_url = og_img_url
    else:
        image_url = rss_img_url or ""

    full_text = (
        extract_full_text_from_html(
            article_html,
            fallback_summary=article["summary"],
            max_chars=3500,
        )
        if article_html
        else article["summary"]
    )

    corroborating = article.get("cross_checked_summaries") or []
    if corroborating:
        extra_notes = "\n\n".join(
            strip_source_and_credit_links(s) for s in corroborating if str(s).strip()
        ).strip()
        if extra_notes:
            full_text = (
                f"{full_text}\n\n"
                f"Additional corroborating details from secondary Australian coverage:\n"
                f"{extra_notes}"
            )[:4200].strip()

    enriched: Dict[str, Any] = {
        **article,
        "image_url": image_url,
        "full_text": full_text,
    }
    logger.info(
        "Enriched article: image_found=%s, full_text_chars=%d, cross_checked=%s, date=%s",
        bool(image_url),
        len(full_text),
        bool(article.get("cross_checked")),
        enriched["date_str"],
    )
    return enriched


def _find_unposted_entries(
    posted_file: str = "posted_news.txt",
    skip_platform: Optional[str] = None,
    max_items: int = 2,
) -> List[Tuple[Dict[str, str], Any]]:
    """
    Scan all configured Australian RSS feeds, filter out URL and semantic headline
    duplicates (both against `posted_file` and within the same batch), order by
    newest/highest-priority first, and return up to `max_items` `(article, raw_entry)` pairs.
    """
    limit = max(1, int(max_items))
    posted_urls = load_posted_urls(posted_file)
    if skip_platform:
        posted_urls |= load_platform_posted_urls(posted_file).get(skip_platform.lower(), set())
    posted_signatures = load_posted_title_signatures(
        posted_file,
        include_platform=skip_platform,
    )
    logger.info(
        "Loaded %d posted URL(s) and %d headline signature(s) from %s.",
        len(posted_urls),
        len(posted_signatures),
        posted_file,
    )

    # Collect raw unseen candidates across feeds with timestamp + feed priority
    raw_candidates: List[Tuple[float, int, int, Dict[str, str], Any]] = []
    for feed_idx, (source_name, feed_url) in enumerate(RSS_FEEDS):
        try:
            logger.info("Checking RSS feed: %s (%s)", source_name, feed_url)
            feed = _fetch_feed(feed_url)
        except Exception as exc:
            logger.warning("Failed to fetch %s feed: %s", source_name, exc)
            continue

        if getattr(feed, "bozo", False) and not feed.entries:
            logger.warning(
                "Malformed or empty RSS feed from %s: %s",
                source_name,
                getattr(feed, "bozo_exception", "unknown error"),
            )
            continue

        for entry_idx, entry in enumerate(feed.entries):
            link = (entry.get("link") or "").strip()
            title = _clean_html(entry.get("title") or "")
            if not link or not title:
                continue
            if link in posted_urls:
                continue

            published = (entry.get("published") or entry.get("updated") or "").strip()
            pub_ts = _parse_published_ts(published)
            summary = _clean_html(
                entry.get("summary")
                or entry.get("description")
                or ""
            )
            article = {
                "title": title,
                "summary": summary,
                "link": link,
                "published": published,
                "published_ts": pub_ts,
                "source": source_name,
                "source_name": source_name,
                "date_str": format_article_date(published),
            }
            raw_candidates.append((pub_ts, feed_idx, entry_idx, article, entry))

    if not raw_candidates:
        logger.info("All RSS feeds checked; no unposted articles available.")
        return []

    # Newest first; break ties by feed priority (ABC primary > SBS) and original feed position
    raw_candidates.sort(key=lambda item: (-item[0], item[1], item[2]))

    selected: List[Tuple[Dict[str, str], Any]] = []
    batch_urls: Set[str] = set(posted_urls)
    batch_signatures: List[Tuple[str, Set[str]]] = list(posted_signatures)

    for _, _, _, article, entry in raw_candidates:
        link = article["link"]
        title = article["title"]
        source_name = article["source"]

        if link in batch_urls:
            continue

        dup_match = is_semantic_duplicate_title(title, batch_signatures)
        if dup_match:
            matched_url, jaccard, overlap = dup_match
            logger.info(
                "Skipping semantic duplicate story from %s: '%s' "
                "(matches %s; jaccard=%.2f, overlap=%.2f).",
                source_name,
                title,
                matched_url,
                jaccard,
                overlap,
            )
            continue

        selected.append((article, entry))
        batch_urls.add(link)
        title_tokens = set(normalize_title_keywords(title))
        if len(title_tokens) >= 2:
            batch_signatures.append((link, title_tokens))

        logger.info(
            "Selected unposted article [%d/%d] from %s: %s",
            len(selected),
            limit,
            source_name,
            title,
        )
        if len(selected) >= limit:
            break

    if not selected:
        logger.info("All unseen RSS entries were filtered as semantic duplicates.")
        return selected

    # Cross-check each selected candidate against articles from OTHER feeds (e.g. ABC + SBS)
    # so corroborating facts are merged cleanly into Gemini's context without leaking source links.
    all_raw_articles = [art for _, _, _, art, _ in raw_candidates]
    for art, _ in selected:
        merge_cross_source_facts(art, all_raw_articles)

    return selected


DEFAULT_SCORING_POOL_SIZE = 5
SCORING_PRIMARY_MODEL = "gemini-3.5-flash-lite"
SCORING_FALLBACK_MODEL = "gemini-4-hydrogen"
_SCORING_CACHE: Dict[Tuple[Tuple[str, str], ...], Dict[int, Tuple[int, str]]] = {}

_MARKDOWN_LINK_RE = re.compile(r"\[([^\]]+)\]\(\s*https?://[^)]+\)", re.IGNORECASE)
_URL_RE = re.compile(r"(?:https?://|www\.)\S+", re.IGNORECASE)
_SOURCE_LINE_RE = re.compile(
    r"^\s*[-•*👉📰🔗📸📷]*\s*(?:news\s+|photo\s+|image\s+|video\s+|article\s+)?"
    r"(?:source|sources|credit|credits|via|read\s+more|full\s+(?:story|article)|original\s+article)\s*[:\-–—].*$",
    re.IGNORECASE,
)
_INLINE_SOURCE_RE = re.compile(
    r"\s*(?:\(\s*(?:source|credit|via)\s*[:\-–—][^)]*\)|(?:source|credit|read\s+more|full\s+(?:story|article))\s*[:\-–—][^\n#]*)",
    re.IGNORECASE,
)


def strip_source_and_credit_links(text: str) -> str:
    """
    Remove all URLs, credit links, and 'Source:' / 'Credit:' attribution lines or
    inline snippets from Facebook/YouTube captions and descriptions while keeping
    paragraphs, bullet points, and hashtags intact.
    """
    if not text:
        return ""

    cleaned_lines: List[str] = []
    for raw_line in str(text).replace("\r\n", "\n").splitlines():
        line = raw_line.strip()
        if not line:
            cleaned_lines.append("")
            continue
        if _SOURCE_LINE_RE.match(line):
            continue
        # Convert markdown links to plain anchor text (unless anchor itself is a URL/source)
        line = _MARKDOWN_LINK_RE.sub(lambda m: "" if _URL_RE.search(m.group(1)) else m.group(1), line)
        line = _INLINE_SOURCE_RE.sub("", line)
        line = _URL_RE.sub("", line)
        # Clean leftover empty brackets or trailing punctuation artifacts from removed URLs
        line = re.sub(r"\(\s*\)|\[\s*\]", "", line)
        line = re.sub(r"[ \t]{2,}", " ", line).strip()
        line = re.sub(r"\s*[-–—|]+\s*$", "", line).strip()
        if not line:
            continue
        if _SOURCE_LINE_RE.match(line):
            continue
        cleaned_lines.append(line)

    result = "\n".join(cleaned_lines)
    result = re.sub(r"\n{3,}", "\n\n", result).strip()
    return result


# ---------- MULTI-SOURCE FACT CROSS-CHECK (ABC + SBS) ----------

def merge_cross_source_facts(
    primary_article: Dict[str, Any],
    other_articles: List[Dict[str, Any]],
    overlap_threshold: float = 0.50,
    jaccard_threshold: float = 0.45,
) -> Dict[str, Any]:
    """
    Cross-check `primary_article` against candidate articles from DIFFERENT feeds
    (e.g., ABC News + SBS News) by headline/keyword similarity. When a matching story
    is found, merge its clean summary facts (strictly stripped of URLs/source credits)
    into `primary_article["cross_checked_summaries"]` and `primary_article["cross_checked"]`.
    """
    primary_title = str(primary_article.get("title") or "")
    primary_link = str(primary_article.get("link") or "")
    primary_source = str(primary_article.get("source_name") or primary_article.get("source") or "").lower()
    primary_tokens = set(normalize_title_keywords(primary_title))

    if len(primary_tokens) < 2:
        primary_article.setdefault("cross_checked", False)
        primary_article.setdefault("cross_checked_summaries", [])
        return primary_article

    merged_summaries: List[str] = list(primary_article.get("cross_checked_summaries") or [])
    seen_texts: Set[str] = {s.lower() for s in merged_summaries}
    primary_summary_clean = strip_source_and_credit_links(str(primary_article.get("summary") or ""))
    if primary_summary_clean:
        seen_texts.add(primary_summary_clean.lower())

    matched_count = 0
    for other in other_articles:
        other_link = str(other.get("link") or "")
        other_source = str(other.get("source_name") or other.get("source") or "").lower()
        if other_link and other_link == primary_link:
            continue
        if primary_source and other_source and other_source == primary_source:
            continue

        other_title = str(other.get("title") or "")
        other_tokens = set(normalize_title_keywords(other_title))
        shared, jaccard, overlap = compute_title_similarity(primary_tokens, other_tokens)
        is_match = (
            (shared >= SEMANTIC_MIN_SHARED_TOKENS and (overlap >= overlap_threshold or jaccard >= jaccard_threshold))
            or (shared >= 2 and jaccard >= 0.55 and min(len(primary_tokens), len(other_tokens)) <= 3)
        )
        if not is_match:
            continue

        other_summary = strip_source_and_credit_links(str(other.get("summary") or ""))
        other_title_clean = strip_source_and_credit_links(other_title)
        snippet_parts = [p for p in (other_title_clean, other_summary) if p]
        snippet = " — ".join(snippet_parts) if len(snippet_parts) == 2 and other_title_clean.lower() not in other_summary.lower() else (other_summary or other_title_clean)
        snippet = strip_source_and_credit_links(snippet)
        if snippet and snippet.lower() not in seen_texts:
            merged_summaries.append(snippet)
            seen_texts.add(snippet.lower())
            matched_count += 1

    primary_article["cross_checked"] = bool(merged_summaries)
    primary_article["cross_checked_summaries"] = merged_summaries[:2]
    if matched_count > 0:
        logger.info(
            "Multi-source cross-check matched %d corroborating feed item(s) for '%s'.",
            matched_count,
            primary_title,
        )
    return primary_article


# ---------- SMART HASHTAG ROTATION ENGINE ----------

CATEGORY_HASHTAG_POOLS: Dict[str, List[str]] = {
    "BREAKING": ["#BreakingNewsAU", "#AusBreaking", "#AustraliaUpdate"],
    "FINANCE": ["#AusFinance", "#CostOfLivingAU", "#AussieMoney", "#AustralianEconomy"],
    "VISA_LAW": ["#AustralianVisa", "#AusLaw", "#MigrationAustralia", "#AussieRules"],
    "WEATHER": ["#AustraliaWeather", "#AusWeather", "#BOMAlert", "#AussieWeather"],
    "AUSTRALIA": ["#AustraliaNews", "#AusNews", "#AussieNews", "#AustraliaToday"],
}

AUSTRALIAN_LOCATION_TAGS: List[Tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bsydney\b", re.IGNORECASE), "#Sydney"),
    (re.compile(r"\bmelbourne\b", re.IGNORECASE), "#Melbourne"),
    (re.compile(r"\bbrisbane\b", re.IGNORECASE), "#Brisbane"),
    (re.compile(r"\bperth\b", re.IGNORECASE), "#Perth"),
    (re.compile(r"\badelaide\b", re.IGNORECASE), "#Adelaide"),
    (re.compile(r"\bcanberra\b|\bact\b", re.IGNORECASE), "#Canberra"),
    (re.compile(r"\bhobart\b", re.IGNORECASE), "#Hobart"),
    (re.compile(r"\bdarwin\b|\bnorthern territory\b", re.IGNORECASE), "#Darwin"),
    (re.compile(r"\bgold coast\b", re.IGNORECASE), "#GoldCoast"),
    (re.compile(r"\bqueensland\b|\bqld\b", re.IGNORECASE), "#Queensland"),
    (re.compile(r"\bvictoria\b|\bvic\b", re.IGNORECASE), "#Victoria"),
    (re.compile(r"\bnew south wales\b|\bnsw\b", re.IGNORECASE), "#NSW"),
    (re.compile(r"\btasmania\b|\btas\b", re.IGNORECASE), "#Tasmania"),
    (re.compile(r"\bwestern australia\b", re.IGNORECASE), "#WesternAustralia"),
    (re.compile(r"\bsouth australia\b", re.IGNORECASE), "#SouthAustralia"),
]

_BANNED_HASHTAG_FRAGMENTS = (
    "abcnews",
    "abcaustralia",
    "sbsnews",
    "sbsaustralia",
    "9news",
    "ninenews",
    "7news",
    "sevennews",
    "skynews",
    "guardian",
    "smh",
    "theage",
    "newscomau",
    "heraldsun",
    "dailytelegraph",
    "afr",
    "reuters",
    "bbc",
    "cnn",
    "apnews",
    "source",
    "credit",
    "http",
    "www",
)

_RECENT_HASHTAG_SETS: deque[frozenset[str]] = deque(maxlen=12)
_HASHTAG_ROTATION_COUNTER = 0


def sanitize_hashtag(raw: str) -> Optional[str]:
    """Normalize a candidate tag into `#PascalOrWord` and reject source/outlet names."""
    token = re.sub(r"[^A-Za-z0-9]+", "", str(raw or "").strip().lstrip("#"))
    if len(token) < 2 or len(token) > 28:
        return None
    low = token.lower()
    if low in {"sbs", "abc", "source", "credit", "link", "news"}:
        return None
    if any(frag in low for frag in _BANNED_HASHTAG_FRAGMENTS):
        return None
    return f"#{token}"


def detect_australian_location_tag(text: str) -> Optional[str]:
    """Detect the primary Australian city or state mentioned in the story."""
    blob = str(text or "")
    if not blob:
        return None
    for pattern, tag in AUSTRALIAN_LOCATION_TAGS:
        if pattern.search(blob):
            return tag
    return None


def _count_history_lines(filepath: str = "posted_news.txt") -> int:
    path = Path(filepath)
    if not path.is_file():
        return 0
    try:
        return sum(1 for l in path.read_text(encoding="utf-8").splitlines() if l.strip())
    except OSError:
        return 0


def generate_smart_hashtags(
    category: str,
    story_text: str,
    topic_tags: Optional[List[str]] = None,
    *,
    brand_tag: str = "#OzUnpacked",
    extra_required_tag: Optional[str] = None,
    include_shorts_tag: bool = False,
    rotation_index: Optional[int] = None,
    posted_file: str = "posted_news.txt",
    min_tags: int = 4,
    max_tags: int = 5,
) -> List[str]:
    """
    Generate 4-5 targeted, rotating hashtags for an Oz Unpacked post/video:
      1. Core brand tag (`#OzUnpacked`)
      2. Primary category tag (`BREAKING` -> `#BreakingNewsAU`, `FINANCE` -> `#AusFinance`,
         `VISA_LAW` -> `#AustralianVisa`/`#AusLaw`, `WEATHER` -> `#AustraliaWeather`,
         `AUSTRALIA` -> `#AustraliaNews`)
      3. Optional series/platform tag (`#VisaUpdateWednesday`, `#AusFinanceFriday`, `#Shorts`)
      4. Detected Australian city/state tag when mentioned in `story_text`
      5. 1-2 topic-specific rotating tags from Gemini (strictly excluding publisher names)

    Rotates secondary tags deterministically + tracks recent emitted sets so two
    consecutive posts never repeat an identical hashtag block.
    """
    global _HASHTAG_ROTATION_COUNTER

    cat_key = str(category or "AUSTRALIA").strip().upper()
    if cat_key not in CATEGORY_HASHTAG_POOLS:
        cat_key = "AUSTRALIA"

    pool = CATEGORY_HASHTAG_POOLS[cat_key]
    if rotation_index is None:
        base_seed = _count_history_lines(posted_file) + _HASHTAG_ROTATION_COUNTER
        story_hash = int(hashlib.sha256(str(story_text or "").encode("utf-8")).hexdigest()[:6], 16)
        rot = base_seed + (story_hash % 7)
    else:
        rot = int(rotation_index)
    _HASHTAG_ROTATION_COUNTER += 1

    # Always keep the category's primary tag strong, while allowing VISA_LAW to alternate
    # cleanly between #AustralianVisa and #AusLaw when appropriate
    if cat_key == "VISA_LAW":
        law_probe = str(story_text or "").lower()
        if any(k in law_probe for k in ("visa", "migrat", "immigrat", "citizenship", "subclass", "pr ", "sponsor")):
            primary_cat_tag = "#AustralianVisa"
        elif any(k in law_probe for k in ("fine", "law", "court", "ban", "penalt", "police", "rule")):
            primary_cat_tag = "#AusLaw"
        else:
            primary_cat_tag = pool[rot % 2]
    else:
        primary_cat_tag = pool[0]

    location_tag = detect_australian_location_tag(story_text)

    clean_topic_tags: List[str] = []
    seen_topic_low: Set[str] = set()
    for raw in topic_tags or []:
        c = sanitize_hashtag(raw)
        if c and c.lower() not in seen_topic_low:
            seen_topic_low.add(c.lower())
            clean_topic_tags.append(c)

    # Rotate topic_tags order deterministically when >2 are provided
    if len(clean_topic_tags) > 2:
        shift = rot % len(clean_topic_tags)
        clean_topic_tags = clean_topic_tags[shift:] + clean_topic_tags[:shift]

    def _assemble(variant_offset: int) -> List[str]:
        chosen: List[str] = []
        seen: Set[str] = set()

        def _add(tag: Optional[str]) -> None:
            if not tag or len(chosen) >= max_tags:
                return
            san = tag if tag in {"#OzUnpacked", "#Shorts"} else sanitize_hashtag(tag)
            if san and san.lower() not in seen:
                seen.add(san.lower())
                chosen.append(san)

        _add(brand_tag)
        _add(primary_cat_tag)
        if extra_required_tag:
            _add(extra_required_tag)
        if location_tag:
            _add(location_tag)

        # Pick 1-2 topic tags (rotated by variant_offset; if retrying to avoid consecutive
        # duplicate sets, leave 1 slot open for a fresh rotating secondary tag)
        if clean_topic_tags:
            t_shift = variant_offset % len(clean_topic_tags)
            rotated_topics = clean_topic_tags[t_shift:] + clean_topic_tags[:t_shift]
            base_budget = 1 if (include_shorts_tag or variant_offset > 0) else 2
            added_topics = 0
            for t in rotated_topics:
                if len(chosen) >= (max_tags - (1 if include_shorts_tag else 0)):
                    break
                if t.lower() not in seen:
                    _add(t)
                    added_topics += 1
                    if added_topics >= base_budget:
                        break

        # Fill up to min_tags..max_tags using rotating secondary category/Australian tags
        backup_pool = pool[1:] + CATEGORY_HASHTAG_POOLS["AUSTRALIA"] + ["#AussieLife", "#AusUpdate"]
        b_shift = (rot + variant_offset) % len(backup_pool)
        rotated_backups = backup_pool[b_shift:] + backup_pool[:b_shift]
        target_before_shorts = max_tags - (1 if include_shorts_tag else 0)
        for b in rotated_backups:
            if len(chosen) >= min(max_tags, max(min_tags, target_before_shorts)):
                break
            _add(b)

        if include_shorts_tag:
            if "#shorts" not in seen:
                if len(chosen) >= max_tags:
                    chosen[-1] = "#Shorts"
                else:
                    chosen.append("#Shorts")

        return chosen[:max_tags]

    # Avoid emitting an identical hashtag set to the immediately preceding post
    prev_set = _RECENT_HASHTAG_SETS[-1] if _RECENT_HASHTAG_SETS else None
    result = _assemble(0)
    if prev_set is not None and frozenset(t.lower() for t in result) == prev_set:
        for attempt in range(1, 6):
            cand = _assemble(attempt)
            if frozenset(t.lower() for t in cand) != prev_set:
                result = cand
                break

    _RECENT_HASHTAG_SETS.append(frozenset(t.lower() for t in result))
    return result


def extract_hashtags_from_text(text: str) -> List[str]:
    """Extract clean hashtags already appearing in text (excluding banned source names)."""
    found = re.findall(r"#[A-Za-z][A-Za-z0-9_]{1,28}", str(text or ""))
    out: List[str] = []
    seen: Set[str] = set()
    for raw in found:
        clean = sanitize_hashtag(raw)
        if clean and clean.lower() not in seen:
            seen.add(clean.lower())
            out.append(clean)
    return out


def apply_smart_hashtags_to_caption(caption_text: str, hashtags: List[str]) -> str:
    """
    Strip source/credit links and any trailing repetitive hashtag lines from `caption_text`,
    then append the clean 4-5 rotated hashtag block on a final line.
    """
    cleaned = strip_source_and_credit_links(caption_text)
    lines = cleaned.splitlines()

    # Drop trailing lines that consist solely of hashtags (so we replace with our rotated 4-5 tags)
    while lines:
        tail = lines[-1].strip()
        if not tail:
            lines.pop()
            continue
        tokens = tail.split()
        if tokens and all(tok.startswith("#") for tok in tokens):
            lines.pop()
            continue
        break

    # Also strip trailing inline hashtags at the end of the final paragraph (1 or more)
    # and scrub any banned publisher/source hashtags (e.g. #ABCNews, #SBSNews) anywhere in body.
    if lines:
        lines[-1] = re.sub(r"(?:\s+#[A-Za-z0-9_]+)+\s*$", "", lines[-1]).rstrip()

    cleaned_body_lines: List[str] = []
    for ln in lines:
        def _keep_or_drop_tag(m: re.Match[str]) -> str:
            tok = m.group(0)
            return tok if sanitize_hashtag(tok) is not None else ""
        ln_clean = re.sub(r"#[A-Za-z0-9_]+", _keep_or_drop_tag, ln)
        ln_clean = re.sub(r"[ \t]{2,}", " ", ln_clean).strip()
        cleaned_body_lines.append(ln_clean)

    body = re.sub(r"\n{3,}", "\n\n", "\n".join(cleaned_body_lines)).strip()
    tag_line = " ".join(hashtags).strip()
    if body and tag_line:
        return f"{body}\n\n{tag_line}"
    return tag_line or body


def _call_gemini_news_scorer(
    candidates: List[Dict[str, Any]],
) -> Dict[int, Tuple[int, str]]:
    """
    Lightweight Gemini call scoring up to 5 candidate articles (1-10) on relevance
    to everyday Australian life. Returns {index: (score_1_to_10, short_reason)}.
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise ValueError("GEMINI_API_KEY not configured for smart news scoring.")

    from google import genai
    from google.genai import types
    from pydantic import BaseModel, Field

    class ScoredCandidate(BaseModel):
        index: int = Field(description="0-based index of the candidate article.")
        score: int = Field(description="Relevance score from 1 (lowest) to 10 (highest).")
        reason: str = Field(description="Short 3-8 word scoring reason.")

    class CandidateScoreBatch(BaseModel):
        scores: List[ScoredCandidate] = Field(description="Score entry for each candidate article.")

    items_text = []
    for idx, art in enumerate(candidates):
        summary_short = re.sub(r"\s+", " ", str(art.get("summary") or ""))[:220]
        items_text.append(
            f"[{idx}] Title: {art.get('title', '')}\n"
            f"    Summary: {summary_short}"
        )

    prompt = (
        "You are the news editor for 'Oz Unpacked', an Australian everyday-life news channel.\n"
        "Score each candidate article from 1 to 10 based on how relevant and impactful it is "
        "to everyday people living in Australia right now.\n\n"
        "SCORING RUBRIC:\n"
        "- 9-10 (Highest): Major Cost of Living / grocery / energy / rent shocks, RBA Interest Rates, "
        "Australian Visa / Migration / Citizenship rule changes, new Australian Laws / Fines / Taxes, "
        "Severe Australian Weather / Bushfire / Flood / Cyclone alerts, or major national Breaking News.\n"
        "- 7-8 (High): Practical Australian housing, transport, Medicare/health, scams/consumer rights, "
        "jobs/wages, or major federal/state policy directly affecting Australians.\n"
        "- 4-6 (Medium): Routine Australian state politics, general business, major Aussie sports.\n"
        "- 1-3 (Low): Foreign political/regional stories with minimal direct impact on everyday Australians, "
        "niche local trivia, celebrity/entertainment filler.\n\n"
        "CANDIDATES:\n"
        + "\n".join(items_text)
        + "\n\nReturn a score (integer 1-10) and short reason for EVERY candidate index."
    )

    primary_model = os.getenv("GEMINI_SCORING_MODEL", SCORING_PRIMARY_MODEL).strip() or SCORING_PRIMARY_MODEL
    models = [primary_model]
    if SCORING_FALLBACK_MODEL not in models:
        models.append(SCORING_FALLBACK_MODEL)

    interaction = None
    last_exc: Optional[Exception] = None
    for model_name in models:
        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                timeout=15_000,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        try:
            logger.info("Smart News Scoring %d candidate(s) with '%s'...", len(candidates), model_name)
            interaction = client.interactions.create(
                model=model_name,
                input=prompt,
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": CandidateScoreBatch.model_json_schema(),
                },
                generation_config={"thinking_level": "low"},
                timeout=15.0,
            )
            if interaction and interaction.output_text:
                break
        except Exception as exc:
            last_exc = exc
            logger.warning("Smart News Scoring with '%s' failed (%s); trying fallback...", model_name, exc)

    if interaction is None or not interaction.output_text:
        raise RuntimeError(f"Smart News Scoring failed on all models: {last_exc}")

    parsed = CandidateScoreBatch.model_validate_json(interaction.output_text)
    score_map: Dict[int, Tuple[int, str]] = {}
    for item in parsed.scores:
        if 0 <= item.index < len(candidates):
            clamped = max(1, min(10, int(item.score)))
            score_map[item.index] = (clamped, str(item.reason or "").strip()[:90])
    return score_map


def score_and_rank_entries(
    entries: List[Tuple[Dict[str, Any], Any]],
    max_candidates: int = DEFAULT_SCORING_POOL_SIZE,
) -> List[Tuple[Dict[str, Any], Any]]:
    """
    Score up to `max_candidates` (default 5) newest unseen candidates via Gemini
    for relevance to everyday Australian life, returning them sorted by:
      1. Highest relevance score (1-10)
      2. Newest published timestamp (tie-breaker)
      3. Original feed rank
    Falls back safely to the incoming newest-first order if scoring fails or <=1 candidate.
    """
    if len(entries) <= 1:
        return entries

    pool_size = max(2, int(max_candidates))
    pool = entries[:pool_size]
    remainder = entries[pool_size:]
    pool_articles = [art for art, _ in pool]

    cache_key = tuple((str(a.get("link") or ""), str(a.get("title") or "")) for a in pool_articles)
    score_map = _SCORING_CACHE.get(cache_key)

    if score_map is None:
        try:
            score_map = _call_gemini_news_scorer(pool_articles)
            if not score_map:
                raise RuntimeError("Scorer returned empty score map.")
            _SCORING_CACHE[cache_key] = score_map
        except Exception as exc:
            logger.warning(
                "Smart News Scoring unavailable (%s); falling back safely to newest-first order.",
                exc,
            )
            return entries

    ranked_pool: List[Tuple[int, float, int, Dict[str, Any], Any]] = []
    for orig_idx, (art, raw_entry) in enumerate(pool):
        score, reason = score_map.get(orig_idx, (5, "default"))
        art["relevance_score"] = score
        art["relevance_reason"] = reason
        pub_ts = float(art.get("published_ts") or _parse_published_ts(str(art.get("published") or "")))
        ranked_pool.append((score, pub_ts, orig_idx, art, raw_entry))
        logger.info(
            "  [Score %2d/10] %s (%s) — %s",
            score,
            art.get("title", ""),
            art.get("source_name", art.get("source", "")),
            reason,
        )

    # Highest score first; tie-break by newest timestamp, then original feed priority
    ranked_pool.sort(key=lambda item: (-item[0], -item[1], item[2]))
    winner = ranked_pool[0][3]
    logger.info(
        "Smart News Scoring winner: [Score %d/10] %s",
        winner.get("relevance_score", 0),
        winner.get("title", ""),
    )

    ordered = [(art, raw_entry) for _, _, _, art, raw_entry in ranked_pool]
    return ordered + remainder


def score_news_candidates(
    candidates: List[Dict[str, Any]],
    max_candidates: int = DEFAULT_SCORING_POOL_SIZE,
) -> List[Dict[str, Any]]:
    """Convenience wrapper accepting plain article dicts and returning smart-ranked dicts."""
    wrapped = [(art, None) for art in candidates]
    ranked = score_and_rank_entries(wrapped, max_candidates=max_candidates)
    return [art for art, _ in ranked]


def fetch_latest_unposted_article_rich(
    posted_file: str = "posted_news.txt",
    skip_platform: Optional[str] = None,
    smart_score: bool = True,
    score_pool_size: int = DEFAULT_SCORING_POOL_SIZE,
) -> Optional[Dict[str, Any]]:
    """
    Fetch the best unposted Australian news article (using Smart News Scoring over
    the top 5 newest unseen candidates when multiple exist), enriched with:
      - image_url (highest-resolution RSS image or og:image / twitter:image fallback)
      - full_text (clean main body text up to ~3,500 chars, or RSS summary fallback)
      - source_name (clean publisher label)
      - date_str (formatted e.g. '17 DEC 2026')
      - relevance_score (1-10 when scored)
    """
    articles = fetch_unposted_articles_rich(
        posted_file=posted_file,
        skip_platform=skip_platform,
        max_items=1,
        smart_score=smart_score,
        score_pool_size=score_pool_size,
    )
    return articles[0] if articles else None


def fetch_unposted_articles_rich(
    posted_file: str = "posted_news.txt",
    skip_platform: Optional[str] = None,
    max_items: int = 1,
    smart_score: bool = True,
    score_pool_size: int = DEFAULT_SCORING_POOL_SIZE,
) -> List[Dict[str, Any]]:
    """
    Fetch up to `max_items` unseen Australian news articles (deduplicated by exact URL
    and semantic headline overlap across feeds and within the batch). When multiple
    unseen candidates exist and `smart_score=True`, scores up to the top `score_pool_size`
    (default 5) newest candidates via Gemini and selects the highest-scoring article(s)
    (tie-broken by newest timestamp), enriching only the selected winner(s).
    """
    limit = max(1, int(max_items))
    fetch_limit = max(limit, int(score_pool_size)) if smart_score else limit
    entries = _find_unposted_entries(
        posted_file=posted_file,
        skip_platform=skip_platform,
        max_items=fetch_limit,
    )
    if not entries:
        return []

    if smart_score and len(entries) > 1:
        entries = score_and_rank_entries(entries, max_candidates=score_pool_size)

    chosen = entries[:limit]
    return [_enrich_article_entry(article, raw_entry) for article, raw_entry in chosen]
