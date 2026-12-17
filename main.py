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
from news_fetcher import fetch_latest_unposted_article_rich, mark_as_posted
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

    # 1. Fetch latest unposted Australian news article (with image_url + full_text)
    article = fetch_latest_unposted_article_rich(posted_file=POSTED_FILE)
    if not article:
        logger.info("No new unposted articles found. Exiting cleanly.")
        return 0

    # 2. Generate AI infographic script & social metadata via Gemini
    script_payload = generate_infographic_content(article)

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

    # 3. Synthesize Australian voiceover (+ word_timings.json) & render Remotion MP4
    render_info = create_infographic_video(
        script_payload=script_payload,
        source_name=article["source"],
        voiceover_path=VOICEOVER_FILE,
        output_video_path=OUTPUT_VIDEO_FILE,
        word_timings_path=WORD_TIMINGS_FILE,
        article=article,
    )

    metadata_dump["audio_duration"] = render_info["audio_duration"]
    metadata_dump["word_timings"] = render_info["word_timings"]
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

    # 5. Publish to Facebook Reels & YouTube Shorts
    published_platforms = []
    errors = []

    if _has_fb_credentials():
        try:
            fb_res = upload_facebook_reel(
                video_path=OUTPUT_VIDEO_FILE,
                caption=script_payload["fb_caption"],
            )
            published_platforms.append(f"Facebook Reels (id={fb_res['video_id']})")
        except Exception as exc:
            logger.exception("Facebook Reels upload failed: %s", exc)
            errors.append(f"Facebook: {exc}")
    else:
        logger.warning("Facebook credentials not configured; skipping Facebook Reels.")

    if _has_yt_credentials():
        try:
            yt_res = upload_youtube_short(
                video_path=OUTPUT_VIDEO_FILE,
                title=script_payload["yt_title"],
                description=script_payload["yt_description"],
            )
            published_platforms.append(f"YouTube Shorts (id={yt_res['video_id']})")
        except Exception as exc:
            logger.exception("YouTube Shorts upload failed: %s", exc)
            errors.append(f"YouTube: {exc}")
    else:
        logger.warning("YouTube credentials not configured; skipping YouTube Shorts.")

    if not published_platforms:
        logger.error(
            "No platform succeeded (errors=%s). Not marking article as posted.",
            errors or "no credentials configured",
        )
        return 1

    # 6. Mark article as posted so it is never processed twice
    mark_as_posted(article["link"], filepath=POSTED_FILE)
    logger.info("Published successfully to: %s", ", ".join(published_platforms))

    if errors:
        logger.warning("Partial failure occurred on another platform: %s", errors)

    return 0


if __name__ == "__main__":
    sys.exit(run_pipeline())
