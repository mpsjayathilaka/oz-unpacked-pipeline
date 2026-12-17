"""
news_fetcher.py
Fetches Australian news articles from ABC News (primary) and SBS News (fallback)
RSS feeds and returns the single latest unposted article.

Provides both the fast RSS fetcher for Reels (`fetch_latest_unposted_article`)
and the rich article/image extractor for Editorial Photo Posts
(`fetch_latest_unposted_article_rich`).
"""

from __future__ import annotations

import html
import logging
import re
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import urljoin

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


def load_posted_urls(filepath: str = "posted_news.txt") -> Set[str]:
    """Load fully posted article URLs from the tracking file (excludes partial markers)."""
    path = Path(filepath)
    if not path.exists():
        return set()
    lines = path.read_text(encoding="utf-8").splitlines()
    return {
        line.strip()
        for line in lines
        if line.strip()
        and not line.strip().startswith("#")
        and not line.strip().startswith(PARTIAL_PREFIX)
    }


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
        line = raw.strip()
        if not line.startswith(PARTIAL_PREFIX) or "|" not in line:
            continue
        head, url = line.split("|", 1)
        platform = head[len(PARTIAL_PREFIX):].strip().lower()
        clean_url = url.strip()
        if platform and clean_url:
            platform_map.setdefault(platform, set()).add(clean_url)
    return platform_map


def mark_platform_posted(
    url: str,
    platform: str,
    filepath: str = "posted_news.txt",
) -> None:
    """Record that `url` succeeded on a single `platform` (`facebook` or `youtube`)."""
    clean_url = url.strip()
    clean_platform = platform.strip().lower()
    if not clean_url or not clean_platform:
        return
    if clean_url in load_posted_urls(filepath):
        return
    marker = f"{PARTIAL_PREFIX}{clean_platform}|{clean_url}"
    path = Path(filepath)
    existing_lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    if marker in {l.strip() for l in existing_lines}:
        return
    with path.open("a", encoding="utf-8") as fh:
        fh.write(f"{marker}\n")
    logger.info("Recorded partial %s publish in %s: %s", clean_platform, filepath, clean_url)


def mark_as_posted(url: str, filepath: str = "posted_news.txt") -> None:
    """
    Record an article URL as fully posted across all target platforms, collapsing any
    prior `partial:<platform>|<url>` markers for the same URL.
    """
    clean_url = url.strip()
    if not clean_url:
        return
    path = Path(filepath)
    existing_lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    cleaned_lines = [
        l for l in existing_lines
        if not (
            l.strip().startswith(PARTIAL_PREFIX)
            and "|" in l
            and l.split("|", 1)[1].strip() == clean_url
        )
    ]
    if clean_url not in {l.strip() for l in cleaned_lines}:
        cleaned_lines.append(clean_url)
    path.write_text("\n".join(cleaned_lines) + ("\n" if cleaned_lines else ""), encoding="utf-8")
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
    Score candidate image quality for a 1080x780 (~1.38 aspect) editorial photo zone.
    Favors high resolution, clean non-watermarked URLs, and 4:3 / 1:1 / 3:2 framing.
    """
    w = width or 600
    h = height or 450
    area_score = float(min(w, 1600) * min(h, 1200))
    ratio = w / max(1, h)
    # Bonus for framing close to 1080x780 (~1.38) or square 1:1 (~1.0), slight penalty for extreme strips
    if 0.95 <= ratio <= 1.55:
        ratio_mult = 1.35
    elif 0.72 <= ratio <= 1.85:
        ratio_mult = 1.05
    else:
        ratio_mult = 0.65
    watermark_mult = 0.45 if "watermark" in url.lower() else 1.0
    return area_score * ratio_mult * watermark_mult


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
    logger.info("Loaded %d previously posted URL(s) from %s.", len(posted_urls), posted_file)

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

            summary = _clean_html(
                entry.get("summary")
                or entry.get("description")
                or ""
            )
            published = (entry.get("published") or entry.get("updated") or "").strip()

            article = {
                "title": title,
                "summary": summary,
                "link": link,
                "published": published,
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


def fetch_latest_unposted_article_rich(
    posted_file: str = "posted_news.txt",
    skip_platform: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """
    Fetch the latest unposted Australian news article enriched with:
      - image_url (highest-resolution RSS image or og:image / twitter:image fallback)
      - full_text (clean main body text up to ~3,500 chars, or RSS summary fallback)
      - source_name (clean publisher label)
      - date_str (formatted e.g. '17 DEC 2026')
    """
    found = _find_latest_unposted_entry(posted_file=posted_file, skip_platform=skip_platform)
    if not found:
        return None

    article, raw_entry = found
    link = article["link"]

    rss_img_url, rss_img_width = extract_rss_image_url(raw_entry, base_url=link)
    article_html = fetch_article_html(link, timeout=ARTICLE_FETCH_TIMEOUT)

    og_img_url = (
        extract_meta_image_from_html(article_html, base_url=link)
        if article_html
        else None
    )

    # Prefer clean RSS image first (when >= 600px wide), falling back to og:image / twitter:image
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

    enriched: Dict[str, Any] = {
        **article,
        "image_url": image_url,
        "full_text": full_text,
    }

    logger.info(
        "Enriched article: image_found=%s, full_text_chars=%d, date=%s",
        bool(image_url),
        len(full_text),
        enriched["date_str"],
    )
    return enriched
