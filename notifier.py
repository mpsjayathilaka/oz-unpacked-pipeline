"""
notifier.py
Optional, zero-dependency (Python stdlib only) notification helper for the
"Oz Unpacked" GitHub Actions pipelines:
  1. `failure`: Sends a concise workflow failure alert to Discord and/or Telegram
     when optional secrets are configured; skips cleanly otherwise.
  2. `success`: Sends a concise publish summary email over SMTP SSL (e.g., Gmail
     `smtp.gmail.com:465`) when SMTP_USER and SMTP_PASS are configured and a post
     was actually published; skips cleanly otherwise.

Security: Never prints, echoes, or logs any secret, token, password, or webhook URL.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import smtplib
import ssl
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Dict, List, Tuple

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("oz_unpacked_notifier")

DEFAULT_SMTP_HOST = "smtp.gmail.com"
DEFAULT_SMTP_PORT = 465
HTTP_TIMEOUT_SECONDS = 15
SMTP_TIMEOUT_SECONDS = 20


def _utc_now_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def _post_json(url: str, payload: Dict[str, Any], label: str) -> bool:
    """POST JSON using stdlib urllib without ever logging URLs or tokens."""
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "User-Agent": "OzUnpackedNotifier/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT_SECONDS) as resp:
            status = getattr(resp, "status", resp.getcode())
            if 200 <= status < 300:
                logger.info("%s notification sent (HTTP %d).", label, status)
                return True
            logger.warning("%s notification returned HTTP %d.", label, status)
            return False
    except urllib.error.HTTPError as exc:
        logger.warning("%s notification failed with HTTP %d.", label, exc.code)
        return False
    except Exception as exc:
        # Log only exception type to guarantee tokens/URLs can never leak
        logger.warning("%s notification failed (%s).", label, type(exc).__name__)
        return False


def send_failure_alerts(workflow_name: str, run_url: str) -> int:
    """
    Send concise workflow failure alerts via Discord and/or Telegram when optional
    environment secrets are set. Always exits 0 so alert issues never mask failures.
    """
    discord_webhook = os.getenv("DISCORD_WEBHOOK_URL", "").strip()
    tg_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    tg_chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip()

    has_discord = bool(discord_webhook)
    has_telegram = bool(tg_token and tg_chat_id)

    if not has_discord and not has_telegram:
        logger.info(
            "No failure alert secrets configured (DISCORD_WEBHOOK_URL or "
            "TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID); skipping failure alert cleanly."
        )
        return 0

    timestamp = _utc_now_str()
    message = (
        f"[Oz Unpacked] Workflow Failed\n"
        f"Workflow: {workflow_name}\n"
        f"Time: {timestamp}\n"
        f"Run: {run_url}"
    )

    if has_discord:
        _post_json(discord_webhook, {"content": message}, label="Discord")

    if has_telegram:
        tg_url = f"https://api.telegram.org/bot{tg_token}/sendMessage"
        _post_json(
            tg_url,
            {
                "chat_id": tg_chat_id,
                "text": message,
                "disable_web_page_preview": True,
            },
            label="Telegram",
        )

    return 0


def _extract_publish_summary(
    pipeline: str,
    metadata_path: Path,
) -> Tuple[bool, List[str], str, str, str, List[str]]:
    """
    Inspect metadata JSON to determine if a real publish occurred and build clean
    summary details.
    Returns (did_publish, platforms, headline, source_name, article_url, extra_lines).
    """
    if not metadata_path.is_file():
        return False, [], "", "", "", []

    try:
        meta = json.loads(metadata_path.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.warning("Could not parse metadata file (%s); skipping email.", type(exc).__name__)
        return False, [], "", "", "", []

    if meta.get("dry_run") is True:
        return False, [], "", "", "", []

    article = meta.get("article") or {}
    generated = meta.get("generated") or {}
    source_name = str(article.get("source_name") or article.get("source") or "Australian News")
    article_url = str(article.get("link") or "")

    platforms: List[str] = []
    extra_lines: List[str] = []

    if pipeline == "photo_post":
        published_list = meta.get("published_posts")
        if isinstance(published_list, list):
            if not published_list:
                return False, [], "", "", "", []
            count = len(published_list)
            platforms.append(
                f"Facebook Photo Post ({count})" if count > 1 else "Facebook Photo Post"
            )
            first = published_list[0]
            headline = str(first.get("headline") or generated.get("headline") or article.get("title") or "Untitled Post")
            if count > 1:
                headline = f"{headline} (+{count - 1} more)"
            for i, item in enumerate(published_list, start=1):
                pid = item.get("post_id") or item.get("photo_id") or "n/a"
                extra_lines.append(f"Post {i}: {item.get('headline', '')} (id={pid})")
                if item.get("link"):
                    extra_lines.append(f"  Article {i}: {item['link']}")
            return True, platforms, headline, source_name, "" if count > 1 else str(first.get("link") or article_url), extra_lines

        pub_info = meta.get("publish_result") or {}
        if pub_info.get("status") != "ok":
            return False, [], "", "", "", []
        platforms.append("Facebook Photo Post")
        post_id = pub_info.get("post_id") or pub_info.get("photo_id")
        if post_id:
            extra_lines.append(f"Facebook Post ID: {post_id}")
        headline = str(generated.get("headline") or article.get("title") or "Untitled Post")
        return True, platforms, headline, source_name, article_url, extra_lines

    if pipeline == "longform":
        results = meta.get("publish_results") or {}
        fb = results.get("facebook") or {}
        yt = results.get("youtube") or {}
        if fb.get("status") == "ok":
            platforms.append("Facebook 16:9 Video")
            if fb.get("video_id"):
                extra_lines.append(f"Facebook Video ID: {fb['video_id']}")
        if yt.get("status") == "ok":
            platforms.append("YouTube 16:9 Video")
            if yt.get("video_id"):
                extra_lines.append(f"YouTube Video: https://www.youtube.com/watch?v={yt['video_id']}")
        if not platforms:
            return False, [], "", "", "", []
        headline = str(generated.get("yt_title") or generated.get("topic_title") or "Oz Unpacked Deep Dive")
        cat = str(generated.get("category") or "Evergreen Australian Explainer")
        return True, platforms, headline, f"Oz Unpacked ({cat})", "", extra_lines

    # Reels / YouTube Shorts pipeline (`main.py`)
    results = meta.get("publish_results") or {}
    fb = results.get("facebook") or {}
    yt = results.get("youtube") or {}

    if fb.get("status") == "ok":
        platforms.append("Facebook Reel")
        if fb.get("video_id"):
            extra_lines.append(f"Facebook Reel ID: {fb['video_id']}")

    if yt.get("status") == "ok":
        platforms.append("YouTube Short")
        if yt.get("video_id"):
            extra_lines.append(f"YouTube Short: https://youtube.com/shorts/{yt['video_id']}")

    if not platforms:
        return False, [], "", "", "", []

    headline = str(generated.get("yt_title") or generated.get("hook") or article.get("title") or "Untitled Short")
    return True, platforms, headline, source_name, article_url, extra_lines


def send_publish_email(
    pipeline: str,
    metadata_file: str,
    run_url: str,
) -> int:
    """
    Send a concise publish confirmation email over SMTP SSL when SMTP_USER and
    SMTP_PASS are configured and a new post/reel/short was actually published.
    Skips cleanly (exit 0) if optional SMTP secrets are absent or nothing published.
    """
    smtp_user = os.getenv("SMTP_USER", "").strip()
    smtp_pass = os.getenv("SMTP_PASS", "").strip()
    recipient = os.getenv("NOTIFY_EMAIL_TO", "").strip() or smtp_user
    smtp_host = os.getenv("SMTP_HOST", DEFAULT_SMTP_HOST).strip() or DEFAULT_SMTP_HOST
    try:
        smtp_port = int(os.getenv("SMTP_PORT", str(DEFAULT_SMTP_PORT)).strip() or DEFAULT_SMTP_PORT)
    except ValueError:
        smtp_port = DEFAULT_SMTP_PORT

    if not smtp_user or not smtp_pass:
        logger.info(
            "SMTP_USER / SMTP_PASS not configured; skipping publish summary email cleanly."
        )
        return 0

    did_publish, platforms, headline, source_name, article_url, extra_lines = _extract_publish_summary(
        pipeline=pipeline,
        metadata_path=Path(metadata_file),
    )
    if not did_publish:
        logger.info(
            "No new live post was published in this run (dry-run or no unposted articles); "
            "skipping publish summary email."
        )
        return 0

    platform_str = " + ".join(platforms)
    timestamp = _utc_now_str()

    msg = EmailMessage()
    msg["From"] = smtp_user
    msg["To"] = recipient
    msg["Subject"] = f"[Oz Unpacked] Published ({platform_str}): {headline[:85]}"

    body_lines = [
        "Oz Unpacked published new content successfully.",
        "",
        f"Platform(s): {platform_str}",
        f"Headline: {headline}",
        f"Source: {source_name}",
    ]
    if article_url:
        body_lines.append(f"Article: {article_url}")
    body_lines.extend(extra_lines)
    body_lines.extend(
        [
            f"Published At: {timestamp}",
            f"Workflow Run: {run_url}",
        ]
    )
    msg.set_content("\n".join(body_lines) + "\n")

    try:
        context = ssl.create_default_context()
        with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=SMTP_TIMEOUT_SECONDS, context=context) as server:
            server.login(smtp_user, smtp_pass)
            server.send_message(msg)
        logger.info(
            "Publish summary email sent successfully (%s).",
            platform_str,
        )
    except Exception as exc:
        # Never log credentials or detailed SMTP auth payloads
        logger.warning(
            "Failed to send publish summary email (%s); continuing cleanly.",
            type(exc).__name__,
        )

    return 0


def main(argv: List[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Oz Unpacked optional notification helper.")
    subparsers = parser.add_subparsers(dest="command", required=True)

    p_fail = subparsers.add_parser("failure", help="Send Discord/Telegram failure alert if configured.")
    p_fail.add_argument("--workflow", required=True, help="GitHub Actions workflow name.")
    p_fail.add_argument("--run-url", required=True, help="GitHub Actions run URL.")

    p_ok = subparsers.add_parser("success", help="Send SMTP publish summary email if configured.")
    p_ok.add_argument(
        "--pipeline",
        required=True,
        choices=["photo_post", "reel_short", "longform"],
        help="Pipeline type.",
    )
    p_ok.add_argument("--metadata", required=True, help="Path to post_metadata.json or metadata.json.")
    p_ok.add_argument("--run-url", required=True, help="GitHub Actions run URL.")

    args = parser.parse_args(argv)
    if args.command == "failure":
        return send_failure_alerts(workflow_name=args.workflow, run_url=args.run_url)
    return send_publish_email(
        pipeline=args.pipeline,
        metadata_file=args.metadata,
        run_url=args.run_url,
    )


if __name__ == "__main__":
    sys.exit(main())
