"""
uploader_yt.py
Publishes a vertical MP4 video as a YouTube Short using YouTube Data API v3
and OAuth2 refresh token credentials (headless / CI-friendly).
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any, Dict, Optional

from google.auth.exceptions import RefreshError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

logger = logging.getLogger(__name__)

YOUTUBE_UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload"
GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token"
NEWS_AND_POLITICS_CATEGORY_ID = "25"
VALID_PRIVACY_STATUSES = {"public", "private", "unlisted"}


def _build_youtube_client():
    """Authenticate headlessly using OAuth2 refresh token from environment variables."""
    client_id = os.getenv("YT_CLIENT_ID", "").strip()
    client_secret = os.getenv("YT_CLIENT_SECRET", "").strip()
    refresh_token = os.getenv("YT_REFRESH_TOKEN", "").strip()

    if not client_id or not client_secret or not refresh_token:
        raise ValueError(
            "YT_CLIENT_ID, YT_CLIENT_SECRET, and YT_REFRESH_TOKEN environment "
            "variables must all be set."
        )

    creds = Credentials(
        token=None,
        refresh_token=refresh_token,
        token_uri=GOOGLE_TOKEN_URI,
        client_id=client_id,
        client_secret=client_secret,
        scopes=[YOUTUBE_UPLOAD_SCOPE],
    )
    try:
        creds.refresh(Request())
    except RefreshError as exc:
        raise RuntimeError(
            "YouTube OAuth2 refresh failed (token expired or revoked). "
            "If your Google Auth app is still in Testing mode, refresh tokens expire "
            "after ~7 days—re-authorize YT_REFRESH_TOKEN or publish the OAuth consent "
            f"screen to Production. Original error: {exc}"
        ) from exc
    return build("youtube", "v3", credentials=creds, cache_discovery=False)


def build_youtube_client():
    """Public helper returning an authenticated headless YouTube Data API v3 service."""
    return _build_youtube_client()


MAX_YOUTUBE_THUMB_BYTES = 2 * 1024 * 1024


def set_youtube_thumbnail(
    youtube_service: Any,
    video_id: str,
    image_path: str,
) -> Dict[str, Any]:
    """
    Attach a custom 1280x720 (<2MB) JPEG/PNG thumbnail to an uploaded YouTube video
    using `youtube_service.thumbnails().set(...)`.
    Catches and logs errors gracefully so a thumbnail issue never fails the video upload.
    """
    if not video_id:
        return {"attached": False, "warning": "Missing video_id for thumbnail upload.", "response": None}

    thumb_file = Path(image_path)
    if not thumb_file.is_file():
        warning = f"Thumbnail file not found at {image_path}; skipping thumbnails.set."
        logger.warning("%s", warning)
        return {"attached": False, "warning": warning, "response": None}

    file_size = thumb_file.stat().st_size
    if file_size == 0 or file_size >= MAX_YOUTUBE_THUMB_BYTES:
        warning = (
            f"Thumbnail size invalid ({file_size} bytes; YouTube requires 1 byte .. <2MB); "
            "skipping thumbnails.set."
        )
        logger.warning("%s", warning)
        return {"attached": False, "warning": warning, "response": None}

    mime = "image/png" if thumb_file.suffix.lower() == ".png" else "image/jpeg"
    try:
        response = (
            youtube_service.thumbnails()
            .set(
                videoId=video_id,
                media_body=MediaFileUpload(str(thumb_file), mimetype=mime),
            )
            .execute()
        )
        logger.info("Custom YouTube thumbnail attached cleanly to video_id=%s (%s).", video_id, thumb_file.name)
        return {"attached": True, "warning": None, "response": response}
    except Exception as exc:
        warning = (
            f"Custom thumbnail upload failed gracefully (ensure phone-verified channel "
            f"and youtube scope are enabled): {type(exc).__name__}"
        )
        logger.warning("%s — %s", warning, exc)
        return {"attached": False, "warning": warning, "response": None}


def _resolve_privacy_status(privacy_status: Optional[str]) -> str:
    """
    Resolve YouTube visibility: an explicit `privacy_status` argument always overrides
    YT_PRIVACY_STATUS; fall back to YT_PRIVACY_STATUS only when the argument is None.
    Note: Google's current videos.insert docs no longer lock unverified projects to
    private (up to default quota), while keeping 'private' safest for automated tests.
    """
    if privacy_status is not None and privacy_status.strip():
        privacy = privacy_status.strip().lower()
    else:
        privacy = os.getenv("YT_PRIVACY_STATUS", "").strip().lower() or "public"

    if privacy not in VALID_PRIVACY_STATUSES:
        raise ValueError(
            f"Invalid YouTube privacy status '{privacy}'. "
            f"Expected one of: {sorted(VALID_PRIVACY_STATUSES)}."
        )
    return privacy


def upload_youtube_short(
    video_path: str,
    title: str,
    description: str,
    privacy_status: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Upload an MP4 video as a YouTube Short (categoryId='25' News & Politics).
    Pass `privacy_status='private'` explicitly to override any YT_PRIVACY_STATUS env var.
    """
    file_path = Path(video_path)
    if not file_path.exists():
        raise FileNotFoundError(f"Video file not found: {video_path}")

    privacy = _resolve_privacy_status(privacy_status)
    youtube = _build_youtube_client()

    body = {
        "snippet": {
            "title": title[:100],
            "description": description[:5000],
            "categoryId": NEWS_AND_POLITICS_CATEGORY_ID,
            "defaultLanguage": "en-AU",
            "defaultAudioLanguage": "en-AU",
        },
        "status": {
            "privacyStatus": privacy,
            "selfDeclaredMadeForKids": False,
        },
    }

    media = MediaFileUpload(
        str(file_path),
        mimetype="video/mp4",
        chunksize=-1,
        resumable=True,
    )

    logger.info("Uploading YouTube Short: '%s' (privacy=%s)...", title, privacy)
    request = youtube.videos().insert(
        part="snippet,status",
        body=body,
        media_body=media,
    )

    response = None
    while response is None:
        _, response = request.next_chunk()

    video_id = response.get("id")
    logger.info("YouTube Short uploaded successfully! https://youtube.com/shorts/%s", video_id)
    return {
        "platform": "youtube_shorts",
        "video_id": video_id,
        "url": f"https://youtube.com/shorts/{video_id}" if video_id else None,
        "response": response,
    }


def upload_youtube_longform(
    video_path: str,
    title: str,
    description: str,
    thumbnail_path: Optional[str] = None,
    privacy_status: Optional[str] = None,
    category_id: str = NEWS_AND_POLITICS_CATEGORY_ID,
    youtube_service: Any = None,
    attach_thumbnail: bool = True,
) -> Dict[str, Any]:
    """
    Upload a 16:9 widescreen MP4 video to YouTube and optionally attach a custom
    1280x720 thumbnail via `set_youtube_thumbnail(...)`. If custom thumbnails fail or
    are not enabled on the channel, logs a warning without failing the video upload.
    """
    file_path = Path(video_path)
    if not file_path.exists():
        raise FileNotFoundError(f"Long-form video file not found: {video_path}")

    privacy = _resolve_privacy_status(privacy_status)
    youtube = youtube_service if youtube_service is not None else _build_youtube_client()

    body = {
        "snippet": {
            "title": title[:100],
            "description": description[:5000],
            "categoryId": category_id,
            "defaultLanguage": "en-AU",
            "defaultAudioLanguage": "en-AU",
        },
        "status": {
            "privacyStatus": privacy,
            "selfDeclaredMadeForKids": False,
        },
    }

    media = MediaFileUpload(
        str(file_path),
        mimetype="video/mp4",
        chunksize=8 * 1024 * 1024,
        resumable=True,
    )

    logger.info("Uploading YouTube 16:9 video: '%s' (privacy=%s)...", title[:100], privacy)
    request = youtube.videos().insert(
        part="snippet,status",
        body=body,
        media_body=media,
    )

    response = None
    while response is None:
        _, response = request.next_chunk()

    video_id = response.get("id")
    video_url = f"https://www.youtube.com/watch?v={video_id}" if video_id else None
    logger.info("YouTube 16:9 video uploaded successfully! %s", video_url)

    thumbnail_attached = False
    thumbnail_warning: Optional[str] = None
    if video_id and thumbnail_path and attach_thumbnail:
        thumb_res = set_youtube_thumbnail(youtube, video_id, thumbnail_path)
        thumbnail_attached = bool(thumb_res.get("attached"))
        thumbnail_warning = thumb_res.get("warning")

    return {
        "platform": "youtube_longform",
        "video_id": video_id,
        "url": video_url,
        "thumbnail_attached": thumbnail_attached,
        "thumbnail_warning": thumbnail_warning,
        "response": response,
    }
