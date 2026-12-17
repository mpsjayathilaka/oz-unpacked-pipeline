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

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from longform_generator import (
    generate_longform_script,
    load_partial_longform,
    mark_longform_platform_posted,
    mark_longform_posted,
)
from main import _has_fb_credentials, _has_yt_credentials, _is_dry_run, _load_local_env
from news_fetcher import strip_source_and_credit_links
from post_maker import _load_font
from uploader_fb import upload_facebook_video
from uploader_yt import upload_youtube_longform
from video_maker import (
    REMOTION_DIR,
    _build_subprocess_env,
    _find_binary,
    _resolve_remotion_cmd,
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

THEME_RGB: Dict[str, Tuple[Tuple[int, int, int], Tuple[int, int, int]]] = {
    "teal": ((20, 184, 166), (245, 158, 11)),
    "amber": ((245, 158, 11), (20, 184, 166)),
    "coral": ((244, 63, 94), (245, 158, 11)),
    "sky": ((56, 189, 248), (245, 158, 11)),
}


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


def _wrap_thumb_lines(
    draw: ImageDraw.ImageDraw,
    words: List[str],
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    max_width: int,
) -> List[List[Tuple[int, str]]]:
    if not words:
        return []
    lines: List[List[Tuple[int, str]]] = []
    cur: List[Tuple[int, str]] = [(0, words[0])]
    cur_txt = words[0]
    for i in range(1, len(words)):
        cand = f"{cur_txt} {words[i]}"
        bbox = draw.textbbox((0, 0), cand, font=font)
        if (bbox[2] - bbox[0]) <= max_width:
            cur.append((i, words[i]))
            cur_txt = cand
        else:
            lines.append(cur)
            cur = [(i, words[i])]
            cur_txt = words[i]
    lines.append(cur)
    return lines


def generate_longform_thumbnail(
    payload: Dict[str, Any],
    output_path: Path = THUMBNAIL_FILE,
) -> Path:
    """
    Generate a high-contrast 1280x720 YouTube/Facebook custom thumbnail matching
    the Oz Unpacked palette, bold 3-5 word clickable headline, and data callout card.
    """
    w, h = 1280, 720
    theme_key = str(payload.get("theme_accent") or "teal").lower()
    primary, secondary = THEME_RGB.get(theme_key, THEME_RGB["teal"])
    bg_navy = (10, 16, 32)
    bg_mid = (20, 34, 62)
    white = (248, 250, 252)
    slate = (203, 213, 225)

    canvas = Image.new("RGBA", (w, h), bg_navy + (255,))

    # Diagonal-feel vertical navy gradient
    grad = Image.new("RGBA", (1, h))
    gpx = grad.load()
    for y in range(h):
        t = y / (h - 1)
        gpx[0, y] = (
            int(bg_mid[0] * (1 - t) + bg_navy[0] * t),
            int(bg_mid[1] * (1 - t) + bg_navy[1] * t),
            int(bg_mid[2] * (1 - t) + bg_navy[2] * t),
            255,
        )
    canvas.paste(grad.resize((w, h)), (0, 0))

    # Ambient theme radial glows
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([(-160, -140), (580, 560)], fill=primary + (78,))
    gd.ellipse([(700, 120), (1440, 820)], fill=secondary + (88,))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=110))
    canvas = Image.alpha_composite(canvas, glow)

    # Subtle studio grid
    grid = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(grid)
    for x in range(0, w, 64):
        gdraw.line([(x, 0), (x, h)], fill=(148, 163, 184, 24), width=1)
    for y in range(0, h, 64):
        gdraw.line([(0, y), (w, y)], fill=(148, 163, 184, 24), width=1)
    canvas = Image.alpha_composite(canvas, grid)

    draw = ImageDraw.Draw(canvas)

    # Outer frame accent strip on top
    draw.rectangle([(0, 0), (w, 10)], fill=primary + (255,))
    draw.rectangle([(w // 2, 0), (w, 10)], fill=secondary + (255,))

    # --- TOP-LEFT BADGES: OZ UNPACKED + SUBTEXT ---
    pad_x = 58
    top_y = 48
    brand_font = _load_font(26, bold=True)
    brand_txt = "OZ UNPACKED"
    bb = draw.textbbox((0, 0), brand_txt, font=brand_font)
    bw = (bb[2] - bb[0]) + 64
    bh = 52
    draw.rounded_rectangle(
        [(pad_x, top_y), (pad_x + bw, top_y + bh)],
        radius=26,
        fill=(15, 23, 42, 238),
        outline=primary + (255,),
        width=3,
    )
    draw.ellipse([(pad_x + 20, top_y + 18), (pad_x + 36, top_y + 34)], fill=secondary + (255,))
    draw.text((pad_x + 48, top_y + 11), brand_txt, font=brand_font, fill=white + (255,))

    sub_txt = str(payload.get("thumbnail_subtext") or "AUS DEEP DIVE").upper()
    sub_font = _load_font(24, bold=True)
    sb = draw.textbbox((0, 0), sub_txt, font=sub_font)
    sw = (sb[2] - sb[0]) + 42
    sx0 = pad_x + bw + 16
    draw.rounded_rectangle(
        [(sx0, top_y), (sx0 + sw, top_y + bh)],
        radius=26,
        fill=secondary + (255,),
    )
    draw.text((sx0 + 21, top_y + 12), sub_txt, font=sub_font, fill=bg_navy + (255,))

    # --- LEFT ZONE: MASSIVE BOLD CLICKABLE HEADLINE (3-5 WORDS) ---
    thumb_text = str(payload.get("thumbnail_text") or payload.get("topic_title") or "AUS EXPLAINED").upper()
    words = thumb_text.split()[:5]
    left_max_w = 690

    chosen_font = _load_font(86, bold=True)
    chosen_lines = _wrap_thumb_lines(draw, words, chosen_font, left_max_w)
    chosen_lh = 98
    for size in range(114, 68, -4):
        f = _load_font(size, bold=True)
        lines = _wrap_thumb_lines(draw, words, f, left_max_w)
        lh = int(size * 1.08)
        if len(lines) <= 3 and len(lines) * lh <= 390:
            chosen_font, chosen_lines, chosen_lh = f, lines, lh
            break

    block_h = len(chosen_lines) * chosen_lh
    y_cur = 150 + max(0, (410 - block_h) // 2)
    space_w = draw.textlength(" ", font=chosen_font)

    # Vertical accent bar beside headline
    draw.rounded_rectangle(
        [(pad_x, y_cur + 6), (pad_x + 12, y_cur + block_h - 6)],
        radius=6,
        fill=primary + (255,),
    )

    text_x0 = pad_x + 30
    for line in chosen_lines:
        x_cur = float(text_x0)
        for pos, (w_idx, w_str) in enumerate(line):
            is_pop = w_idx == len(words) - 1 or any(ch.isdigit() for ch in w_str)
            color = secondary + (255,) if is_pop else white + (255,)
            # Crisp dark drop shadow for instant readability at tiny mobile thumbnail sizes
            draw.text((x_cur + 4, y_cur + 5), w_str, font=chosen_font, fill=(0, 0, 0, 195))
            draw.text((x_cur, y_cur), w_str, font=chosen_font, fill=color)
            x_cur += draw.textlength(w_str, font=chosen_font)
            if pos < len(line) - 1:
                x_cur += space_w
        y_cur += chosen_lh

    # Bottom-left category footer pill
    cat_txt = f"{str(payload.get('category') or 'AUSTRALIA').upper()}  •  3-MIN BREAKDOWN"
    cat_font = _load_font(23, bold=True)
    draw.text((pad_x, h - 76), cat_txt, font=cat_font, fill=slate + (255,))

    # --- RIGHT ZONE: HIGH-IMPACT DATA VISUAL CARD ---
    card_x0, card_y0, card_x1, card_y1 = 800, 118, 1222, 626
    draw.rounded_rectangle(
        [(card_x0, card_y0), (card_x1, card_y1)],
        radius=34,
        fill=(15, 23, 42, 236),
        outline=secondary + (240,),
        width=4,
    )

    # Giant Thumbnail Stat Callout at top of card
    stat_str = str(payload.get("thumbnail_stat") or "3 MIN").upper()
    stat_font = _load_font(74 if len(stat_str) <= 7 else 56 if len(stat_str) <= 10 else 44, bold=True)
    stb = draw.textbbox((0, 0), stat_str, font=stat_font)
    st_w = stb[2] - stb[0]
    st_x = card_x0 + ((card_x1 - card_x0) - st_w) // 2
    draw.text((st_x + 3, card_y0 + 38), stat_str, font=stat_font, fill=(0, 0, 0, 180))
    draw.text((st_x, card_y0 + 34), stat_str, font=stat_font, fill=secondary + (255,))

    # Stylized ascending bar chart inside lower card
    bars = [0.34, 0.52, 0.72, 0.96]
    base_y = card_y1 - 48
    max_bh = 250
    bar_w = 62
    gap = 24
    total_bars_w = len(bars) * bar_w + (len(bars) - 1) * gap
    bx_start = card_x0 + ((card_x1 - card_x0) - total_bars_w) // 2

    draw.line([(card_x0 + 32, base_y), (card_x1 - 32, base_y)], fill=(148, 163, 184, 150), width=3)
    top_pts = []
    for i, ratio in enumerate(bars):
        bx0 = bx_start + i * (bar_w + gap)
        bh_px = int(ratio * max_bh)
        by0 = base_y - bh_px
        is_last = i == len(bars) - 1
        bar_col = secondary + (255,) if is_last else primary + (210,)
        draw.rounded_rectangle(
            [(bx0, by0), (bx0 + bar_w, base_y)],
            radius=12,
            fill=bar_col,
            outline=white + (220,) if is_last else primary + (255,),
            width=3 if is_last else 2,
        )
        top_pts.append((bx0 + bar_w // 2, by0 - 16))

    # Crisp ascending trend line over bars
    draw.line(top_pts, fill=white + (235,), width=6, joint="curve")
    lx, ly = top_pts[-1]
    draw.ellipse([(lx - 11, ly - 11), (lx + 11, ly + 11)], fill=secondary + (255,), outline=white + (255,), width=3)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(output_path, format="PNG", optimize=True)
    logger.info(
        "Generated 1280x720 custom thumbnail at %s (%d KB).",
        output_path,
        output_path.stat().st_size // 1024,
    )
    return output_path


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

        _, dur_sec, word_timings = generate_voiceover(
            script_text=scene["narration"],
            output_mp3=str(mp3_path),
            word_timings_path=str(wt_path),
        )
        scene_dur_sec = round(dur_sec + SCENE_TAIL_PAUSE_SEC, 3)
        dur_frames = max(90, math.ceil(scene_dur_sec * LONGFORM_FPS))

        chapter_lines.append(f"{_format_timestamp(running_sec)} {scene['chapter_label']}")
        overlap_sec = LONGFORM_TRANSITION_FRAMES / LONGFORM_FPS if idx < len(scenes) - 1 else 0.0
        running_sec += max(0.0, (dur_frames / LONGFORM_FPS) - overlap_sec)

        rendered_scenes.append(
            {
                **scene,
                "audioFile": f"longform/{mp3_name}",
                "durationSec": round(dur_sec, 3),
                "durationInFrames": dur_frames,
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
    bgm_file = lf_dir / "bgm_longform.wav"
    _synthesize_longform_bgm(bgm_file, duration_sec=total_duration_sec)

    props = {
        "topic_id": payload["topic_id"],
        "category": payload["category"],
        "topic_title": payload["topic_title"],
        "theme_accent": payload["theme_accent"],
        "scenes": rendered_scenes,
        "bgmFile": "longform/bgm_longform.wav" if bgm_file.is_file() else "",
        "whooshFile": "sfx/whoosh.wav",
        "popFile": "sfx/pop.wav",
        "dateLabel": datetime.now(timezone.utc).strftime("%d %b %Y").upper(),
    }

    props_file = lf_dir / "props.json"
    props_file.write_text(json.dumps(props, indent=2, ensure_ascii=False), encoding="utf-8")

    remotion_cmd = _resolve_remotion_cmd(REMOTION_DIR)
    env = _build_subprocess_env()

    if stills_only:
        out_dir = stills_dir or (BASE_DIR / "longform_preview_stills")
        out_dir.mkdir(parents=True, exist_ok=True)

        # Compute exact start frame of each scene so we capture Scene 1 (Hook), Scene 3 (Breakdown), Scene 6 (Takeaway)
        starts: List[int] = []
        cursor = 0
        for i, s in enumerate(rendered_scenes):
            starts.append(cursor)
            cursor += s["durationInFrames"] - (LONGFORM_TRANSITION_FRAMES if i < len(rendered_scenes) - 1 else 0)

        target_indices = [0, min(2, len(rendered_scenes) - 1), len(rendered_scenes) - 1]
        rendered_stills: List[str] = []
        for s_idx in target_indices:
            target_frame = starts[s_idx] + min(90, max(30, rendered_scenes[s_idx]["durationInFrames"] // 3))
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
            yt_res = upload_youtube_longform(
                video_path=str(OUTPUT_VIDEO_FILE),
                title=payload["yt_title"],
                description=yt_description,
                thumbnail_path=str(thumb_path),
            )
            results["youtube"] = {
                "configured": True,
                "status": "ok",
                "video_id": yt_res.get("video_id"),
                "url": yt_res.get("url"),
                "thumbnail_attached": yt_res.get("thumbnail_attached", False),
                "thumbnail_warning": yt_res.get("thumbnail_warning"),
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
