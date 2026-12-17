"""
uploader_yt.py
Publishes a vertical MP4 video as a YouTube Short using YouTube Data API v3
and OAuth2 refresh token credentials (headless / CI-friendly).
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any, Dict

from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

logger = logging.getLogger(__name__)

YOUTUBE_UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload"
GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token"
NEWS_AND_POLITICS_CATEGORY_ID = "25"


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
    creds.refresh(Request())
    return build("youtube", "v3", credentials=creds, cache_discovery=False)


def upload_youtube_short(
    video_path: str,
    title: str,
    description: str,
    privacy_status: str = "public",
) -> Dict[str, Any]:
    """
    Upload an MP4 video as a YouTube Short (categoryId='25' News & Politics).
    """
    file_path = Path(video_path)
    if not file_path.exists():
        raise FileNotFoundError(f"Video file not found: {video_path}")

    privacy = os.getenv("YT_PRIVACY_STATUS", privacy_status).strip() or "public"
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
