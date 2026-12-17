"""
uploader_fb.py
Publishes a vertical MP4 video as a Facebook Reel via the Meta Graph API
3-step upload flow: initialize -> upload binary -> finish & publish.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any, Dict, Optional

import requests

logger = logging.getLogger(__name__)

GRAPH_API_VERSION = os.getenv("FB_GRAPH_API_VERSION", "v21.0").strip() or "v21.0"
GRAPH_BASE_URL = f"https://graph.facebook.com/{GRAPH_API_VERSION}"


def _resolve_published(published: Optional[bool]) -> bool:
    """
    Resolve Facebook publish state: explicit `published` parameter takes precedence
    over FB_PUBLISHED env var (defaults to True when unset).
    """
    if published is not None:
        return bool(published)
    raw = os.getenv("FB_PUBLISHED", "true").strip().lower()
    return raw not in {"0", "false", "no", "off", "draft"}


class FacebookPublishingBlockedError(RuntimeError):
    """
    Raised when Meta Graph API blocks Page publishing (e.g. OAuthException code 368,
    subcode 4854002 identity confirmation checkpoint, or sentry_block_data).
    Callers should abort remaining uploads in the batch instead of retrying.
    """

    def __init__(
        self,
        message: str,
        *,
        code: Optional[int] = None,
        error_subcode: Optional[int] = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.error_subcode = error_subcode


def _check_fb_response(
    resp: requests.Response,
    step: str,
    context: str = "Facebook Graph API",
) -> Dict[str, Any]:
    """Parse JSON and raise a descriptive error if Meta Graph API reports failure."""
    try:
        data = resp.json()
    except ValueError:
        resp.raise_for_status()
        raise RuntimeError(f"{context} {step} returned non-JSON response: {resp.text[:300]}")

    if not resp.ok or "error" in data:
        err = data.get("error", data)
        if isinstance(err, dict):
            code = err.get("code")
            subcode = err.get("error_subcode")
            err_data = err.get("error_data") if isinstance(err.get("error_data"), dict) else {}
            if code == 368 or subcode == 4854002 or "sentry_block_data" in err_data:
                raise FacebookPublishingBlockedError(
                    f"{context} {step} blocked by Meta security/identity check "
                    f"(HTTP {resp.status_code}, code={code}, subcode={subcode}): "
                    f"{err.get('message', err)} "
                    "Action required: Open the Facebook app on your phone and complete Page "
                    "identity confirmation before automated publishing can resume.",
                    code=code if isinstance(code, int) else None,
                    error_subcode=subcode if isinstance(subcode, int) else None,
                )
        raise RuntimeError(f"{context} {step} failed (HTTP {resp.status_code}): {err}")
    return data


def upload_facebook_reel(
    video_path: str,
    caption: str,
    published: Optional[bool] = None,
) -> Dict[str, Any]:
    """
    Upload an MP4 video as a Facebook Page Reel (published or DRAFT).
    Requires FB_PAGE_ID and FB_PAGE_ACCESS_TOKEN environment variables.
    """
    page_id = os.getenv("FB_PAGE_ID", "").strip()
    access_token = os.getenv("FB_PAGE_ACCESS_TOKEN", "").strip()

    if not page_id or not access_token:
        raise ValueError(
            "FB_PAGE_ID and FB_PAGE_ACCESS_TOKEN environment variables must be set."
        )

    file_path = Path(video_path)
    if not file_path.exists():
        raise FileNotFoundError(f"Video file not found: {video_path}")

    is_published = _resolve_published(published)
    video_state = "PUBLISHED" if is_published else "DRAFT"

    file_size = file_path.stat().st_size
    reels_endpoint = f"{GRAPH_BASE_URL}/{page_id}/video_reels"

    # Step 1: Initialize upload session
    logger.info("Facebook Reels [1/3]: Initializing upload session for page %s...", page_id)
    init_resp = requests.post(
        reels_endpoint,
        data={
            "upload_phase": "start",
            "access_token": access_token,
        },
        timeout=30,
    )
    init_data = _check_fb_response(init_resp, "initialize", context="Facebook Reels")
    video_id = init_data.get("video_id")
    upload_url = init_data.get("upload_url") or (
        f"https://rupload.facebook.com/video-upload/{GRAPH_API_VERSION}/{video_id}"
    )

    if not video_id:
        raise RuntimeError(f"Facebook Reels initialize did not return a video_id: {init_data}")

    # Step 2: Upload raw binary video file
    logger.info(
        "Facebook Reels [2/3]: Uploading binary (%d bytes) to video_id=%s...",
        file_size,
        video_id,
    )
    with file_path.open("rb") as video_file:
        upload_resp = requests.post(
            upload_url,
            headers={
                "Authorization": f"OAuth {access_token}",
                "offset": "0",
                "file_size": str(file_size),
                "Content-Type": "application/octet-stream",
            },
            data=video_file,
            timeout=180,
        )
    _check_fb_response(upload_resp, "upload", context="Facebook Reels")

    # Step 3: Finish Reel with requested state (PUBLISHED or DRAFT)
    logger.info(
        "Facebook Reels [3/3]: Finishing video_id=%s (video_state=%s)...",
        video_id,
        video_state,
    )
    finish_resp = requests.post(
        reels_endpoint,
        data={
            "upload_phase": "finish",
            "video_id": video_id,
            "video_state": video_state,
            "description": caption,
            "access_token": access_token,
        },
        timeout=60,
    )
    finish_data = _check_fb_response(finish_resp, "finish", context="Facebook Reels")

    logger.info(
        "Facebook Reel %s successfully! video_id=%s",
        "published" if is_published else "saved as DRAFT",
        video_id,
    )
    return {
        "platform": "facebook_reels",
        "video_id": video_id,
        "published": is_published,
        "video_state": video_state,
        "response": finish_data,
    }


def publish_photo_post(
    image_path: str,
    caption: str,
    published: Optional[bool] = None,
) -> Dict[str, Any]:
    """
    Upload a PNG/JPG editorial news graphic to a Facebook Page via Meta Graph API
    `/{FB_PAGE_ID}/photos`. Set `published=False` (or `FB_PUBLISHED=false`) for an
    unpublished/draft test post.
    Requires FB_PAGE_ID and FB_PAGE_ACCESS_TOKEN environment variables.
    """
    page_id = os.getenv("FB_PAGE_ID", "").strip()
    access_token = os.getenv("FB_PAGE_ACCESS_TOKEN", "").strip()

    if not page_id or not access_token:
        raise ValueError(
            "FB_PAGE_ID and FB_PAGE_ACCESS_TOKEN environment variables must be set."
        )

    file_path = Path(image_path)
    if not file_path.exists():
        raise FileNotFoundError(f"Image file not found: {image_path}")

    is_published = _resolve_published(published)
    photos_endpoint = f"{GRAPH_BASE_URL}/{page_id}/photos"
    mime_type = "image/png" if file_path.suffix.lower() == ".png" else "image/jpeg"

    logger.info(
        "Facebook Photo Post: Uploading %s (%d bytes) to page %s (published=%s)...",
        file_path.name,
        file_path.stat().st_size,
        page_id,
        is_published,
    )

    with file_path.open("rb") as image_file:
        resp = requests.post(
            photos_endpoint,
            files={"source": (file_path.name, image_file, mime_type)},
            data={
                "caption": caption,
                "published": "true" if is_published else "false",
                "access_token": access_token,
            },
            timeout=90,
        )

    data = _check_fb_response(resp, "upload", context="Facebook Photo Post")
    photo_id = data.get("id")
    post_id = data.get("post_id") or photo_id

    logger.info(
        "Facebook Photo Post %s successfully! photo_id=%s, post_id=%s",
        "published" if is_published else "created as UNPUBLISHED draft",
        photo_id,
        post_id,
    )
    return {
        "platform": "facebook_photo",
        "photo_id": photo_id,
        "post_id": post_id,
        "published": is_published,
        "response": data,
    }


def upload_facebook_video(
    video_path: str,
    title: str,
    description: str,
    thumbnail_path: Optional[str] = None,
    published: Optional[bool] = None,
) -> Dict[str, Any]:
    """
    Upload a 16:9 widescreen MP4 video to a Facebook Page via Meta Graph Video API
    (`https://graph-video.facebook.com/{version}/{page_id}/videos`) with title,
    description/hashtags, and optional custom thumbnail (`thumb` parameter).
    """
    page_id = os.getenv("FB_PAGE_ID", "").strip()
    access_token = os.getenv("FB_PAGE_ACCESS_TOKEN", "").strip()

    if not page_id or not access_token:
        raise ValueError(
            "FB_PAGE_ID and FB_PAGE_ACCESS_TOKEN environment variables must be set."
        )

    file_path = Path(video_path)
    if not file_path.exists():
        raise FileNotFoundError(f"Video file not found: {video_path}")

    is_published = _resolve_published(published)
    endpoint = f"https://graph-video.facebook.com/{GRAPH_API_VERSION}/{page_id}/videos"
    thumb_file = Path(thumbnail_path) if thumbnail_path else None
    use_thumb = bool(thumb_file and thumb_file.is_file())

    def _send(include_thumb: bool) -> Dict[str, Any]:
        form_data = {
            "title": title[:255],
            "description": description,
            "published": "true" if is_published else "false",
            "access_token": access_token,
        }
        if include_thumb and thumb_file:
            t_mime = "image/png" if thumb_file.suffix.lower() == ".png" else "image/jpeg"
            with file_path.open("rb") as vf, thumb_file.open("rb") as tf:
                resp = requests.post(
                    endpoint,
                    files={
                        "source": (file_path.name, vf, "video/mp4"),
                        "thumb": (thumb_file.name, tf, t_mime),
                    },
                    data=form_data,
                    timeout=300,
                )
        else:
            with file_path.open("rb") as vf:
                resp = requests.post(
                    endpoint,
                    files={"source": (file_path.name, vf, "video/mp4")},
                    data=form_data,
                    timeout=300,
                )
        return _check_fb_response(resp, "video upload", context="Facebook Page Video")

    logger.info(
        "Facebook Page Video: Uploading %s (%.2f MB, published=%s, thumb=%s)...",
        file_path.name,
        file_path.stat().st_size / (1024 * 1024),
        is_published,
        use_thumb,
    )

    thumb_attached = False
    try:
        data = _send(include_thumb=use_thumb)
        thumb_attached = use_thumb
    except FacebookPublishingBlockedError:
        raise
    except RuntimeError as exc:
        if use_thumb and "thumb" in str(exc).lower():
            logger.warning("Facebook rejected custom thumb parameter (%s); retrying without thumb...", exc)
            data = _send(include_thumb=False)
        else:
            raise

    video_id = data.get("id")
    logger.info(
        "Facebook Page Video %s successfully! video_id=%s (thumb_attached=%s)",
        "published" if is_published else "saved as UNPUBLISHED draft",
        video_id,
        thumb_attached,
    )
    return {
        "platform": "facebook_video",
        "video_id": video_id,
        "published": is_published,
        "thumbnail_attached": thumb_attached,
        "response": data,
    }
