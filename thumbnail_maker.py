"""
thumbnail_maker.py
High-contrast 1280x720 YouTube Auto-Thumbnail Generator for "Oz Unpacked" 16:9
long-form videos.

Features:
- 1280x720 (16:9) output guaranteed under YouTube's 2MB limit (<1.95MB guard)
- Fetched/local background image with dark obsidian (#070709) directional gradient overlay
  (or sleek obsidian editorial grid + bar visual fallback when no photo is provided)
- Oz Unpacked category-colored badge (`BREAKING`, `FINANCE`, `VISA_LAW`, `WEATHER`, `AUSTRALIA`)
- Bold 3-5 word scroll-stopping hook text (separate from video title) with strict
  auto-sizing so text never overflows or clips
"""

from __future__ import annotations

import io
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

from news_fetcher import BROWSER_HEADERS
from post_maker import (
    CATEGORY_STYLES,
    _load_font,
    normalize_post_category,
)

logger = logging.getLogger(__name__)

THUMB_WIDTH = 1280
THUMB_HEIGHT = 720
MAX_YOUTUBE_THUMB_BYTES = 2 * 1024 * 1024
TARGET_MAX_BYTES = int(1.92 * 1024 * 1024)

OBSIDIAN_RGB = (7, 7, 9)         # #070709 dark obsidian
OBSIDIAN_MID_RGB = (15, 19, 28)  # subtle slate lift for no-photo fallback
WHITE_RGB = (248, 250, 252)
SLATE_RGB = (203, 213, 225)


def map_to_brand_category(raw_category: Any, fallback_text: str = "") -> str:
    """
    Map any long-form pillar or news category into one of the 5 Oz Unpacked brand
    categories: BREAKING, FINANCE, VISA_LAW, WEATHER, or AUSTRALIA.
    """
    low = str(raw_category or "").strip().lower()
    if any(k in low for k in ("cost of living", "tax", "super", "housing", "finance", "money", "mortgage", "rba")):
        return "FINANCE"
    if any(k in low for k in ("law", "fine", "visa", "scam", "consumer", "migration", "court")):
        return "VISA_LAW"
    if any(k in low for k in ("weather", "storm", "flood", "cyclone", "bushfire")):
        return "WEATHER"
    if any(k in low for k in ("breaking", "urgent", "alert", "emergency")):
        return "BREAKING"
    return normalize_post_category(raw_category, fallback_text=fallback_text)


def _load_background_image(
    background_image: Optional[Image.Image] = None,
    background_image_path: Optional[str | Path] = None,
    background_image_url: Optional[str] = None,
    timeout: int = 10,
) -> Optional[Image.Image]:
    """Load an optional background image from memory, local file, or remote URL."""
    if background_image is not None:
        return background_image.convert("RGB")

    if background_image_path:
        p = Path(background_image_path)
        if p.is_file():
            try:
                img = Image.open(p)
                img.load()
                return img.convert("RGB")
            except Exception as exc:
                logger.warning("Failed to open local thumbnail background '%s': %s", p, exc)

    clean_url = str(background_image_url or "").strip()
    if clean_url:
        try:
            resp = requests.get(clean_url, headers=BROWSER_HEADERS, timeout=timeout)
            resp.raise_for_status()
            img = Image.open(io.BytesIO(resp.content))
            img.load()
            if img.size[0] >= 320 and img.size[1] >= 180:
                return img.convert("RGB")
            logger.warning("Skipping low-res thumbnail background (%dx%d).", *img.size)
        except Exception as exc:
            logger.warning("Could not fetch thumbnail background image: %s", exc)

    return None


def _build_photo_backdrop(photo_rgb: Image.Image, accent_rgb: Tuple[int, int, int]) -> Image.Image:
    """
    Fit background photo to 1280x720 with slight right-subject bias and apply a smooth
    dark obsidian (#070709) directional gradient + top/bottom vignette for razor-sharp
    headline contrast on the left while preserving photo clarity on the right.
    """
    fitted = ImageOps.fit(
        photo_rgb,
        (THUMB_WIDTH, THUMB_HEIGHT),
        method=Image.Resampling.LANCZOS,
        centering=(0.62, 0.45),
    )
    fitted = ImageEnhance.Contrast(fitted).enhance(1.10)
    fitted = ImageEnhance.Color(fitted).enhance(1.06)
    base = fitted.convert("RGBA")

    # 1px horizontal obsidian scrim: strong on left text zone, open on right photo zone
    horiz = Image.new("RGBA", (THUMB_WIDTH, 1), (0, 0, 0, 0))
    hpx = horiz.load()
    for x in range(THUMB_WIDTH):
        u = x / max(1, THUMB_WIDTH - 1)
        if u <= 0.42:
            alpha = 0.94 - (u / 0.42) * 0.08
        elif u <= 0.78:
            t = (u - 0.42) / 0.36
            smooth = t * t * (3.0 - 2.0 * t)
            alpha = 0.86 * (1.0 - smooth) + 0.24 * smooth
        else:
            t = (u - 0.78) / 0.22
            alpha = 0.24 + 0.14 * t
        hpx[x, 0] = (*OBSIDIAN_RGB, int(round(alpha * 255)))
    base = Image.alpha_composite(base, horiz.resize((THUMB_WIDTH, THUMB_HEIGHT), resample=Image.Resampling.NEAREST))

    # 1px vertical obsidian vignette (top badge readability + bottom grounding)
    vert = Image.new("RGBA", (1, THUMB_HEIGHT), (0, 0, 0, 0))
    vpx = vert.load()
    for y in range(THUMB_HEIGHT):
        alpha = 0.0
        if y < 140:
            t = 1.0 - (y / 140.0)
            alpha = max(alpha, 0.56 * (t ** 1.5))
        if y > THUMB_HEIGHT - 170:
            t = (y - (THUMB_HEIGHT - 170)) / 170.0
            alpha = max(alpha, 0.72 * (t ** 1.4))
        vpx[0, y] = (*OBSIDIAN_RGB, int(round(alpha * 255)))
    base = Image.alpha_composite(base, vert.resize((THUMB_WIDTH, THUMB_HEIGHT), resample=Image.Resampling.NEAREST))

    # Subtle ambient category rim glow on bottom-left for brand warmth
    glow = Image.new("RGBA", (THUMB_WIDTH, THUMB_HEIGHT), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    gdraw.ellipse([(-200, 320), (460, 920)], fill=accent_rgb + (58,))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=95))
    return Image.alpha_composite(base, glow)


def _build_obsidian_backdrop(accent_rgb: Tuple[int, int, int], highlight_rgb: Tuple[int, int, int]) -> Image.Image:
    """Create a dark obsidian (#070709) editorial canvas with subtle category glow and grid."""
    canvas = Image.new("RGBA", (THUMB_WIDTH, THUMB_HEIGHT), OBSIDIAN_RGB + (255,))

    grad = Image.new("RGBA", (1, THUMB_HEIGHT))
    gpx = grad.load()
    for y in range(THUMB_HEIGHT):
        t = y / max(1, THUMB_HEIGHT - 1)
        gpx[0, y] = (
            int(OBSIDIAN_MID_RGB[0] * (1.0 - t) + OBSIDIAN_RGB[0] * t),
            int(OBSIDIAN_MID_RGB[1] * (1.0 - t) + OBSIDIAN_RGB[1] * t),
            int(OBSIDIAN_MID_RGB[2] * (1.0 - t) + OBSIDIAN_RGB[2] * t),
            255,
        )
    canvas.paste(grad.resize((THUMB_WIDTH, THUMB_HEIGHT)), (0, 0))

    glow = Image.new("RGBA", (THUMB_WIDTH, THUMB_HEIGHT), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([(-180, -140), (540, 520)], fill=accent_rgb + (66,))
    gd.ellipse([(740, 140), (1440, 820)], fill=highlight_rgb + (68,))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=115))
    canvas = Image.alpha_composite(canvas, glow)

    grid = Image.new("RGBA", (THUMB_WIDTH, THUMB_HEIGHT), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(grid)
    for x in range(0, THUMB_WIDTH, 64):
        gdraw.line([(x, 0), (x, THUMB_HEIGHT)], fill=(148, 163, 184, 20), width=1)
    for y in range(0, THUMB_HEIGHT, 64):
        gdraw.line([(0, y), (THUMB_WIDTH, y)], fill=(148, 163, 184, 20), width=1)
    return Image.alpha_composite(canvas, grid)


def _wrap_hook_words(
    draw: ImageDraw.ImageDraw,
    words: List[str],
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    max_width: int,
) -> Optional[List[List[Tuple[int, str]]]]:
    """
    Wrap words into lines within `max_width`. Returns None if any single word itself
    overflows `max_width` so the auto-sizer shrinks the font instead of clipping.
    """
    if not words:
        return []
    for w in words:
        wb = draw.textbbox((0, 0), w, font=font)
        if (wb[2] - wb[0]) > max_width:
            return None

    lines: List[List[Tuple[int, str]]] = []
    cur: List[Tuple[int, str]] = [(0, words[0])]
    cur_txt = words[0]
    for i in range(1, len(words)):
        cand = f"{cur_txt} {words[i]}"
        bb = draw.textbbox((0, 0), cand, font=font)
        if (bb[2] - bb[0]) <= max_width:
            cur.append((i, words[i]))
            cur_txt = cand
        else:
            lines.append(cur)
            cur = [(i, words[i])]
            cur_txt = words[i]
    lines.append(cur)
    return lines


def _fit_hook_typography(
    draw: ImageDraw.ImageDraw,
    words: List[str],
    max_width: int,
    max_height: int,
    max_lines: int = 3,
) -> Tuple[ImageFont.FreeTypeFont | ImageFont.ImageFont, List[List[Tuple[int, str]]], int]:
    """Auto-size bold hook typography cleanly from 118px down to 44px with zero overflow."""
    for size in range(118, 42, -4):
        font = _load_font(size, bold=True)
        lines = _wrap_hook_words(draw, words, font, max_width)
        if lines is None or len(lines) > max_lines:
            continue
        lh = int(size * 1.10)
        if len(lines) * lh <= max_height:
            return font, lines, lh

    # Guaranteed safe fallback
    font = _load_font(44, bold=True)
    lines = _wrap_hook_words(draw, words, font, max_width)
    if lines is None:
        lines = [[(i, w)] for i, w in enumerate(words[:max_lines])]
    return font, lines[:max_lines], int(44 * 1.10)


def _save_under_youtube_limit(img_rgb: Image.Image, output_path: Path) -> Path:
    """
    Save the 1280x720 thumbnail to `output_path` strictly under YouTube's 2MB limit.
    Supports `.jpg`/`.jpeg` (progressive quality tuning) and `.png` (optimized PNG with
    adaptive palette fallback if an RGB photo PNG ever exceeds 1.92MB).
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)
    ext = output_path.suffix.lower()

    if ext in {".jpg", ".jpeg"}:
        for quality in (92, 86, 80, 72):
            buf = io.BytesIO()
            img_rgb.save(buf, format="JPEG", quality=quality, optimize=True, progressive=True)
            data = buf.getvalue()
            if len(data) <= TARGET_MAX_BYTES or quality == 72:
                output_path.write_bytes(data)
                return output_path
        return output_path

    # Default PNG path
    buf = io.BytesIO()
    img_rgb.save(buf, format="PNG", optimize=True, compress_level=9)
    data = buf.getvalue()
    if len(data) <= TARGET_MAX_BYTES:
        output_path.write_bytes(data)
        return output_path

    # Fallback: adaptive 256-color quantized PNG guarantees < 2MB while preserving .png extension
    quant = img_rgb.quantize(colors=256, method=Image.Quantize.MEDIANCUT)
    qbuf = io.BytesIO()
    quant.save(qbuf, format="PNG", optimize=True, compress_level=9)
    output_path.write_bytes(qbuf.getvalue())
    return output_path


def generate_youtube_thumbnail(
    hook_text: str,
    category: str = "AUSTRALIA",
    output_path: str | Path = "longform_thumb.png",
    *,
    background_image: Optional[Image.Image] = None,
    background_image_path: Optional[str | Path] = None,
    background_image_url: Optional[str] = None,
    stat_callout: str = "",
    subtitle_label: str = "3-MIN DEEP DIVE",
) -> Path:
    """
    Generate a high-contrast 1280x720 (<2MB) Oz Unpacked YouTube thumbnail with:
    - Fetched/local background image + dark obsidian (#070709) directional gradient overlay
      (or dark obsidian editorial backdrop when no photo is supplied)
    - Category-colored badge (`BREAKING`, `FINANCE`, `VISA_LAW`, `WEATHER`, `AUSTRALIA`)
    - Bold 3-5 word scroll-stopping hook text with automatic font sizing (zero overflow)
    """
    brand_cat = map_to_brand_category(category, fallback_text=hook_text)
    style = CATEGORY_STYLES[brand_cat]
    accent_rgb: Tuple[int, int, int] = style["accent"]
    highlight_rgb: Tuple[int, int, int] = style["highlight"]

    bg_photo = _load_background_image(
        background_image=background_image,
        background_image_path=background_image_path,
        background_image_url=background_image_url,
    )
    has_photo = bg_photo is not None

    if bg_photo is not None:
        canvas = _build_photo_backdrop(bg_photo, accent_rgb=accent_rgb)
    else:
        canvas = _build_obsidian_backdrop(accent_rgb=accent_rgb, highlight_rgb=highlight_rgb)

    draw = ImageDraw.Draw(canvas)

    # Top brand accent strip
    draw.rectangle([(0, 0), (THUMB_WIDTH, 10)], fill=accent_rgb + (255,))
    draw.rectangle([(THUMB_WIDTH // 2, 0), (THUMB_WIDTH, 10)], fill=highlight_rgb + (255,))

    # --- TOP BAR: OZ UNPACKED PILL + CATEGORY-COLORED BADGE ---
    pad_x = 58
    top_y = 46
    pill_h = 54

    brand_font = _load_font(25, bold=True)
    brand_txt = "OZ UNPACKED"
    bb = draw.textbbox((0, 0), brand_txt, font=brand_font)
    b_text_h = bb[3] - bb[1]
    bw = (bb[2] - bb[0]) + 64
    draw.rounded_rectangle(
        [(pad_x, top_y), (pad_x + bw, top_y + pill_h)],
        radius=pill_h // 2,
        fill=OBSIDIAN_RGB + (236,),
        outline=accent_rgb + (245,),
        width=3,
    )
    draw.ellipse([(pad_x + 20, top_y + 19), (pad_x + 36, top_y + 35)], fill=accent_rgb + (255,))
    draw.text(
        (pad_x + 48, top_y + (pill_h - b_text_h) // 2 - bb[1]),
        brand_txt,
        font=brand_font,
        fill=WHITE_RGB + (255,),
    )

    cat_txt = style["label"]
    cat_font = _load_font(24, bold=True)
    cb = draw.textbbox((0, 0), cat_txt, font=cat_font)
    c_text_h = cb[3] - cb[1]
    cw = (cb[2] - cb[0]) + 46
    cx0 = pad_x + bw + 16
    draw.rounded_rectangle(
        [(cx0, top_y), (cx0 + cw, top_y + pill_h)],
        radius=pill_h // 2,
        fill=style["badge_bg"] + (250,),
        outline=style["badge_border"] + (240,),
        width=2,
    )
    draw.text(
        (cx0 + 23, top_y + (pill_h - c_text_h) // 2 - cb[1]),
        cat_txt,
        font=cat_font,
        fill=style["badge_fg"] + (255,),
    )

    # --- LEFT ZONE: BOLD 3-5 WORD SCROLL-STOPPING HOOK TEXT ---
    clean_words = [w for w in str(hook_text or "AUSTRALIA UNPACKED").strip().upper().split() if w][:5]
    if not clean_words:
        clean_words = ["AUSTRALIA", "UNPACKED"]

    # Give photo mode a wider headline lane while keeping right visual focal area open
    left_text_x0 = pad_x + 30
    left_max_w = 735 if has_photo else 690
    hook_font, hook_lines, hook_lh = _fit_hook_typography(
        draw=draw,
        words=clean_words,
        max_width=left_max_w,
        max_height=410,
        max_lines=3,
    )

    block_h = len(hook_lines) * hook_lh
    y_cur = 148 + max(0, (420 - block_h) // 2)
    space_w = draw.textlength(" ", font=hook_font)

    # Vertical category accent bar
    draw.rounded_rectangle(
        [(pad_x, y_cur + 6), (pad_x + 12, y_cur + block_h - 6)],
        radius=6,
        fill=accent_rgb + (255,),
    )

    for line in hook_lines:
        x_cur = float(left_text_x0)
        for pos, (w_idx, w_str) in enumerate(line):
            is_accent_word = w_idx == len(clean_words) - 1 or any(ch.isdigit() for ch in w_str)
            color = highlight_rgb + (255,) if is_accent_word else WHITE_RGB + (255,)
            # Heavy obsidian drop shadow so text stays ultra-legible even on tiny mobile screens
            draw.text((x_cur + 5, y_cur + 6), w_str, font=hook_font, fill=(0, 0, 0, 225))
            draw.text((x_cur, y_cur), w_str, font=hook_font, fill=color)
            x_cur += draw.textlength(w_str, font=hook_font)
            if pos < len(line) - 1:
                x_cur += space_w
        y_cur += hook_lh

    # Bottom-left subtle series footer label
    footer_txt = f"{style['label']}  •  {str(subtitle_label or '3-MIN DEEP DIVE').upper()}"
    footer_font = _load_font(22, bold=True)
    draw.text((pad_x + 2, THUMB_HEIGHT - 74), footer_txt, font=footer_font, fill=(0, 0, 0, 200))
    draw.text((pad_x, THUMB_HEIGHT - 76), footer_txt, font=footer_font, fill=SLATE_RGB + (255,))

    # --- RIGHT ZONE: STAT CALLOUT CARD (compact frosted pill over photo, full data card if no photo) ---
    stat_str = str(stat_callout or "").strip().upper()
    if has_photo:
        if stat_str:
            sf_size = 56 if len(stat_str) <= 8 else 44 if len(stat_str) <= 12 else 36
            stat_font = _load_font(sf_size, bold=True)
            sb = draw.textbbox((0, 0), stat_str, font=stat_font)
            sw = (sb[2] - sb[0]) + 56
            sh = (sb[3] - sb[1]) + 36
            sx1 = THUMB_WIDTH - 56
            sy1 = THUMB_HEIGHT - 56
            sx0 = max(left_text_x0 + left_max_w - 40, sx1 - sw)
            sy0 = sy1 - sh
            draw.rounded_rectangle(
                [(sx0, sy0), (sx1, sy1)],
                radius=22,
                fill=OBSIDIAN_RGB + (235,),
                outline=highlight_rgb + (245,),
                width=4,
            )
            draw.text(
                (sx0 + (sx1 - sx0 - (sb[2] - sb[0])) // 2, sy0 + (sh - (sb[3] - sb[1])) // 2 - sb[1]),
                stat_str,
                font=stat_font,
                fill=highlight_rgb + (255,),
            )
    else:
        card_x0, card_y0, card_x1, card_y1 = 808, 122, 1222, 624
        draw.rounded_rectangle(
            [(card_x0, card_y0), (card_x1, card_y1)],
            radius=32,
            fill=OBSIDIAN_RGB + (238,),
            outline=accent_rgb + (240,),
            width=4,
        )
        display_stat = stat_str or "3 MIN"
        st_size = 72 if len(display_stat) <= 7 else 54 if len(display_stat) <= 10 else 42
        stat_font = _load_font(st_size, bold=True)
        stb = draw.textbbox((0, 0), display_stat, font=stat_font)
        st_x = card_x0 + ((card_x1 - card_x0) - (stb[2] - stb[0])) // 2
        draw.text((st_x + 3, card_y0 + 38), display_stat, font=stat_font, fill=(0, 0, 0, 200))
        draw.text((st_x, card_y0 + 34), display_stat, font=stat_font, fill=highlight_rgb + (255,))

        bars = [0.34, 0.54, 0.74, 0.96]
        base_y = card_y1 - 48
        max_bh = 248
        bar_w = 60
        gap = 24
        total_bw = len(bars) * bar_w + (len(bars) - 1) * gap
        bx_start = card_x0 + ((card_x1 - card_x0) - total_bw) // 2

        draw.line([(card_x0 + 32, base_y), (card_x1 - 32, base_y)], fill=(148, 163, 184, 140), width=3)
        top_pts = []
        for i, ratio in enumerate(bars):
            bx0 = bx_start + i * (bar_w + gap)
            bh_px = int(ratio * max_bh)
            by0 = base_y - bh_px
            is_last = i == len(bars) - 1
            bcol = highlight_rgb + (255,) if is_last else accent_rgb + (215,)
            draw.rounded_rectangle(
                [(bx0, by0), (bx0 + bar_w, base_y)],
                radius=12,
                fill=bcol,
                outline=WHITE_RGB + (225,) if is_last else accent_rgb + (255,),
                width=3 if is_last else 2,
            )
            top_pts.append((bx0 + bar_w // 2, by0 - 16))
        draw.line(top_pts, fill=WHITE_RGB + (235,), width=6, joint="curve")
        lx, ly = top_pts[-1]
        draw.ellipse([(lx - 11, ly - 11), (lx + 11, ly + 11)], fill=highlight_rgb + (255,), outline=WHITE_RGB + (255,), width=3)

    out_file = _save_under_youtube_limit(canvas.convert("RGB"), Path(output_path))
    size_bytes = out_file.stat().st_size
    if size_bytes >= MAX_YOUTUBE_THUMB_BYTES:
        raise RuntimeError(f"Generated thumbnail {out_file} exceeds YouTube's 2MB limit ({size_bytes} bytes).")

    logger.info(
        "Generated 1280x720 YouTube thumbnail at %s (%.1f KB, category=%s, photo=%s).",
        out_file,
        size_bytes / 1024.0,
        brand_cat,
        has_photo,
    )
    return out_file
