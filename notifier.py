"""
notifier.py
Optional, zero-dependency (Python stdlib only) notification helper for the
"Oz Unpacked" GitHub Actions pipelines:
  1. `failure`: Sends a concise workflow failure alert to Telegram and/or Discord
     when optional secrets are configured (prominently highlighting Meta code 368
     publishing blocks when detected in metadata); skips cleanly otherwise.
  2. `success`: Sends a rich publish confirmation via Telegram (category, score,
     headline, post ID) and/or SMTP SSL email when optional secrets are configured
     and a live post was actually published; skips cleanly otherwise.
  3. `digest`: Sends a formatted summary/weekly digest via Telegram and/or SMTP
     email when optional secrets are configured; skips cleanly otherwise.

Security: Never prints, echoes, or logs any secret, token, password, or webhook URL.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import smtplib
import ssl
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("oz_unpacked_notifier")

DEFAULT_SMTP_HOST = "smtp.gmail.com"
DEFAULT_SMTP_PORT = 465
HTTP_TIMEOUT_SECONDS = 15
SMTP_TIMEOUT_SECONDS = 20

_TOKEN_SCRUB_RE = re.compile(
    r"(?:access_token|token|secret|password|key)\s*[=:]\s*['\"]?[^\s,'\"&}]+",
    re.IGNORECASE,
)
_META_368_RE = re.compile(
    r"(?:code\s*[=:]\s*368\b|'code':\s*368\b|\"code\":\s*368\b|4854002|sentry_block_data|confirm your identity|blocked by meta)",
    re.IGNORECASE,
)


def _utc_now_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def _scrub_error_snippet(raw: str, max_len: int = 260) -> str:
    clean = _TOKEN_SCRUB_RE.sub("[REDACTED]", str(raw or ""))
    clean = re.sub(r"\s+", " ", clean).strip()
    if len(clean) > max_len:
        return clean[: max_len - 3].rstrip() + "..."
    return clean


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


def _send_telegram_message(text: str) -> bool:
    """Send a Telegram message when TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set."""
    tg_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    tg_chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip()
    if not tg_token or not tg_chat_id:
        return False
    tg_url = f"https://api.telegram.org/bot{tg_token}/sendMessage"
    # Telegram sendMessage hard limit is 4096 chars
    clipped = text[:4000] + ("\n...(truncated)" if len(text) > 4000 else "")
    return _post_json(
        tg_url,
        {
            "chat_id": tg_chat_id,
            "text": clipped,
            "disable_web_page_preview": True,
        },
        label="Telegram",
    )


def _send_smtp_email(subject: str, body: str) -> bool:
    """Send a plain-text email over SMTP SSL when SMTP_USER and SMTP_PASS are set."""
    smtp_user = os.getenv("SMTP_USER", "").strip()
    smtp_pass = os.getenv("SMTP_PASS", "").strip()
    if not smtp_user or not smtp_pass:
        return False

    recipient = os.getenv("NOTIFY_EMAIL_TO", "").strip() or smtp_user
    smtp_host = os.getenv("SMTP_HOST", DEFAULT_SMTP_HOST).strip() or DEFAULT_SMTP_HOST
    try:
        smtp_port = int(os.getenv("SMTP_PORT", str(DEFAULT_SMTP_PORT)).strip() or DEFAULT_SMTP_PORT)
    except ValueError:
        smtp_port = DEFAULT_SMTP_PORT

    msg = EmailMessage()
    msg["From"] = smtp_user
    msg["To"] = recipient
    msg["Subject"] = subject[:160]
    msg.set_content(body.rstrip() + "\n")

    try:
        context = ssl.create_default_context()
        with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=SMTP_TIMEOUT_SECONDS, context=context) as server:
            server.login(smtp_user, smtp_pass)
            server.send_message(msg)
        logger.info("SMTP email notification sent successfully.")
        return True
    except Exception as exc:
        logger.warning(
            "Failed to send SMTP email notification (%s); continuing cleanly.",
            type(exc).__name__,
        )
        return False


def _extract_failure_details(metadata_file: str = "", error_text: str = "") -> Tuple[bool, str]:
    """
    Inspect optional metadata JSON and/or error text to extract a concise failure
    reason and detect Meta OAuthException code 368 / identity confirmation blocks.
    Returns (is_code_368, concise_reason).
    """
    blobs: List[str] = []
    if error_text:
        blobs.append(str(error_text))

    if metadata_file:
        path = Path(metadata_file)
        if path.is_file():
            try:
                meta = json.loads(path.read_text(encoding="utf-8"))
                raw_errors = meta.get("errors")
                if isinstance(raw_errors, list):
                    blobs.extend(str(e) for e in raw_errors if e)
                pub_results = meta.get("publish_results")
                if isinstance(pub_results, dict):
                    for plat_info in pub_results.values():
                        if isinstance(plat_info, dict) and plat_info.get("error"):
                            blobs.append(str(plat_info["error"]))
            except Exception:
                pass

    combined = " | ".join(blobs)
    is_code_368 = bool(_META_368_RE.search(combined))
    concise = _scrub_error_snippet(combined) if combined else ""
    return is_code_368, concise


def send_failure_alerts(
    workflow_name: str,
    run_url: str,
    metadata_file: str = "",
    error_text: str = "",
) -> int:
    """
    Send concise workflow failure alerts via Discord and/or Telegram when optional
    environment secrets are set (clearly highlighting Meta code 368 publishing blocks).
    Always exits 0 so alert issues never mask workflow status.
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
    is_code_368, details = _extract_failure_details(
        metadata_file=metadata_file,
        error_text=error_text,
    )

    if is_code_368:
        lines = [
            "🚨 [Oz Unpacked] META CODE 368 PUBLISHING BLOCK",
            f"Workflow: {workflow_name}",
            "Action Required: Open the Facebook mobile app and complete Page identity confirmation before automated publishing can resume.",
        ]
        if details:
            lines.append(f"Details: {details}")
        lines.extend([f"Time: {timestamp}", f"Run: {run_url}"])
        message = "\n".join(lines)
    else:
        lines = [
            "⚠️ [Oz Unpacked] Workflow Failed",
            f"Workflow: {workflow_name}",
        ]
        if details:
            lines.append(f"Error: {details}")
        lines.extend([f"Time: {timestamp}", f"Run: {run_url}"])
        message = "\n".join(lines)

    if has_discord:
        _post_json(discord_webhook, {"content": message}, label="Discord")

    if has_telegram:
        _send_telegram_message(message)

    return 0


def _extract_publish_summary(
    pipeline: str,
    metadata_path: Path,
) -> Dict[str, Any]:
    """
    Inspect metadata JSON to determine if a real publish occurred and build structured
    summary details (platforms, category, relevance_score, headline, post_ids, extra_lines).
    """
    empty: Dict[str, Any] = {
        "did_publish": False,
        "platforms": [],
        "category": "",
        "relevance_score": None,
        "headline": "",
        "post_ids": [],
        "extra_lines": [],
    }
    if not metadata_path.is_file():
        return empty

    try:
        meta = json.loads(metadata_path.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.warning("Could not parse metadata file (%s); skipping alert.", type(exc).__name__)
        return empty

    if meta.get("dry_run") is True:
        return empty

    article = meta.get("article") or {}
    generated = meta.get("generated") or {}

    platforms: List[str] = []
    post_ids: List[str] = []
    extra_lines: List[str] = []

    if pipeline == "photo_post":
        published_list = meta.get("published_posts")
        if isinstance(published_list, list):
            if not published_list:
                return empty
            count = len(published_list)
            platforms.append(
                f"Facebook Photo Post ({count})" if count > 1 else "Facebook Photo Post"
            )
            first = published_list[0]
            headline = str(
                first.get("headline")
                or generated.get("hook_headline")
                or generated.get("headline")
                or article.get("title")
                or "Untitled Post"
            )
            if count > 1:
                headline = f"{headline} (+{count - 1} more)"
            category = str(
                first.get("category")
                or generated.get("category")
                or generated.get("category_tag")
                or "AUSTRALIA"
            )
            score = first.get("relevance_score")
            if score is None:
                score = generated.get("relevance_score", article.get("relevance_score"))
            for i, item in enumerate(published_list, start=1):
                pid = str(item.get("post_id") or item.get("photo_id") or "n/a")
                post_ids.append(pid)
                cat_i = item.get("category") or category
                sc_i = item.get("relevance_score")
                sc_tag = f" | {sc_i}/10" if sc_i is not None else ""
                if count > 1:
                    extra_lines.append(f"Post {i} [{cat_i}{sc_tag}]: {item.get('headline', '')} (id={pid})")
                else:
                    extra_lines.append(f"Post ID: {pid}")
            return {
                "did_publish": True,
                "platforms": platforms,
                "category": category,
                "relevance_score": score,
                "headline": headline,
                "post_ids": post_ids,
                "extra_lines": extra_lines,
            }

        pub_info = meta.get("publish_result") or {}
        if pub_info.get("status") != "ok":
            return empty
        platforms.append("Facebook Photo Post")
        post_id = pub_info.get("post_id") or pub_info.get("photo_id")
        if post_id:
            post_ids.append(str(post_id))
            extra_lines.append(f"Post ID: {post_id}")
        headline = str(
            generated.get("hook_headline")
            or generated.get("headline")
            or article.get("title")
            or "Untitled Post"
        )
        category = str(generated.get("category") or generated.get("category_tag") or "AUSTRALIA")
        score = generated.get("relevance_score", article.get("relevance_score"))
        return {
            "did_publish": True,
            "platforms": platforms,
            "category": category,
            "relevance_score": score,
            "headline": headline,
            "post_ids": post_ids,
            "extra_lines": extra_lines,
        }

    if pipeline == "longform":
        results = meta.get("publish_results") or {}
        fb = results.get("facebook") or {}
        yt = results.get("youtube") or {}
        if fb.get("status") == "ok":
            platforms.append("Facebook 16:9 Video")
            if fb.get("video_id"):
                post_ids.append(str(fb["video_id"]))
                extra_lines.append(f"Facebook Video ID: {fb['video_id']}")
        if yt.get("status") == "ok":
            platforms.append("YouTube 16:9 Video")
            if yt.get("video_id"):
                post_ids.append(str(yt["video_id"]))
                extra_lines.append(f"YouTube Video: https://www.youtube.com/watch?v={yt['video_id']}")
        if not platforms:
            return empty
        headline = str(generated.get("yt_title") or generated.get("topic_title") or "Oz Unpacked Deep Dive")
        cat = str(generated.get("category") or "Evergreen Australian Explainer")
        return {
            "did_publish": True,
            "platforms": platforms,
            "category": cat,
            "relevance_score": None,
            "headline": headline,
            "post_ids": post_ids,
            "extra_lines": extra_lines,
        }

    # Reels / YouTube Shorts pipeline (`main.py`)
    results = meta.get("publish_results") or {}
    fb = results.get("facebook") or {}
    yt = results.get("youtube") or {}

    if fb.get("status") == "ok":
        platforms.append("Facebook Reel")
        if fb.get("video_id"):
            post_ids.append(str(fb["video_id"]))
            extra_lines.append(f"Facebook Reel ID: {fb['video_id']}")

    if yt.get("status") == "ok":
        platforms.append("YouTube Short")
        if yt.get("video_id"):
            post_ids.append(str(yt["video_id"]))
            extra_lines.append(f"YouTube Short: https://youtube.com/shorts/{yt['video_id']}")

    if not platforms:
        return empty

    headline = str(generated.get("yt_title") or generated.get("hook") or article.get("title") or "Untitled Short")
    score = article.get("relevance_score")
    return {
        "did_publish": True,
        "platforms": platforms,
        "category": "REEL_SHORT",
        "relevance_score": score,
        "headline": headline,
        "post_ids": post_ids,
        "extra_lines": extra_lines,
    }


def format_publish_notification(summary: Dict[str, Any], run_url: str, timestamp: Optional[str] = None) -> str:
    """Format a crisp Telegram/email publish confirmation message."""
    ts = timestamp or _utc_now_str()
    platform_str = " + ".join(summary["platforms"])
    category = summary.get("category") or "AUSTRALIA"
    score = summary.get("relevance_score")
    headline = summary.get("headline") or "Untitled"

    cat_line = f"Category: {category}"
    if score is not None:
        cat_line += f" | Score: {score}/10"

    lines = [
        "✅ [Oz Unpacked] Published Successfully",
        f"Platform(s): {platform_str}",
        cat_line,
        f"Headline: {headline}",
    ]
    lines.extend(summary.get("extra_lines") or [])
    lines.extend(
        [
            f"Published At: {ts}",
            f"Workflow Run: {run_url}",
        ]
    )
    return "\n".join(lines)


def send_publish_notifications(
    pipeline: str,
    metadata_file: str,
    run_url: str,
) -> int:
    """
    Send rich Telegram and/or SMTP email publish confirmations when optional secrets
    are configured and a live post/reel/video was actually published.
    Skips cleanly (exit 0) if no alert secrets are set or nothing was published.
    """
    has_telegram = bool(
        os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
        and os.getenv("TELEGRAM_CHAT_ID", "").strip()
    )
    has_smtp = bool(
        os.getenv("SMTP_USER", "").strip()
        and os.getenv("SMTP_PASS", "").strip()
    )

    if not has_telegram and not has_smtp:
        logger.info(
            "Neither Telegram (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID) nor SMTP "
            "(SMTP_USER + SMTP_PASS) configured; skipping publish alert cleanly."
        )
        return 0

    summary = _extract_publish_summary(
        pipeline=pipeline,
        metadata_path=Path(metadata_file),
    )
    if not summary["did_publish"]:
        logger.info(
            "No new live post was published in this run (dry-run or no unposted articles); "
            "skipping publish notification."
        )
        return 0

    platform_str = " + ".join(summary["platforms"])
    body = format_publish_notification(summary=summary, run_url=run_url)

    if has_telegram:
        _send_telegram_message(body)

    if has_smtp:
        subject = f"[Oz Unpacked] Published ({platform_str}): {summary['headline'][:85]}"
        _send_smtp_email(subject=subject, body=body)

    return 0


# Backward-compatible alias
send_publish_email = send_publish_notifications


def send_digest_notification(subject: str, body: str) -> Dict[str, Any]:
    """
    Send a weekly/scheduled digest via Telegram and/or SMTP email when configured.
    Skips silently if neither channel has secrets configured.
    """
    has_telegram = bool(
        os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
        and os.getenv("TELEGRAM_CHAT_ID", "").strip()
    )
    has_smtp = bool(
        os.getenv("SMTP_USER", "").strip()
        and os.getenv("SMTP_PASS", "").strip()
    )

    if not has_telegram and not has_smtp:
        logger.info(
            "No Telegram or SMTP secrets configured; skipping digest notification cleanly."
        )
        return {"telegram": False, "email": False, "skipped": True}

    tg_ok = _send_telegram_message(body) if has_telegram else False
    email_ok = _send_smtp_email(subject=subject, body=body) if has_smtp else False
    return {"telegram": tg_ok, "email": email_ok, "skipped": False}


def send_token_expiry_alert(
    token_health: Dict[str, Any],
    run_url: str = "",
) -> Dict[str, Any]:
    """
    Immediately trigger an urgent SMTP email alert (and Telegram mirror if configured)
    when the Facebook Page Access Token is invalid, revoked, expired, or expiring
    within 7 days. Never prints, logs, or includes any token string.
    """
    status = str(token_health.get("status") or "invalid").upper()
    summary = _scrub_error_snippet(str(token_health.get("summary") or "Token requires renewal."), max_len=320)
    days_left = token_health.get("days_remaining")
    expires_str = str(token_health.get("expires_at_utc") or "").strip()
    ts = _utc_now_str()

    if status == "EXPIRING_SOON" and days_left is not None:
        headline_tag = f"EXPIRING IN {days_left:.1f} DAYS"
    elif status == "EXPIRED":
        headline_tag = "EXPIRED"
    else:
        headline_tag = "INVALID / REVOKED"

    subject = f"[URGENT][Oz Unpacked] Facebook Page Token {headline_tag}"
    lines = [
        f"🚨 [Oz Unpacked] URGENT: Facebook Page Access Token {headline_tag}",
        "",
        f"Status: {status}",
        f"Details: {summary}",
    ]
    if expires_str:
        lines.append(f"Expires At (UTC): {expires_str}")
    lines.extend(
        [
            "",
            "Action Required:",
            "1. Generate a fresh long-lived/never-expiring Page Access Token in Meta Graph API Explorer.",
            "2. Update the `FB_PAGE_ACCESS_TOKEN` secret in GitHub Repo Settings -> Secrets -> Actions.",
            "",
            f"Checked At: {ts}",
        ]
    )
    if run_url:
        lines.append(f"Workflow Run: {run_url}")
    body = "\n".join(lines)

    has_smtp = bool(
        os.getenv("SMTP_USER", "").strip()
        and os.getenv("SMTP_PASS", "").strip()
    )
    has_telegram = bool(
        os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
        and os.getenv("TELEGRAM_CHAT_ID", "").strip()
    )

    if not has_smtp and not has_telegram:
        logger.warning(
            "Token expiry alert required (%s) but neither SMTP nor Telegram secrets are configured; skipping cleanly.",
            headline_tag,
        )
        return {"email": False, "telegram": False, "skipped": True}

    email_ok = _send_smtp_email(subject=subject, body=body) if has_smtp else False
    tg_ok = _send_telegram_message(body) if has_telegram else False
    return {"email": email_ok, "telegram": tg_ok, "skipped": False}


def main(argv: List[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Oz Unpacked optional notification helper.")
    subparsers = parser.add_subparsers(dest="command", required=True)

    p_fail = subparsers.add_parser("failure", help="Send Telegram/Discord failure alert if configured.")
    p_fail.add_argument("--workflow", required=True, help="GitHub Actions workflow name.")
    p_fail.add_argument("--run-url", required=True, help="GitHub Actions run URL.")
    p_fail.add_argument("--metadata", default="", help="Optional metadata JSON path to inspect for code 368 / errors.")
    p_fail.add_argument("--error-text", default="", help="Optional failure summary text.")

    p_ok = subparsers.add_parser("success", help="Send Telegram/SMTP publish summary if configured.")
    p_ok.add_argument(
        "--pipeline",
        required=True,
        choices=["photo_post", "reel_short", "longform"],
        help="Pipeline type.",
    )
    p_ok.add_argument("--metadata", required=True, help="Path to post_metadata.json or metadata.json.")
    p_ok.add_argument("--run-url", required=True, help="GitHub Actions run URL.")

    p_digest = subparsers.add_parser("digest", help="Send a digest via Telegram/SMTP if configured.")
    p_digest.add_argument("--subject", required=True, help="Digest email subject.")
    p_digest.add_argument("--body-file", required=True, help="Path to plain-text digest body file.")

    args = parser.parse_args(argv)
    if args.command == "failure":
        return send_failure_alerts(
            workflow_name=args.workflow,
            run_url=args.run_url,
            metadata_file=args.metadata,
            error_text=args.error_text,
        )
    if args.command == "digest":
        body = Path(args.body_file).read_text(encoding="utf-8")
        send_digest_notification(subject=args.subject, body=body)
        return 0
    return send_publish_notifications(
        pipeline=args.pipeline,
        metadata_file=args.metadata,
        run_url=args.run_url,
    )


if __name__ == "__main__":
    sys.exit(main())
