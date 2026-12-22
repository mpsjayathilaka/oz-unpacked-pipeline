"""
main.py
Orchestrator for the "Oz Unpacked" automated Australian News Infographic Video pipeline.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from pathlib import Path

from ai_generator import generate_infographic_content
from news_fetcher import (
    fetch_latest_unposted_article_rich,
    load_platform_posted_urls,
    mark_as_posted,
    mark_platform_posted,
    strip_source_and_credit_links,
)
from uploader_fb import upload_facebook_reel
from uploader_yt import upload_youtube_short
from video_maker import create_infographic_video

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("oz_unpacked")

BASE_DIR = Path(__file__).resolve().parent
ENV_FILE = BASE_DIR / ".env"
POSTED_FILE = str(BASE_DIR / "posted_news.txt")
VOICEOVER_FILE = str(BASE_DIR / "voiceover.mp3")
WORD_TIMINGS_FILE = str(BASE_DIR / "word_timings.json")
OUTPUT_VIDEO_FILE = str(BASE_DIR / "output.mp4")
METADATA_FILE = str(BASE_DIR / "metadata.json")
RENDER_MANIFEST_FILE = str(BASE_DIR / "render_manifest.json")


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
    return bool(os.getenv("FB_PAGE_ID", "").strip() and os.getenv("FB_PAGE_ACCESS_TOKEN", "").strip())


def _has_yt_credentials() -> bool:
    return bool(
        os.getenv("YT_CLIENT_ID", "").strip()
        and os.getenv("YT_CLIENT_SECRET", "").strip()
        and os.getenv("YT_REFRESH_TOKEN", "").strip()
    )


def run_pipeline() -> int:
    _load_local_env()
    dry_run = _is_dry_run()
    logger.info("Starting Oz Unpacked pipeline (DRY_RUN=%s)...", dry_run)

    # Fail fast upfront if DRY_RUN=false and neither platform has credentials,
    # avoiding wasted Gemini API quota and Remotion render time.
    if not dry_run and not _has_fb_credentials() and not _has_yt_credentials():
        logger.error(
            "DRY_RUN=false but neither Facebook nor YouTube credentials are configured. "
            "Skipping Gemini generation and Remotion rendering."
        )
        return 1

    # 1. Fetch latest unposted Australian news article (with image_url + full_text)
    article = fetch_latest_unposted_article_rich(posted_file=POSTED_FILE)
    if not article:
        logger.info("No new unposted articles found. Exiting cleanly.")
        return 0

    # 2. Generate AI infographic script & social metadata via Gemini (strip any source/credit links)
    script_payload = generate_infographic_content(article)
    script_payload["fb_caption"] = strip_source_and_credit_links(script_payload.get("fb_caption") or "")
    script_payload["yt_description"] = strip_source_and_credit_links(script_payload.get("yt_description") or "")

    metadata_dump = {
        "article": article,
        "generated": script_payload,
        "dry_run": dry_run,
    }
    Path(METADATA_FILE).write_text(
        json.dumps(metadata_dump, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    logger.info("Saved generated script & metadata to %s.", METADATA_FILE)

    # 3. Synthesize per-beat Australian voiceover (<58s cap), resolve beat-gated 9:16 B-roll,
    #    write render_manifest.json, and render MP4
    render_info = create_infographic_video(
        script_payload=script_payload,
        source_name=article["source"],
        voiceover_path=VOICEOVER_FILE,
        output_video_path=OUTPUT_VIDEO_FILE,
        word_timings_path=WORD_TIMINGS_FILE,
        article=article,
        persist_state=not dry_run,
        render_manifest_path=RENDER_MANIFEST_FILE,
    )

    metadata_dump["audio_duration"] = render_info["audio_duration"]
    metadata_dump["word_timings"] = render_info["word_timings"]
    metadata_dump["template_id"] = render_info.get("template_id")
    metadata_dump["camera_motion"] = render_info.get("camera_motion")
    metadata_dump["broll"] = render_info.get("broll")
    metadata_dump["render_manifest_file"] = render_info.get("render_manifest_path")
    metadata_dump["render_manifest"] = render_info.get("render_manifest")
    Path(METADATA_FILE).write_text(
        json.dumps(metadata_dump, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    # 4. Dry-run short-circuit (keeps posted_news.txt untouched for testing)
    if dry_run:
        logger.info(
            "DRY_RUN=true: Skipping Facebook Reels & YouTube Shorts uploads. "
            "Inspect '%s' and '%s' to preview the output.",
            OUTPUT_VIDEO_FILE,
            METADATA_FILE,
        )
        return 0

    # 5. Publish to Facebook Reels & YouTube Shorts (tracked independently per platform)
    fb_configured = _has_fb_credentials()
    yt_configured = _has_yt_credentials()
    partial_posted = load_platform_posted_urls(POSTED_FILE)
    article_link = article["link"]

    fb_already_done = article_link in partial_posted.get("facebook", set())
    yt_already_done = article_link in partial_posted.get("youtube", set())

    platform_results: dict[str, dict[str, object]] = {
        "facebook": {
            "configured": fb_configured,
            "status": "already_posted" if fb_already_done else "skipped",
        },
        "youtube": {
            "configured": yt_configured,
            "status": "already_posted" if yt_already_done else "skipped",
        },
    }
    published_platforms = []
    errors = []

    if fb_configured and not fb_already_done:
        try:
            fb_res = upload_facebook_reel(
                video_path=OUTPUT_VIDEO_FILE,
                caption=script_payload["fb_caption"],
            )
            platform_results["facebook"] = {
                "configured": True,
                "status": "ok",
                "video_id": fb_res.get("video_id"),
                "published": fb_res.get("published", True),
            }
            published_platforms.append(f"Facebook Reels (id={fb_res['video_id']})")
        except Exception as exc:
            logger.exception("Facebook Reels upload failed: %s", exc)
            platform_results["facebook"] = {
                "configured": True,
                "status": "failed",
                "error": str(exc),
            }
            errors.append(f"Facebook: {exc}")
    elif fb_already_done:
        logger.info("Skipping Facebook Reels (already published on an earlier partial run).")
    else:
        logger.warning("Facebook credentials not configured; skipping Facebook Reels.")

    if yt_configured and not yt_already_done:
        try:
            yt_res = upload_youtube_short(
                video_path=OUTPUT_VIDEO_FILE,
                title=script_payload["yt_title"],
                description=script_payload["yt_description"],
            )
            platform_results["youtube"] = {
                "configured": True,
                "status": "ok",
                "video_id": yt_res.get("video_id"),
            }
            published_platforms.append(f"YouTube Shorts (id={yt_res['video_id']})")
        except Exception as exc:
            logger.exception("YouTube Shorts upload failed: %s", exc)
            platform_results["youtube"] = {
                "configured": True,
                "status": "failed",
                "error": str(exc),
            }
            errors.append(f"YouTube: {exc}")
    elif yt_already_done:
        logger.info("Skipping YouTube Shorts (already published on an earlier partial run).")
    else:
        logger.warning("YouTube credentials not configured; skipping YouTube Shorts.")

    metadata_dump["publish_results"] = platform_results
    Path(METADATA_FILE).write_text(
        json.dumps(metadata_dump, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    fb_done = (not fb_configured) or platform_results["facebook"]["status"] in {"ok", "already_posted"}
    yt_done = (not yt_configured) or platform_results["youtube"]["status"] in {"ok", "already_posted"}

    if not fb_configured and not yt_configured:
        logger.error("No platform credentials configured. Not marking article as posted.")
        return 1

    if not published_platforms and not (fb_done and yt_done):
        logger.error(
            "All attempted platforms failed (errors=%s). Not marking article as posted.",
            errors,
        )
        return 1

    # 6. Persist exact per-platform status (+ normalized title signature for semantic dedupe)
    #    so partial failures never drop the failed platform and never duplicate succeeded platforms.
    article_title = article.get("title", "")
    if fb_done and yt_done:
        mark_as_posted(article_link, filepath=POSTED_FILE, title=article_title)
        logger.info("Published successfully to all configured platforms: %s", ", ".join(published_platforms))
        return 0

    for plat in ("facebook", "youtube"):
        if platform_results[plat]["status"] == "ok":
            mark_platform_posted(article_link, plat, filepath=POSTED_FILE, title=article_title)

    logger.warning(
        "Partial publish occurred — succeeded: %s; failed: %s. "
        "Recorded only the succeeded platform(s) in %s so the failed platform will retry next run "
        "without duplicating the succeeded platform.",
        published_platforms,
        errors,
        POSTED_FILE,
    )
    return 0


if __name__ == "__main__":
    sys.exit(run_pipeline())
