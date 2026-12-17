"""
weekly_report.py
Zero-dependency (Python stdlib only) weekly performance digest for "Oz Unpacked".
Summarizes the past 7 days of published entries from `posted_news.txt` /
`posted_longform.txt`, git commit history, and optional GitHub Actions run stats,
then sends a clean digest via `notifier.py` (Telegram and/or SMTP email).
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import notifier

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("oz_unpacked_weekly")

BASE_DIR = Path(__file__).resolve().parent
URL_DATE_RE = re.compile(r"/(20\d{2}-\d{2}-\d{2})/")
TOKEN_EXPIRY_WARNING_DAYS = 7.0
DEFAULT_GRAPH_API_VERSION = "v21.0"


def _clean_item_label(raw_line: str) -> str:
    """Convert a posted_news.txt or posted_longform.txt line into a clean readable title."""
    line = raw_line.strip()
    if not line or line.startswith("#"):
        return ""
    if line.startswith("partial:") and "|" in line:
        _, line = line.split("|", 1)
        line = line.strip()

    parts = [p.strip() for p in line.split(" | ")]
    first = parts[0]

    # Longform format: topic_id | Category | Topic Title
    if len(parts) >= 3 and not first.startswith(("http://", "https://")):
        return f"[{parts[1]}] {parts[2]}"

    # News URL format: extract readable headline from URL slug (cleaner than stemmed keywords)
    if first.startswith(("http://", "https://")):
        try:
            segs = [
                s
                for s in urlparse(first).path.split("/")
                if s and not s.isdigit() and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s)
            ]
            if segs:
                slug = max(segs, key=len)
                if "-" in slug or "_" in slug:
                    return slug.replace("-", " ").replace("_", " ").strip().capitalize()
        except Exception:
            pass
    if len(parts) >= 2 and parts[1]:
        return parts[1].capitalize()
    return first[:80]


def _extract_date_from_line(raw_line: str) -> Optional[datetime]:
    m = URL_DATE_RE.search(raw_line)
    if not m:
        return None
    try:
        return datetime.strptime(m.group(1), "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _run_git(args: List[str], repo_dir: Path) -> Optional[str]:
    try:
        proc = subprocess.run(
            ["git", "-C", str(repo_dir), *args],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if proc.returncode == 0:
            return proc.stdout
    except Exception:
        pass
    return None


def _collect_git_week_stats(repo_dir: Path, days: int) -> Dict[str, Any]:
    """Inspect git history over the last `days` days for published commits & added items."""
    since_arg = f"{days} days ago"
    log_out = _run_git(
        ["log", f"--since={since_arg}", "--pretty=format:%s"],
        repo_dir=repo_dir,
    )
    commits = [l.strip() for l in (log_out or "").splitlines() if l.strip()]

    photo_commits = sum(1 for c in commits if "photo post" in c.lower())
    reel_commits = sum(1 for c in commits if "news article" in c.lower())
    longform_commits = sum(1 for c in commits if "long-form" in c.lower() or "longform" in c.lower())

    def _added_lines_for(filename: str) -> List[str]:
        diff_out = _run_git(
            ["log", f"--since={since_arg}", "-p", "--unified=0", "--", filename],
            repo_dir=repo_dir,
        )
        added: List[str] = []
        seen = set()
        for ln in (diff_out or "").splitlines():
            if ln.startswith("+") and not ln.startswith("+++"):
                val = ln[1:].strip()
                if val and not val.startswith("#") and val not in seen:
                    seen.add(val)
                    added.append(val)
        return added

    added_news = _added_lines_for("posted_news.txt")
    added_longform = _added_lines_for("posted_longform.txt")

    return {
        "git_available": log_out is not None,
        "photo_commits": photo_commits,
        "reel_commits": reel_commits,
        "longform_commits": longform_commits,
        "added_news_lines": added_news,
        "added_longform_lines": added_longform,
    }


def _fetch_github_actions_stats(days: int, now_utc: datetime) -> Optional[Dict[str, Dict[str, int]]]:
    """
    Optionally query GitHub Actions API (when GITHUB_TOKEN & GITHUB_REPOSITORY exist)
    to summarize workflow run health over the past `days` days.
    """
    token = os.getenv("GITHUB_TOKEN", "").strip()
    repo = os.getenv("GITHUB_REPOSITORY", "").strip()
    if not token or not repo:
        return None

    cutoff = now_utc - timedelta(days=days)
    url = f"https://api.github.com/repos/{repo}/actions/runs?per_page=100"
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "OzUnpackedWeeklyReport/1.0",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        logger.info("GitHub Actions API stats skipped (%s).", type(exc).__name__)
        return None

    stats: Dict[str, Dict[str, int]] = {}
    for run in payload.get("workflow_runs") or []:
        created_raw = str(run.get("created_at") or "")
        try:
            created_dt = datetime.fromisoformat(created_raw.replace("Z", "+00:00"))
        except ValueError:
            continue
        if created_dt < cutoff:
            continue
        name = str(run.get("name") or "Workflow")
        if "weekly" in name.lower():
            continue
        bucket = stats.setdefault(name, {"success": 0, "failure": 0, "other": 0})
        conclusion = str(run.get("conclusion") or "").lower()
        if conclusion == "success":
            bucket["success"] += 1
        elif conclusion in {"failure", "timed_out"}:
            bucket["failure"] += 1
        elif conclusion:
            bucket["other"] += 1

    return stats or None


def _graph_api_get(url: str, timeout: int = 12) -> Tuple[int, Dict[str, Any]]:
    """
    Execute a GET request to Meta Graph API without EVER logging the URL, query string,
    or token values. Returns `(http_status, parsed_json_dict)`.
    """
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "OzUnpackedTokenMonitor/1.0"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = int(getattr(resp, "status", resp.getcode()))
            raw = resp.read().decode("utf-8", errors="replace")
            return status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        raw = ""
        try:
            raw = exc.read().decode("utf-8", errors="replace")
        except Exception:
            pass
        try:
            parsed = json.loads(raw) if raw else {}
        except ValueError:
            parsed = {"error": {"message": f"HTTP {exc.code}"}}
        return int(exc.code), parsed


def _evaluate_debug_token_data(data: Dict[str, Any], now_utc: datetime) -> Dict[str, Any]:
    """Interpret Meta Graph API `/debug_token` `data` object cleanly."""
    is_valid = bool(data.get("is_valid", False))
    if not is_valid:
        err_obj = data.get("error") if isinstance(data.get("error"), dict) else {}
        reason = notifier._scrub_error_snippet(str(err_obj.get("message") or "Token is no longer valid."))
        return {
            "status": "invalid",
            "healthy": False,
            "needs_alert": True,
            "days_remaining": 0.0,
            "expires_at_utc": "",
            "summary": f"INVALID / REVOKED — {reason}",
        }

    # Check both `expires_at` and `data_access_expires_at` (0 means never expires)
    exp_ts = int(data.get("expires_at") or 0)
    data_exp_ts = int(data.get("data_access_expires_at") or 0)
    effective_ts = 0
    if exp_ts > 0 and data_exp_ts > 0:
        effective_ts = min(exp_ts, data_exp_ts)
    elif exp_ts > 0:
        effective_ts = exp_ts
    elif data_exp_ts > 0:
        effective_ts = data_exp_ts

    if effective_ts == 0:
        return {
            "status": "valid",
            "healthy": True,
            "needs_alert": False,
            "days_remaining": None,
            "expires_at_utc": "Never",
            "summary": "Valid (Never expires)",
        }

    exp_dt = datetime.fromtimestamp(effective_ts, tz=timezone.utc)
    days_left = (exp_dt - now_utc).total_seconds() / 86400.0
    exp_str = exp_dt.strftime("%Y-%m-%d %H:%M UTC")

    if days_left <= 0:
        return {
            "status": "expired",
            "healthy": False,
            "needs_alert": True,
            "days_remaining": 0.0,
            "expires_at_utc": exp_str,
            "summary": f"EXPIRED on {exp_str}",
        }

    if days_left <= TOKEN_EXPIRY_WARNING_DAYS:
        return {
            "status": "expiring_soon",
            "healthy": False,
            "needs_alert": True,
            "days_remaining": round(days_left, 1),
            "expires_at_utc": exp_str,
            "summary": f"EXPIRING SOON ({days_left:.1f} days remaining; expires {exp_str})",
        }

    return {
        "status": "valid",
        "healthy": True,
        "needs_alert": False,
        "days_remaining": round(days_left, 1),
        "expires_at_utc": exp_str,
        "summary": f"Valid ({days_left:.1f} days remaining; expires {exp_str})",
    }


def check_facebook_token_health(now_utc: Optional[datetime] = None) -> Dict[str, Any]:
    """
    Check Facebook Page Access Token health via Meta Graph API:
      - Uses `/debug_token` with `FB_APP_ID|FB_APP_SECRET` when configured (or self-debug
        fallback when only `FB_PAGE_ACCESS_TOKEN` is present).
      - Falls back gracefully to `/me?fields=id,name` if `/debug_token` requires an app token.
      - Flags `needs_alert=True` if invalid, revoked, expired, or expiring within 7 days.
      - Security: NEVER logs or returns token values.
    """
    now = now_utc or datetime.now(timezone.utc)
    page_token = os.getenv("FB_PAGE_ACCESS_TOKEN", "").strip()
    if not page_token:
        return {
            "status": "not_configured",
            "healthy": True,
            "needs_alert": False,
            "days_remaining": None,
            "expires_at_utc": "",
            "summary": "Not configured (skipped)",
        }

    app_id = os.getenv("FB_APP_ID", "").strip()
    app_secret = os.getenv("FB_APP_SECRET", "").strip()
    graph_ver = os.getenv("FB_GRAPH_API_VERSION", DEFAULT_GRAPH_API_VERSION).strip() or DEFAULT_GRAPH_API_VERSION
    base = f"https://graph.facebook.com/{graph_ver}"

    # 1. Try /debug_token (preferred: returns exact expires_at + is_valid)
    debug_access = f"{app_id}|{app_secret}" if (app_id and app_secret) else page_token
    debug_qs = urllib.parse.urlencode({"input_token": page_token, "access_token": debug_access})
    try:
        status_code, payload = _graph_api_get(f"{base}/debug_token?{debug_qs}")
        if status_code == 200 and isinstance(payload.get("data"), dict):
            result = _evaluate_debug_token_data(payload["data"], now_utc=now)
            logger.info("Meta token check (/debug_token): status=%s", result["status"])
            return result
        # If app credentials WERE supplied and Meta explicitly rejected the token with 190/invalid
        if app_id and app_secret and isinstance(payload.get("error"), dict):
            err = payload["error"]
            msg = notifier._scrub_error_snippet(str(err.get("message") or f"HTTP {status_code}"))
            return {
                "status": "invalid",
                "healthy": False,
                "needs_alert": True,
                "days_remaining": 0.0,
                "expires_at_utc": "",
                "summary": f"INVALID / ERROR (HTTP {status_code}, code={err.get('code')}): {msg}",
            }
    except Exception as exc:
        logger.warning("Meta /debug_token check failed (%s); falling back to /me check.", type(exc).__name__)

    # 2. Graceful fallback when only FB_PAGE_ACCESS_TOKEN is set: GET /me?fields=id,name
    me_qs = urllib.parse.urlencode({"fields": "id,name", "access_token": page_token})
    try:
        status_code, payload = _graph_api_get(f"{base}/me?{me_qs}")
        if status_code == 200 and payload.get("id"):
            page_name = str(payload.get("name") or "Page")
            page_id = str(payload.get("id"))
            logger.info("Meta token check (/me fallback): status=valid (page_id=%s)", page_id)
            return {
                "status": "valid",
                "healthy": True,
                "needs_alert": False,
                "days_remaining": None,
                "expires_at_utc": "",
                "summary": f"Valid (Page: {page_name}; add FB_APP_ID/FB_APP_SECRET to inspect exact expiry)",
            }
        err = payload.get("error") if isinstance(payload.get("error"), dict) else {}
        msg = notifier._scrub_error_snippet(str(err.get("message") or f"HTTP {status_code}"))
        logger.warning("Meta token check (/me fallback): INVALID (HTTP %d, code=%s)", status_code, err.get("code"))
        return {
            "status": "invalid",
            "healthy": False,
            "needs_alert": True,
            "days_remaining": 0.0,
            "expires_at_utc": "",
            "summary": f"INVALID / REVOKED (HTTP {status_code}, code={err.get('code')}): {msg}",
        }
    except Exception as exc:
        # Network blip — log safely without claiming the token itself is revoked
        logger.warning("Meta /me token health check encountered network error (%s).", type(exc).__name__)
        return {
            "status": "check_error",
            "healthy": True,
            "needs_alert": False,
            "days_remaining": None,
            "expires_at_utc": "",
            "summary": f"Check unavailable ({type(exc).__name__})",
        }


def collect_weekly_summary(
    repo_dir: Path = BASE_DIR,
    days: int = 7,
    now_utc: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Aggregate 7-day publishing stats from posted files, git log, and optional Actions API."""
    now = now_utc or datetime.now(timezone.utc)
    start_dt = now - timedelta(days=days)

    news_file = repo_dir / "posted_news.txt"
    longform_file = repo_dir / "posted_longform.txt"

    all_news = (
        [l.strip() for l in news_file.read_text(encoding="utf-8").splitlines() if l.strip() and not l.strip().startswith("#")]
        if news_file.is_file()
        else []
    )
    all_longform = (
        [l.strip() for l in longform_file.read_text(encoding="utf-8").splitlines() if l.strip() and not l.strip().startswith("#")]
        if longform_file.is_file()
        else []
    )

    git_stats = _collect_git_week_stats(repo_dir=repo_dir, days=days)

    # Determine items published in the past `days` days (prefer git diff; fallback to URL dates)
    # Note: `git log -p` returns newest commits first, whereas `all_news` is oldest-to-newest.
    recent_news_lines = git_stats["added_news_lines"]
    if recent_news_lines:
        newest_first_pool = list(recent_news_lines)
    else:
        recent_news_lines = [
            ln
            for ln in all_news
            if (dt := _extract_date_from_line(ln)) is not None and dt >= start_dt
        ]
        newest_first_pool = list(reversed(recent_news_lines if recent_news_lines else all_news[-5:]))

    recent_longform_lines = git_stats["added_longform_lines"]
    if not recent_longform_lines and not git_stats["git_available"]:
        recent_longform_lines = list(all_longform)

    # Build clean human-readable highlights (newest first, up to 5)
    highlights: List[str] = []
    for ln in newest_first_pool:
        label = _clean_item_label(ln)
        if label and label not in highlights:
            highlights.append(label)
        if len(highlights) >= 5:
            break

    actions_stats = _fetch_github_actions_stats(days=days, now_utc=now)
    token_health = check_facebook_token_health(now_utc=now)

    return {
        "period_start": start_dt.strftime("%Y-%m-%d"),
        "period_end": now.strftime("%Y-%m-%d"),
        "days": days,
        "news_week_count": len(recent_news_lines),
        "news_total_count": len(all_news),
        "longform_week_count": len(recent_longform_lines),
        "longform_total_count": len(all_longform),
        "photo_commits": git_stats["photo_commits"],
        "reel_commits": git_stats["reel_commits"],
        "longform_commits": git_stats["longform_commits"],
        "actions_stats": actions_stats,
        "token_health": token_health,
        "highlights": highlights,
    }


def format_weekly_digest(summary: Dict[str, Any]) -> Tuple[str, str]:
    """Return `(subject, body)` for Telegram and email delivery."""
    subject = (
        f"[Oz Unpacked] Weekly Report ({summary['period_start']} to {summary['period_end']})"
    )

    lines = [
        f"📊 Oz Unpacked — Weekly Report ({summary['period_start']} → {summary['period_end']})",
        "",
        "📰 Publishing Summary (Last 7 Days):",
        f"• News Stories Published: {summary['news_week_count']} (Archive total: {summary['news_total_count']})",
        f"  - Photo Post commits: {summary['photo_commits']}",
        f"  - Reels / Shorts commits: {summary['reel_commits']}",
        f"• 3-Min Long-Form Videos: {summary['longform_week_count']} (Archive total: {summary['longform_total_count']})",
    ]

    token_health = summary.get("token_health") or {}
    if token_health:
        st = str(token_health.get("status") or "unknown").lower()
        icon = "✅" if st == "valid" else ("🚨" if token_health.get("needs_alert") else "ℹ️")
        lines.append("")
        lines.append("🔐 Facebook Token Health:")
        lines.append(f"• {icon} {token_health.get('summary', st)}")

    actions_stats = summary.get("actions_stats")
    if actions_stats:
        lines.append("")
        lines.append("⚙️ GitHub Actions Health (Last 7 Days):")
        for wf_name, counts in sorted(actions_stats.items()):
            lines.append(
                f"• {wf_name}: ✅ {counts['success']} ok | ❌ {counts['failure']} failed"
            )

    highlights = summary.get("highlights") or []
    if highlights:
        lines.append("")
        lines.append("🔥 Recent Highlights:")
        for item in highlights:
            lines.append(f"• {item}")
    else:
        lines.append("")
        lines.append("No new stories recorded in the past 7 days.")

    return subject, "\n".join(lines)


def run_weekly_report(
    repo_dir: Path = BASE_DIR,
    days: int = 7,
    dry_run: bool = False,
) -> Dict[str, Any]:
    summary = collect_weekly_summary(repo_dir=repo_dir, days=days)
    subject, body = format_weekly_digest(summary)
    print(body)

    token_health = summary.get("token_health") or {}
    token_alert_delivery: Optional[Dict[str, Any]] = None

    if dry_run:
        logger.info("DRY_RUN=true: Printed weekly digest without sending notifications.")
        return {
            "summary": summary,
            "subject": subject,
            "body": body,
            "token_alert": {"skipped": True, "dry_run": True},
            "delivery": {"skipped": True, "dry_run": True},
        }

    # Immediately trigger an urgent SMTP email (and Telegram mirror) if FB token is invalid/expiring <= 7 days
    if token_health.get("needs_alert"):
        run_url = os.getenv("RUN_URL", "").strip()
        token_alert_delivery = notifier.send_token_expiry_alert(token_health, run_url=run_url)

    delivery = notifier.send_digest_notification(subject=subject, body=body)
    return {
        "summary": summary,
        "subject": subject,
        "body": body,
        "token_alert": token_alert_delivery,
        "delivery": delivery,
    }


def main(argv: List[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Oz Unpacked Weekly Performance Report")
    parser.add_argument("--days", type=int, default=7, help="Lookback window in days (default: 7).")
    parser.add_argument("--repo-dir", default=str(BASE_DIR), help="Repository directory path.")
    parser.add_argument("--dry-run", action="store_true", help="Print digest without sending Telegram/email.")
    args = parser.parse_args(argv)

    run_weekly_report(
        repo_dir=Path(args.repo_dir),
        days=max(1, args.days),
        dry_run=args.dry_run,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
