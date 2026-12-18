"""
longform_maker.py
Orchestrator for the separate 3-minute (160-190s) 16:9 widescreen "Oz Unpacked"
Evergreen Australian Infographic Video pipeline.

Steps:
1. Pick a fresh evergreen Australian topic not in `posted_longform.txt` and generate
   a 6-scene structured JSON script via `longform_generator.py`.
2. Synthesize per-scene Australian English voiceovers + word timings via `edge-tts`,
   computing exact scene durations and YouTube/Facebook chapter timestamps.
3. Generate a high-contrast 1280x720 custom thumbnail (`longform_thumb.png`).
4. Render the 1920x1080 30fps MP4 (`longform_output.mp4`) via Remotion `OzLongformVideo`
   (or representative preview still frames when `--stills-only` is passed).
5. Publish to Facebook Page Video + YouTube 16:9 (with custom thumbnail) unless DRY_RUN=true.
"""

from __future__ import annotations

import argparse
import json
import logging
import math
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from longform_generator import (
    generate_longform_script,
    load_partial_longform,
    mark_longform_platform_posted,
    mark_longform_posted,
)
from main import _has_fb_credentials, _has_yt_credentials, _is_dry_run, _load_local_env
from media_fallback import VISUAL_MODE_EDITORIAL, resolve_post_visual
from news_fetcher import strip_source_and_credit_links
from thumbnail_maker import generate_youtube_thumbnail
from uploader_fb import upload_facebook_video
from uploader_yt import build_youtube_client, set_youtube_thumbnail, upload_youtube_longform
from video_maker import (
    REMOTION_DIR,
    _build_subprocess_env,
    _find_binary,
    _resolve_remotion_cmd,
    build_sfx_file_map,
    duck_bgm_against_voiceover,
    ensure_sfx_files,
    generate_voiceover,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("oz_unpacked_longform")

BASE_DIR = Path(__file__).resolve().parent
ENV_FILE = BASE_DIR / ".env"
HISTORY_FILE = str(BASE_DIR / "posted_longform.txt")
OUTPUT_VIDEO_FILE = BASE_DIR / "longform_output.mp4"
THUMBNAIL_FILE = BASE_DIR / "longform_thumb.png"
METADATA_FILE = BASE_DIR / "longform_metadata.json"

LONGFORM_FPS = 30
LONGFORM_TRANSITION_FRAMES = 12
SCENE_TAIL_PAUSE_SEC = 0.55


def _format_timestamp(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    mins, secs = divmod(total, 60)
    return f"{mins}:{secs:02d}"


def _synthesize_longform_bgm(bgm_path: Path, duration_sec: float) -> Path:
    """Synthesize a clean, subtle ambient news/explainer BGM bed for up to ~240s."""
    bgm_path.parent.mkdir(parents=True, exist_ok=True)
    dur = max(20.0, min(duration_sec + 3.0, 240.0))
    fade_out_start = max(1.0, dur - 1.2)

    expr = (
        "0.26*sin(2*PI*if(lt(mod(t,8),4),73.42,65.41)*t)*(0.58+0.42*pow(abs(sin(PI*1.80*t)),3))"
        "+0.15*sin(2*PI*if(lt(mod(t,8),4),146.83,130.81)*t)*(0.6+0.4*sin(2*PI*0.25*t))"
        "+0.10*sin(2*PI*if(lt(mod(t,8),4),220.00,196.00)*t)*(0.5+0.5*pow(abs(sin(PI*3.60*t)),6))"
    )
    af_chain = (
        f"lowpass=f=900,highpass=f=45,"
        f"aecho=0.8:0.7:210:0.22,"
        f"afade=t=in:st=0:d=0.8,"
        f"afade=t=out:st={fade_out_start:.2f}:d=1.2,"
        f"volume=0.82"
    )
    cmd = [
        _find_binary("ffmpeg"),
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"aevalsrc='{expr}':s=44100:d={dur:.2f}",
        "-af",
        af_chain,
        "-ac",
        "2",
        str(bgm_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        logger.warning("FFmpeg long-form BGM failed (%s); continuing without BGM.", proc.stderr[-250:])
        return bgm_path
    logger.info("Synthesized long-form ambient BGM bed at %s (%.1fs).", bgm_path, dur)
    return bgm_path


def generate_longform_thumbnail(
    payload: Dict[str, Any],
    output_path: Path = THUMBNAIL_FILE,
    background_image_url: Optional[str] = None,
    background_image_path: Optional[str | Path] = None,
) -> Path:
    """
    Generate a high-contrast 1280x720 (<2MB) Oz Unpacked YouTube/Facebook thumbnail
    via `thumbnail_maker.generate_youtube_thumbnail` with dark obsidian overlay (#070709),
    category-colored badge, and bold 3-5 word scroll-stopping hook text.
    """
    hook_text = str(payload.get("thumbnail_text") or payload.get("topic_title") or "AUS EXPLAINED").strip()
    bg_url = background_image_url or str(payload.get("background_image_url") or "").strip() or None
    return generate_youtube_thumbnail(
        hook_text=hook_text,
        category=str(payload.get("category") or "AUSTRALIA"),
        output_path=output_path,
        background_image_url=bg_url,
        background_image_path=background_image_path,
        stat_callout=str(payload.get("thumbnail_stat") or ""),
        subtitle_label=str(payload.get("thumbnail_subtext") or "3-MIN DEEP DIVE"),
    )


def synthesize_scenes_audio(
    scenes: List[Dict[str, Any]],
    stage_dir: Path,
) -> Tuple[List[Dict[str, Any]], float, str]:
    """
    Synthesize Australian English voiceover + word timings per scene using edge-tts,
    calculating exact frame durations and YouTube/Facebook chapter timestamps.
    """
    stage_dir.mkdir(parents=True, exist_ok=True)
    rendered_scenes: List[Dict[str, Any]] = []
    chapter_lines: List[str] = []
    running_sec = 0.0

    for idx, scene in enumerate(scenes):
        mp3_name = f"scene_{idx}.mp3"
        mp3_path = stage_dir / mp3_name
        wt_path = stage_dir / f"scene_{idx}_timings.json"

        spoken_text = str(scene.get("voiceover_text") or scene.get("narration") or "").strip()
        _, dur_sec, word_timings = generate_voiceover(
            script_text=spoken_text,
            output_mp3=str(mp3_path),
            word_timings_path=str(wt_path),
        )
        scene_dur_sec = round(dur_sec + SCENE_TAIL_PAUSE_SEC, 3)
        dur_frames = max(90, math.ceil(scene_dur_sec * LONGFORM_FPS))

        chapter_lbl = str(
            scene.get("chapter_label")
            or (scene.get("on_screen_data") or {}).get("headline")
            or f"Part {idx + 1}"
        ).strip()
        chapter_lines.append(f"{_format_timestamp(running_sec)} {chapter_lbl}")
        overlap_sec = LONGFORM_TRANSITION_FRAMES / LONGFORM_FPS if idx < len(scenes) - 1 else 0.0
        running_sec += max(0.0, (dur_frames / LONGFORM_FPS) - overlap_sec)

        rendered_scenes.append(
            {
                **scene,
                "chapter_label": chapter_lbl,
                "voiceover_text": spoken_text,
                "narration": spoken_text,
                "audioFile": f"longform/{mp3_name}",
                "durationSec": round(dur_sec, 3),
                "duration_sec": round(scene_dur_sec, 2),
                "durationInFrames": dur_frames,
                "word_timings": [
                    {
                        "word": str(w.get("word") or w.get("text") or ""),
                        "start_ms": int(w.get("start_ms", round(float(w.get("start", 0.0)) * 1000))),
                        "end_ms": int(w.get("end_ms", round(float(w.get("end", 0.08)) * 1000))),
                    }
                    for w in word_timings
                ],
                "wordTimings": word_timings,
            }
        )

    chapters_block = "Chapters:\n" + "\n".join(chapter_lines)
    logger.info(
        "Synthesized %d scenes totaling %.1fs (%.2f min).",
        len(rendered_scenes),
        running_sec,
        running_sec / 60.0,
    )
    return rendered_scenes, round(running_sec, 2), chapters_block


def stage_and_render_longform(
    payload: Dict[str, Any],
    rendered_scenes: List[Dict[str, Any]],
    total_duration_sec: float,
    output_mp4: Path = OUTPUT_VIDEO_FILE,
    stills_only: bool = False,
    stills_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    """
    Stage Remotion longform props + SFX + ambient BGM into `remotion_studio/public/longform/`
    and render either the full 1920x1080 MP4 or 3 representative preview still frames.
    """
    public_dir = REMOTION_DIR / "public"
    lf_dir = public_dir / "longform"
    sfx_dir = public_dir / "sfx"
    lf_dir.mkdir(parents=True, exist_ok=True)
    sfx_dir.mkdir(parents=True, exist_ok=True)

    ensure_sfx_files(sfx_dir)
    sfx_files = build_sfx_file_map(sfx_dir)

    bgm_file = lf_dir / "bgm_longform.wav"
    _synthesize_longform_bgm(bgm_file, duration_sec=total_duration_sec)

    # Align per-scene voiceover tracks to TransitionSeries start offsets and auto-duck BGM
    lf_audio_tracks: List[Tuple[Path, float]] = []
    cursor_frames = 0
    for idx, sc in enumerate(rendered_scenes):
        rel_audio = str(sc.get("audioFile") or "").strip()
        if rel_audio:
            lf_audio_tracks.append((public_dir / rel_audio, cursor_frames / LONGFORM_FPS))
        sc_frames = max(90, int(sc.get("durationInFrames") or 600))
        cursor_frames += sc_frames - (LONGFORM_TRANSITION_FRAMES if idx < len(rendered_scenes) - 1 else 0)

    _, bgm_pre_ducked = duck_bgm_against_voiceover(
        bgm_path=bgm_file,
        scene_audio_tracks=lf_audio_tracks or None,
    )

    # Optional visual fallback photo for MediaKenBurns scenes (strictly zero SOURCE/PHOTO overlays)
    media_photo_path = lf_dir / "media_photo.jpg"
    if media_photo_path.exists():
        try:
            media_photo_path.unlink()
        except OSError:
            pass

    media_photo_rel = ""
    visual_mode = VISUAL_MODE_EDITORIAL
    has_media_scene = any(s.get("visual_module") == "MediaKenBurns" for s in rendered_scenes)
    if has_media_scene or payload.get("background_image_url"):
        vis = resolve_post_visual(
            image_url=str(payload.get("background_image_url") or ""),
            keywords=payload.get("visual_keywords") or [],
            title=str(payload.get("topic_title") or ""),
            category=str(payload.get("category") or ""),
        )
        visual_mode = str(vis.get("visual_mode") or VISUAL_MODE_EDITORIAL)
        if vis.get("image") is not None:
            vis["image"].save(media_photo_path, format="JPEG", quality=92, optimize=True)
            media_photo_rel = "longform/media_photo.jpg"

    is_storyboard = any(bool(s.get("visual_module")) for s in rendered_scenes)
    outro_cta = ""
    if rendered_scenes:
        outro_cta = str((rendered_scenes[-1].get("on_screen_data") or {}).get("cta_question") or "")

    props = {
        "topic_id": payload["topic_id"],
        "category": payload["category"],
        "topic_title": payload["topic_title"],
        "theme_accent": payload["theme_accent"],
        "scenes": rendered_scenes,
        "storyboardScenes": rendered_scenes if is_storyboard else [],
        "ctaQuestion": outro_cta or "What is your take on this?",
        "mediaPhotoFile": media_photo_rel,
        "visualMode": visual_mode,
        "bgmFile": "longform/bgm_longform.wav" if bgm_file.is_file() else "",
        "bgmPreDucked": bgm_pre_ducked,
        "whooshFile": sfx_files.get("whoosh", ""),
        "popFile": sfx_files.get("pop", ""),
        "sfxFiles": sfx_files,
        "dateLabel": datetime.now(timezone.utc).strftime("%d %b %Y").upper(),
    }

    props_file = lf_dir / "props.json"
    props_file.write_text(json.dumps(props, indent=2, ensure_ascii=False), encoding="utf-8")

    remotion_cmd = _resolve_remotion_cmd(REMOTION_DIR)
    env = _build_subprocess_env()

    if stills_only:
        out_dir = stills_dir or (BASE_DIR / "longform_preview_stills")
        out_dir.mkdir(parents=True, exist_ok=True)

        starts: List[int] = []
        cursor = 0
        for i, s in enumerate(rendered_scenes):
            starts.append(cursor)
            cursor += s["durationInFrames"] - (LONGFORM_TRANSITION_FRAMES if i < len(rendered_scenes) - 1 else 0)

        # Pick Scene 1 (Dark HookGate), first Light Alabaster body scene (FlippingCards/Leaderboard/Bars), and Final StampOutro
        light_idx = next(
            (
                i
                for i, s in enumerate(rendered_scenes)
                if 0 < i < len(rendered_scenes) - 1
                and s.get("bg_theme") == "alabaster"
                and s.get("visual_module") in ("FlippingCards", "LeaderboardMeter", "ComparisonBars", "ChecklistBoosters")
            ),
            min(1, len(rendered_scenes) - 1),
        )
        target_indices: List[int] = []
        for cand in (0, light_idx, len(rendered_scenes) - 1):
            if cand not in target_indices:
                target_indices.append(cand)

        rendered_stills: List[str] = []
        for s_idx in target_indices:
            target_frame = starts[s_idx] + min(95, max(35, rendered_scenes[s_idx]["durationInFrames"] // 3))
            still_path = (out_dir / f"longform_scene_{s_idx + 1}.png").resolve()
            cmd = remotion_cmd + [
                "still",
                "src/index.ts",
                "OzLongformVideo",
                str(still_path),
                f"--frame={target_frame}",
                f"--props={props_file.resolve()}",
                "--overwrite",
            ]
            logger.info("Rendering preview still for Scene %d (frame=%d) -> %s", s_idx + 1, target_frame, still_path)
            proc = subprocess.run(cmd, cwd=str(REMOTION_DIR), env=env, capture_output=True, text=True)
            if proc.returncode != 0:
                logger.error("Remotion still stdout:\n%s", proc.stdout[-2000:])
                logger.error("Remotion still stderr:\n%s", proc.stderr[-2000:])
                raise RuntimeError(f"Remotion still failed for scene {s_idx + 1} (exit {proc.returncode})")
            rendered_stills.append(str(still_path))

        return {"stills": rendered_stills, "props_file": str(props_file)}

    output_resolved = output_mp4.resolve()
    cmd = remotion_cmd + [
        "render",
        "src/index.ts",
        "OzLongformVideo",
        str(output_resolved),
        f"--props={props_file.resolve()}",
        "--codec=h264",
        "--pixel-format=yuv420p",
        "--crf=21",
        "--audio-codec=aac",
        "--audio-bitrate=192k",
        "--overwrite",
    ]
    logger.info(
        "Rendering 1920x1080 long-form MP4 (%.1fs, %d scenes) to %s...",
        total_duration_sec,
        len(rendered_scenes),
        output_resolved,
    )
    proc = subprocess.run(cmd, cwd=str(REMOTION_DIR), env=env, capture_output=True, text=True)
    if proc.returncode != 0:
        logger.error("Remotion render stdout:\n%s", proc.stdout[-3000:])
        logger.error("Remotion render stderr:\n%s", proc.stderr[-3000:])
        raise RuntimeError(f"Remotion long-form render failed (exit {proc.returncode})")

    if not output_resolved.exists() or output_resolved.stat().st_size == 0:
        raise RuntimeError(f"Remotion exited 0 but {output_resolved} was not produced.")

    logger.info(
        "Long-form 16:9 video rendered to %s (%.2f MB).",
        output_resolved,
        output_resolved.stat().st_size / (1024 * 1024),
    )
    return {"video": str(output_resolved), "props_file": str(props_file)}


def run_longform_pipeline(
    force_dry_run: bool = False,
    stills_only: bool = False,
    preferred_category: Optional[str] = None,
    stills_dir: Optional[str] = None,
) -> int:
    _load_local_env(ENV_FILE)
    dry_run = force_dry_run or _is_dry_run()
    logger.info(
        "Starting Oz Unpacked 3-Minute 16:9 Long-Form Pipeline (DRY_RUN=%s, stills_only=%s)...",
        dry_run,
        stills_only,
    )

    fb_configured = _has_fb_credentials()
    yt_configured = _has_yt_credentials()
    if not dry_run and not fb_configured and not yt_configured:
        logger.warning(
            "DRY_RUN=false but neither Facebook nor YouTube credentials are configured; exiting cleanly."
        )
        return 0

    # 1. Select fresh topic & generate 6-scene ~3-minute infographic script
    payload = generate_longform_script(
        history_file=HISTORY_FILE,
        preferred_category=preferred_category,
    )

    # 2. Synthesize per-scene Aussie voiceovers + exact word timings & chapter timestamps
    lf_stage_dir = REMOTION_DIR / "public" / "longform"
    rendered_scenes, total_duration_sec, chapters_block = synthesize_scenes_audio(
        scenes=payload["scenes"],
        stage_dir=lf_stage_dir,
    )

    hashtags_line = " ".join(payload.get("hashtags") or ["#OzUnpacked", "#Australia"])
    clean_yt_body = strip_source_and_credit_links(payload.get("yt_description") or "")
    clean_fb_body = strip_source_and_credit_links(payload.get("fb_caption") or "")
    yt_description = f"{clean_yt_body}\n\n{chapters_block}\n\n{hashtags_line}".strip()
    fb_caption = f"{clean_fb_body}\n\n{chapters_block}\n\n{hashtags_line}".strip()
    payload["yt_description"] = yt_description
    payload["fb_caption"] = fb_caption

    # 3. Generate high-contrast 1280x720 custom thumbnail
    thumb_path = generate_longform_thumbnail(payload, output_path=THUMBNAIL_FILE)

    # 4. Render 1920x1080 Remotion video (or 3 preview stills when --stills-only)
    render_out = stage_and_render_longform(
        payload=payload,
        rendered_scenes=rendered_scenes,
        total_duration_sec=total_duration_sec,
        output_mp4=OUTPUT_VIDEO_FILE,
        stills_only=stills_only,
        stills_dir=Path(stills_dir) if stills_dir else None,
    )

    metadata_dump: Dict[str, Any] = {
        "generated": payload,
        "total_duration_sec": total_duration_sec,
        "scene_durations_sec": [s["durationSec"] for s in rendered_scenes],
        "chapters": chapters_block,
        "thumbnail_path": str(thumb_path),
        "render_output": render_out,
        "dry_run": dry_run,
    }
    METADATA_FILE.write_text(json.dumps(metadata_dump, indent=2, ensure_ascii=False), encoding="utf-8")
    logger.info("Saved long-form metadata to %s.", METADATA_FILE)

    if dry_run or stills_only:
        logger.info(
            "DRY_RUN/stills-only complete: Skipping Facebook & YouTube uploads and leaving %s untouched.",
            HISTORY_FILE,
        )
        return 0

    # 5. Publish independently to Facebook Page Video and YouTube 16:9
    topic_id = payload["topic_id"]
    partial = load_partial_longform(HISTORY_FILE)
    fb_already = topic_id in partial.get("facebook", set())
    yt_already = topic_id in partial.get("youtube", set())

    results: Dict[str, Dict[str, Any]] = {
        "facebook": {"configured": fb_configured, "status": "already_posted" if fb_already else "skipped"},
        "youtube": {"configured": yt_configured, "status": "already_posted" if yt_already else "skipped"},
    }
    published_labels: List[str] = []
    errors: List[str] = []

    if fb_configured and not fb_already:
        try:
            fb_res = upload_facebook_video(
                video_path=str(OUTPUT_VIDEO_FILE),
                title=payload["yt_title"],
                description=fb_caption,
                thumbnail_path=str(thumb_path),
            )
            results["facebook"] = {
                "configured": True,
                "status": "ok",
                "video_id": fb_res.get("video_id"),
                "thumbnail_attached": fb_res.get("thumbnail_attached", False),
            }
            published_labels.append(f"Facebook 16:9 Video (id={fb_res.get('video_id')})")
        except Exception as exc:
            logger.exception("Facebook 16:9 video upload failed: %s", exc)
            results["facebook"] = {"configured": True, "status": "failed", "error": str(exc)}
            errors.append(f"Facebook: {exc}")

    if yt_configured and not yt_already:
        try:
            yt_service = build_youtube_client()
            yt_res = upload_youtube_longform(
                video_path=str(OUTPUT_VIDEO_FILE),
                title=payload["yt_title"],
                description=yt_description,
                thumbnail_path=None,
                youtube_service=yt_service,
                attach_thumbnail=False,
            )
            thumb_attached = False
            thumb_warning = None
            if yt_res.get("video_id") and thumb_path.is_file():
                try:
                    t_res = set_youtube_thumbnail(yt_service, str(yt_res["video_id"]), str(thumb_path))
                    thumb_attached = bool(t_res.get("attached"))
                    thumb_warning = t_res.get("warning")
                except Exception as thumb_exc:
                    thumb_warning = f"Thumbnail attachment error ignored: {type(thumb_exc).__name__}"
                    logger.warning("%s — %s", thumb_warning, thumb_exc)

            results["youtube"] = {
                "configured": True,
                "status": "ok",
                "video_id": yt_res.get("video_id"),
                "url": yt_res.get("url"),
                "thumbnail_attached": thumb_attached,
                "thumbnail_warning": thumb_warning,
            }
            published_labels.append(f"YouTube 16:9 Video (id={yt_res.get('video_id')})")
        except Exception as exc:
            logger.exception("YouTube 16:9 video upload failed: %s", exc)
            results["youtube"] = {"configured": True, "status": "failed", "error": str(exc)}
            errors.append(f"YouTube: {exc}")

    metadata_dump["publish_results"] = results
    METADATA_FILE.write_text(json.dumps(metadata_dump, indent=2, ensure_ascii=False), encoding="utf-8")

    fb_done = (not fb_configured) or results["facebook"]["status"] in {"ok", "already_posted"}
    yt_done = (not yt_configured) or results["youtube"]["status"] in {"ok", "already_posted"}

    if not published_labels and not (fb_done and yt_done):
        logger.error("All long-form uploads failed (%s). Not recording in %s.", errors, HISTORY_FILE)
        return 1

    if fb_done and yt_done:
        mark_longform_posted(
            topic_id=topic_id,
            category=payload["category"],
            topic_title=payload["topic_title"],
            filepath=HISTORY_FILE,
        )
        logger.info("Published long-form video to all configured platforms: %s", ", ".join(published_labels))
        return 0

    for plat in ("facebook", "youtube"):
        if results[plat]["status"] == "ok":
            mark_longform_platform_posted(
                topic_id=topic_id,
                category=payload["category"],
                topic_title=payload["topic_title"],
                platform=plat,
                filepath=HISTORY_FILE,
            )
    logger.warning("Partial long-form publish (succeeded=%s, failed=%s).", published_labels, errors)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Oz Unpacked 3-Minute 16:9 Long-Form Pipeline")
    parser.add_argument("--dry-run", action="store_true", help="Run without publishing or updating posted_longform.txt")
    parser.add_argument("--stills-only", action="store_true", help="Render 3 preview stills instead of full 3-min MP4")
    parser.add_argument("--category", default=None, help="Optional evergreen pillar category override")
    parser.add_argument("--stills-dir", default=None, help="Optional output folder for preview stills")
    args = parser.parse_args()
    return run_longform_pipeline(
        force_dry_run=args.dry_run,
        stills_only=args.stills_only,
        preferred_category=args.category,
        stills_dir=args.stills_dir,
    )


if __name__ == "__main__":
    sys.exit(main())
