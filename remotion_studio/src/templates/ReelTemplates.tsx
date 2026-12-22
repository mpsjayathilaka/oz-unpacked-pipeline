import React from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  OffthreadVideo,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  BrandCategory,
  CameraMotion,
  COLORS,
  FONTS,
  HOOK_PHOTO_FRAMES,
  InfographicSlide,
  ReelTemplateId,
} from "../types";

export interface CategoryTheme {
  key: BrandCategory;
  label: string;
  badgeBg: string;
  badgeFg: string;
  accent: string;
  accentSoft: string;
}

export function resolveCategoryTheme(rawCategory?: string): CategoryTheme {
  const key = String(rawCategory || "AUSTRALIA").trim().toUpperCase();
  if (key === "BREAKING") {
    return {
      key: "BREAKING",
      label: "BREAKING",
      badgeBg: COLORS.breakingRed,
      badgeFg: "#FFFFFF",
      accent: COLORS.breakingRed,
      accentSoft: "rgba(229, 9, 20, 0.28)",
    };
  }
  if (key === "FINANCE") {
    return {
      key: "FINANCE",
      label: "FINANCE",
      badgeBg: COLORS.financeGold,
      badgeFg: COLORS.obsidian,
      accent: COLORS.financeGold,
      accentSoft: "rgba(212, 175, 55, 0.28)",
    };
  }
  if (key === "VISA_LAW") {
    return {
      key: "VISA_LAW",
      label: "VISA & LAW",
      badgeBg: COLORS.visaBlue,
      badgeFg: "#FFFFFF",
      accent: COLORS.visaBlue,
      accentSoft: "rgba(37, 99, 235, 0.26)",
    };
  }
  if (key === "WEATHER") {
    return {
      key: "WEATHER",
      label: "WEATHER",
      badgeBg: COLORS.amber,
      badgeFg: COLORS.obsidian,
      accent: COLORS.amber,
      accentSoft: "rgba(245, 158, 11, 0.28)",
    };
  }
  return {
    key: "AUSTRALIA",
    label: "AUSTRALIA",
    badgeBg: "#334155",
    badgeFg: COLORS.champagne,
    accent: COLORS.teal,
    accentSoft: "rgba(20, 184, 166, 0.26)",
  };
}

function computeCameraTransform(
  motion: CameraMotion,
  progress: number,
  slideIdx: number
): string {
  const p = Math.min(1, Math.max(0, progress));
  // Subtle direction flip on alternate body slides so Tier 3 Ken Burns stays lively
  const flip = slideIdx % 2 === 1 ? -1 : 1;

  switch (motion) {
    case "zoom-out": {
      const scale = interpolate(p, [0, 1], [1.16, 1.02]);
      const tx = interpolate(p, [0, 1], [-1.5 * flip, 1.5 * flip]);
      return `scale(${scale.toFixed(4)}) translate3d(${tx.toFixed(2)}%, 0%, 0)`;
    }
    case "pan-left": {
      const tx = interpolate(p, [0, 1], [3.8 * flip, -3.8 * flip]);
      return `scale(1.13) translate3d(${tx.toFixed(2)}%, 0%, 0)`;
    }
    case "pan-right": {
      const tx = interpolate(p, [0, 1], [-3.8 * flip, 3.8 * flip]);
      return `scale(1.13) translate3d(${tx.toFixed(2)}%, 0%, 0)`;
    }
    case "wipe-up": {
      const scale = interpolate(p, [0, 1], [1.11, 1.04]);
      const ty = interpolate(p, [0, 1], [3.2, -3.0]);
      return `scale(${scale.toFixed(4)}) translate3d(0%, ${ty.toFixed(2)}%, 0)`;
    }
    case "zoom-in":
    default: {
      const scale = interpolate(p, [0, 1], [1.02, 1.15]);
      const tx = interpolate(p, [0, 1], [1.2 * flip, -1.2 * flip]);
      return `scale(${scale.toFixed(4)}) translate3d(${tx.toFixed(2)}%, 0%, 0)`;
    }
  }
}

function parseNumericStat(raw: string): {
  prefix: string;
  target: number;
  decimals: number;
  suffix: string;
} | null {
  const clean = String(raw || "").trim();
  const match = clean.match(/^([^0-9-]*)(-?\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!match) return null;
  const numStr = match[2].replace(/,/g, "");
  const parsed = Number(numStr);
  if (!Number.isFinite(parsed)) return null;
  const decPart = numStr.includes(".") ? numStr.split(".")[1].length : 0;
  return {
    prefix: match[1] || "",
    target: parsed,
    decimals: Math.min(decPart, 2),
    suffix: match[3] || "",
  };
}

interface MediaStageProps {
  newsPhotoFile?: string;
  brollFile?: string;
  cameraMotion: CameraMotion;
  slideIndex: number;
  accentColor: string;
  isLightPaper?: boolean;
}

/**
 * Full-bleed media layer honoring our strict 3-tier B-roll contract:
 * - 0 to 4.0s (Hook): ALWAYS shows the real article photo with smooth Ken Burns motion.
 * - After 4.0s (Body): Crossfades smoothly into muted looping B-roll video (Tier 1/2)
 *   if available, or continues dynamic Ken Burns camera motion on the real photo (Tier 3).
 * Zero SOURCE: or PHOTO: text overlays anywhere.
 */
const HeroMediaLayer: React.FC<MediaStageProps> = ({
  newsPhotoFile,
  brollFile,
  cameraMotion,
  slideIndex,
  accentColor,
  isLightPaper = false,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames, fps } = useVideoConfig();

  const overallProgress = frame / Math.max(1, durationInFrames - 1);
  const photoTransform = computeCameraTransform(cameraMotion, overallProgress, slideIndex);

  const hasPhoto = Boolean(newsPhotoFile);
  const hasBroll = Boolean(brollFile);

  // Smooth 0.5s crossfade from 0-4s Hook Article Photo into Body B-Roll video
  const brollOpacity = hasBroll
    ? interpolate(frame, [HOOK_PHOTO_FRAMES - 6, HOOK_PHOTO_FRAMES + 10], [0, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 0;

  const brollTransform = computeCameraTransform(
    cameraMotion === "zoom-in" ? "pan-right" : "zoom-in",
    Math.max(0, (frame - HOOK_PHOTO_FRAMES) / Math.max(1, durationInFrames - HOOK_PHOTO_FRAMES)),
    slideIndex
  );

  // Living kinetic architectural backdrop when no photo/video is present (editorial_typographic)
  const driftX = (frame * 0.4) % 64;
  const driftY = (frame * 0.25) % 64;
  const fallbackBg = isLightPaper
    ? `radial-gradient(circle at 80% 18%, ${accentColor}30 0%, transparent 50%), linear-gradient(155deg, #1E293B 0%, #0F172A 100%)`
    : `radial-gradient(circle at 22% 20%, ${accentColor}44 0%, transparent 54%), radial-gradient(circle at 84% 76%, ${COLORS.amber}24 0%, transparent 50%), linear-gradient(160deg, #0E1525 0%, ${COLORS.obsidian} 75%)`;

  return (
    <AbsoluteFill style={{ overflow: "hidden", background: fallbackBg }}>
      {/* Editorial Typographic Living Grid + Kinetic Accent Bars when no media is available */}
      {!hasPhoto && !hasBroll && (
        <>
          <AbsoluteFill
            style={{
              backgroundImage: `linear-gradient(rgba(148,163,184,0.085) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.085) 1px, transparent 1px)`,
              backgroundSize: "64px 64px",
              backgroundPosition: `${driftX}px ${driftY}px`,
            }}
          />
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: 10,
              background: accentColor,
              opacity: 0.9,
            }}
          />
        </>
      )}

      {/* 0-4s Authentic Article Photo (and Tier 3 full-duration Ken Burns fallback) */}
      {hasPhoto && (
        <AbsoluteFill style={{ opacity: hasBroll ? 1 - brollOpacity * 0.92 : 1 }}>
          <Img
            src={staticFile(newsPhotoFile!)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "center",
              transform: photoTransform,
            }}
          />
        </AbsoluteFill>
      )}

      {/* Body B-Roll Video (exact-duration gated clip, ZERO hardcoded 10s filler loop) */}
      {hasBroll && frame >= HOOK_PHOTO_FRAMES - 10 && (
        <AbsoluteFill style={{ opacity: brollOpacity }}>
          <OffthreadVideo
            src={staticFile(brollFile!)}
            muted
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "center",
              transform: brollTransform,
            }}
          />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

interface TopBrandHeaderProps {
  categoryTheme: CategoryTheme;
  isLight: boolean;
  stepLabel: string;
}

/** Minimal top header: OZ UNPACKED brand pill + Category-colored pill. Zero SOURCE/PHOTO credits. */
const TopBrandHeader: React.FC<TopBrandHeaderProps> = ({
  categoryTheme,
  isLight,
  stepLabel,
}) => {
  const frame = useCurrentFrame();
  const pulse = 0.85 + 0.22 * Math.sin(frame / 6);

  return (
    <div
      style={{
        position: "absolute",
        top: 56,
        left: 44,
        right: 120, // Safe of top-right UI icons
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        zIndex: 42,
        pointerEvents: "none",
      }}
    >
      {/* Left: OZ UNPACKED pill */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "10px 22px",
          borderRadius: 999,
          background: isLight ? "#FFFFFF" : "rgba(7, 7, 9, 0.88)",
          border: isLight
            ? `2.5px solid ${COLORS.inkBlack}`
            : `2px solid ${categoryTheme.accent}`,
          boxShadow: isLight
            ? "4px 4px 0px rgba(15, 23, 42, 0.9)"
            : "0 10px 24px rgba(0, 0, 0, 0.45)",
        }}
      >
        <div
          style={{
            width: 11,
            height: 11,
            borderRadius: "50%",
            background: categoryTheme.accent,
            transform: `scale(${pulse})`,
          }}
        />
        <span
          style={{
            fontFamily: FONTS.display,
            fontWeight: 800,
            fontSize: 23,
            color: isLight ? COLORS.inkBlack : COLORS.white,
            letterSpacing: "0.06em",
          }}
        >
          OZ UNPACKED
        </span>
      </div>

      {/* Right: Category-colored pill + compact scene counter */}
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div
          style={{
            padding: "10px 20px",
            borderRadius: 999,
            background: categoryTheme.badgeBg,
            border: isLight ? `2.5px solid ${COLORS.inkBlack}` : "none",
            boxShadow: isLight
              ? "4px 4px 0px rgba(15, 23, 42, 0.9)"
              : "0 8px 22px rgba(0, 0, 0, 0.4)",
          }}
        >
          <span
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: 21,
              color: categoryTheme.badgeFg,
              letterSpacing: "0.07em",
            }}
          >
            {categoryTheme.label}
          </span>
        </div>

        <div
          style={{
            padding: "9px 14px",
            borderRadius: 999,
            background: isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(7, 7, 9, 0.72)",
            border: isLight
              ? "1.5px solid rgba(15, 23, 42, 0.25)"
              : "1.5px solid rgba(248, 250, 252, 0.18)",
          }}
        >
          <span
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: 18,
              color: isLight ? COLORS.inkBlack : COLORS.champagne,
              letterSpacing: "0.05em",
            }}
          >
            {stepLabel}
          </span>
        </div>
      </div>
    </div>
  );
};

interface BottomKeyCardProps {
  templateId: ReelTemplateId;
  categoryTheme: CategoryTheme;
  isHook: boolean;
  isTakeaway: boolean;
  slideIndex: number;
  totalSlides: number;
  eyebrow: string;
  headline: string;
  bodyText: string;
  statValue?: string;
  progressPct: number;
}

/**
 * Compact Key Fact / Takeaway Card + Slim Progress Bar tucked cleanly above Reels/Shorts UI.
 * Adapts visually to all 4 templates with zero empty bottom gap.
 */
const BottomKeyFactAndProgress: React.FC<BottomKeyCardProps> = ({
  templateId,
  categoryTheme,
  eyebrow,
  headline,
  bodyText,
  statValue,
  progressPct,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cardSpring = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 180, mass: 0.7 },
  });

  const isLight = templateId === "paper_collage";
  const accent =
    templateId === "finance_data"
      ? COLORS.financeGold
      : templateId === "paper_collage"
      ? COLORS.visaBlue
      : templateId === "modern_split"
      ? COLORS.tealBright
      : categoryTheme.accent;

  const cardBg = isLight
    ? "#FFFFFF"
    : templateId === "finance_data"
    ? "rgba(7, 7, 9, 0.90)"
    : templateId === "modern_split"
    ? "rgba(18, 24, 38, 0.94)"
    : "rgba(7, 7, 9, 0.88)";

  const cardBorder = isLight
    ? `3px solid ${COLORS.inkBlack}`
    : templateId === "finance_data"
    ? "2px solid rgba(212, 175, 55, 0.58)"
    : `1.5px solid rgba(248, 250, 252, 0.16)`;

  const cardShadow = isLight
    ? "8px 8px 0px rgba(15, 23, 42, 0.92)"
    : "0 18px 44px rgba(0, 0, 0, 0.55)";

  return (
    <div
      style={{
        position: "absolute",
        left: 44,
        right: 132, // Strictly clears right-side Reels/Shorts action icons
        top: 1336,
        zIndex: 35,
        pointerEvents: "none",
      }}
    >
      {/* Compact Key Fact / Takeaway Card */}
      <div
        style={{
          position: "relative",
          borderRadius: isLight ? 18 : 24,
          background: cardBg,
          border: cardBorder,
          boxShadow: cardShadow,
          padding: "22px 26px 24px 32px",
          overflow: "hidden",
          transform: `translateY(${(1 - cardSpring) * 14}px)`,
          opacity: 0.3 + cardSpring * 0.7,
        }}
      >
        {/* Left category accent rail */}
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: 8,
            background: accent,
          }}
        />

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                marginBottom: 8,
              }}
            >
              <span
                style={{
                  fontFamily: FONTS.display,
                  fontWeight: 800,
                  fontSize: 18,
                  letterSpacing: "0.1em",
                  color: isLight ? COLORS.visaBlue : accent,
                  textTransform: "uppercase",
                }}
              >
                {eyebrow}
              </span>
            </div>

            <div
              style={{
                fontFamily: FONTS.display,
                fontWeight: 800,
                fontSize: 34,
                lineHeight: 1.12,
                color: isLight ? COLORS.inkBlack : COLORS.white,
                marginBottom: 8,
              }}
            >
              {headline}
            </div>

            <div
              style={{
                fontFamily: FONTS.body,
                fontWeight: 600,
                fontSize: 25,
                lineHeight: 1.28,
                color: isLight ? "#334155" : "#CBD5E1",
              }}
            >
              {bodyText}
            </div>
          </div>

          {statValue && statValue.trim().length > 0 && (
            <div
              style={{
                flexShrink: 0,
                padding: "14px 20px",
                borderRadius: 16,
                background: isLight
                  ? COLORS.visaBlue
                  : templateId === "finance_data"
                  ? "rgba(212, 175, 55, 0.16)"
                  : "rgba(255, 255, 255, 0.08)",
                border: isLight
                  ? `2px solid ${COLORS.inkBlack}`
                  : `2px solid ${accent}`,
                textAlign: "center",
                minWidth: 150,
              }}
            >
              <div
                style={{
                  fontFamily: FONTS.display,
                  fontWeight: 800,
                  fontSize: statValue.length > 7 ? 32 : 40,
                  lineHeight: 1.05,
                  color: isLight ? "#FFFFFF" : accent,
                }}
              >
                {statValue}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Slim Bottom Progress Bar (sits right under the card, ~290px above bottom edge) */}
      <div
        style={{
          marginTop: 18,
          height: 8,
          borderRadius: 999,
          background: isLight
            ? "rgba(15, 23, 42, 0.16)"
            : "rgba(248, 250, 252, 0.18)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${Math.min(100, Math.max(2, progressPct))}%`,
            height: "100%",
            borderRadius: 999,
            background:
              templateId === "finance_data"
                ? `linear-gradient(90deg, ${COLORS.financeGold} 0%, ${COLORS.financeGoldBright} 100%)`
                : templateId === "paper_collage"
                ? COLORS.visaBlue
                : templateId === "modern_split"
                ? `linear-gradient(90deg, ${COLORS.tealBright} 0%, ${COLORS.champagne} 100%)`
                : `linear-gradient(90deg, ${categoryTheme.accent} 0%, ${COLORS.amberBright} 100%)`,
          }}
        />
      </div>
    </div>
  );
};

interface FinanceDataOverlayProps {
  slide: InfographicSlide;
  slideLocalFrame: number;
}

/** Finance Data Template animated number counter + rising/falling gold bars widget. */
const FinanceDataWidget: React.FC<FinanceDataOverlayProps> = ({
  slide,
  slideLocalFrame,
}) => {
  const { fps } = useVideoConfig();
  const enter = spring({
    frame: Math.max(0, slideLocalFrame),
    fps,
    config: { damping: 14, stiffness: 130, mass: 0.8 },
  });

  const parsed = parseNumericStat(slide.stat_value || "");
  const formattedStat = parsed
    ? `${parsed.prefix}${(parsed.target * enter).toLocaleString("en-AU", {
        minimumFractionDigits: parsed.decimals,
        maximumFractionDigits: parsed.decimals,
      })}${parsed.suffix}`
    : "";

  const baseBars =
    slide.trend_direction === "down"
      ? [0.92, 0.78, 0.62, 0.45, 0.3]
      : slide.trend_direction === "neutral"
      ? [0.48, 0.64, 0.56, 0.72, 0.68]
      : [0.28, 0.44, 0.62, 0.79, 0.96];

  return (
    <div
      style={{
        position: "absolute",
        left: 44,
        right: 132,
        top: 912, // Positioned cleanly below subject faces and right above lower-third captions (y=1152)
        padding: "22px 28px",
        borderRadius: 24,
        background: "rgba(7, 7, 9, 0.88)",
        border: `2px solid rgba(212, 175, 55, 0.65)`,
        boxShadow: "0 20px 50px rgba(0, 0, 0, 0.65), 0 0 30px rgba(212, 175, 55, 0.16)",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 24,
        transform: `translateY(${(1 - enter) * 24}px) scale(${0.96 + enter * 0.04})`,
        opacity: enter,
        zIndex: 30,
      }}
    >
      <div style={{ flex: 1 }}>
        <div
          style={{
            fontFamily: FONTS.display,
            fontWeight: 700,
            fontSize: 18,
            letterSpacing: "0.14em",
            color: COLORS.financeGoldBright,
            textTransform: "uppercase",
            marginBottom: 6,
          }}
        >
          {slide.title}
        </div>
        <div
          style={{
            fontFamily: FONTS.display,
            fontWeight: 800,
            fontSize: formattedStat ? (formattedStat.length > 8 ? 58 : 74) : 40,
            lineHeight: 1.02,
            color: formattedStat ? COLORS.financeGold : COLORS.white,
          }}
        >
          {formattedStat || slide.key_stat_or_point}
        </div>
        {formattedStat && (
          <div
            style={{
              marginTop: 6,
              fontFamily: FONTS.body,
              fontWeight: 700,
              fontSize: 22,
              color: COLORS.champagne,
            }}
          >
            {slide.key_stat_or_point}
          </div>
        )}
      </div>

      {/* Animated Gold Bar Reveal */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          gap: 11,
          height: 122,
          padding: "10px 14px",
          borderRadius: 16,
          background: "rgba(212, 175, 55, 0.08)",
          border: "1px solid rgba(212, 175, 55, 0.30)",
        }}
      >
        {baseBars.map((ratio, idx) => {
          const barSpring = spring({
            frame: Math.max(0, slideLocalFrame - idx * 3),
            fps,
            config: { damping: 13, stiffness: 150 },
          });
          const hPx = Math.max(16, Math.round(ratio * 96 * barSpring));
          const isLast = idx === baseBars.length - 1;
          return (
            <div
              key={idx}
              style={{
                width: 22,
                height: hPx,
                borderRadius: 6,
                background: isLast
                  ? `linear-gradient(180deg, ${COLORS.financeGoldBright}, ${COLORS.financeGold})`
                  : "rgba(212, 175, 55, 0.45)",
                boxShadow: isLast ? "0 0 16px rgba(212, 175, 55, 0.5)" : "none",
              }}
            />
          );
        })}
      </div>
    </div>
  );
};

interface TemplateOutroProps {
  templateId: ReelTemplateId;
  categoryTheme: CategoryTheme;
  ctaQuestion: string;
}

const TemplateOutroOverlay: React.FC<TemplateOutroProps> = ({
  templateId,
  categoryTheme,
  ctaQuestion,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 180, mass: 0.7 },
  });

  const isLight = templateId === "paper_collage";
  const accent =
    templateId === "finance_data"
      ? COLORS.financeGold
      : templateId === "paper_collage"
      ? COLORS.visaBlue
      : templateId === "modern_split"
      ? COLORS.tealBright
      : categoryTheme.accent;

  return (
    <AbsoluteFill
      style={{
        background: isLight
          ? "rgba(244, 241, 234, 0.96)"
          : "rgba(7, 7, 9, 0.92)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "0 72px 180px 72px",
        zIndex: 45,
      }}
    >
      <div
        style={{
          transform: `scale(${0.86 + pop * 0.14})`,
          opacity: pop,
          textAlign: "center",
          maxWidth: 900,
        }}
      >
        <div
          style={{
            display: "inline-block",
            padding: "12px 26px",
            borderRadius: 999,
            background: accent,
            color:
              templateId === "finance_data" || templateId === "modern_split"
                ? COLORS.obsidian
                : "#FFFFFF",
            fontFamily: FONTS.display,
            fontWeight: 800,
            fontSize: 24,
            letterSpacing: "0.1em",
            marginBottom: 34,
          }}
        >
          YOUR SAY AUSTRALIA
        </div>

        <div
          style={{
            fontFamily: FONTS.display,
            fontWeight: 800,
            fontSize: 66,
            lineHeight: 1.12,
            color: isLight ? COLORS.inkBlack : COLORS.white,
            marginBottom: 40,
          }}
        >
          {ctaQuestion}
        </div>

        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 14,
            padding: "18px 34px",
            borderRadius: 999,
            background: isLight ? "#FFFFFF" : "rgba(255, 255, 255, 0.08)",
            border: isLight ? `3px solid ${COLORS.inkBlack}` : `2px solid ${accent}`,
            boxShadow: isLight ? "6px 6px 0px #0F172A" : "none",
          }}
        >
          <span
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: 28,
              color: isLight ? COLORS.inkBlack : COLORS.champagne,
              letterSpacing: "0.04em",
            }}
          >
            Follow @OzUnpacked for daily updates
          </span>
        </div>
      </div>
    </AbsoluteFill>
  );
};

export interface ReelTemplateViewProps {
  templateId: ReelTemplateId;
  cameraMotion: CameraMotion;
  categoryTheme: CategoryTheme;
  hook: string;
  keyTakeaway: string;
  ctaQuestion: string;
  slides: InfographicSlide[];
  activeSlideIndex: number;
  slideLocalFrame: number;
  isHookPhase: boolean;
  isOutroPhase: boolean;
  newsPhotoFile?: string;
  brollFile?: string;
  progressPct: number;
}

export const ReelTemplateStage: React.FC<ReelTemplateViewProps> = ({
  templateId,
  cameraMotion,
  categoryTheme,
  hook,
  keyTakeaway,
  ctaQuestion,
  slides,
  activeSlideIndex,
  slideLocalFrame,
  isHookPhase,
  isOutroPhase,
  newsPhotoFile,
  brollFile,
  progressPct,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const totalSlides = Math.max(1, slides.length);
  const clampedIdx = Math.min(totalSlides - 1, Math.max(0, activeSlideIndex));
  const activeSlide = slides[clampedIdx] || {
    title: "Australia Briefing",
    key_stat_or_point: hook,
    subtext: keyTakeaway || hook,
    visual_type: "alert_badge" as const,
    trend_direction: "neutral" as const,
    stat_value: "",
    countries: ["AU"],
    icon_keyword: "news" as const,
    character_mood: "explaining" as const,
  };

  const isFinalSlide = clampedIdx === totalSlides - 1;
  const cardEyebrow = isHookPhase
    ? "TOP STORY"
    : isFinalSlide
    ? "KEY TAKEAWAY"
    : `KEY FACT 0${clampedIdx + 1} / 0${totalSlides}`;
  const cardHeadline = isHookPhase
    ? activeSlide.title || hook
    : activeSlide.key_stat_or_point || activeSlide.title;
  const cardBody =
    isFinalSlide && keyTakeaway ? keyTakeaway : activeSlide.subtext || keyTakeaway || hook;

  const hookSlam = spring({
    frame,
    fps,
    config: { damping: 12, stiffness: 230, mass: 0.65 },
  });

  const slideReveal = spring({
    frame: Math.max(0, slideLocalFrame),
    fps,
    config: { damping: 14, stiffness: 190, mass: 0.6 },
  });

  const sweepX = interpolate(frame % 120, [0, 120], [-420, 1320]);
  const stepLabel = isOutroPhase
    ? "END"
    : `${String(clampedIdx + 1).padStart(2, "0")}/${String(totalSlides).padStart(2, "0")}`;

  // =========================================================================
  // TEMPLATE 3: PAPER COLLAGE (Light Editorial Grid + Torn/Slanted Photo)
  // =========================================================================
  if (templateId === "paper_collage") {
    const tiltDeg = interpolate(frame, [0, 900], [-1.7, 1.3], {
      extrapolateRight: "clamp",
    });
    const markerWidthPct = Math.min(100, slideReveal * 100);

    return (
      <AbsoluteFill style={{ backgroundColor: COLORS.paperLight }}>
        {/* Architectural paper grid */}
        <AbsoluteFill
          style={{
            backgroundImage:
              "linear-gradient(rgba(15, 23, 42, 0.065) 1px, transparent 1px), linear-gradient(90deg, rgba(15, 23, 42, 0.065) 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />
        {/* Subtle warm archival paper vignette */}
        <AbsoluteFill
          style={{
            background:
              "radial-gradient(circle at 50% 42%, transparent 45%, rgba(180, 168, 145, 0.28) 100%)",
          }}
        />

        {/* Slanted Editorial Paper-Cut Photo / B-Roll Frame */}
        <div
          style={{
            position: "absolute",
            top: 150,
            left: 52,
            right: 128,
            height: 785,
            transform: `rotate(${tiltDeg.toFixed(2)}deg) scale(${0.94 + hookSlam * 0.06})`,
            background: "#FFFFFF",
            padding: "16px 16px 34px 16px",
            border: `3.5px solid ${COLORS.inkBlack}`,
            boxShadow: "14px 16px 0px rgba(15, 23, 42, 0.90)",
            borderRadius: 6,
            zIndex: 15,
          }}
        >
          {/* Masking tape corner accent */}
          <div
            style={{
              position: "absolute",
              top: -18,
              left: "42%",
              width: 150,
              height: 36,
              background: "rgba(253, 224, 71, 0.78)",
              border: "1.5px solid rgba(15, 23, 42, 0.25)",
              transform: "rotate(-2.5deg)",
              zIndex: 25,
            }}
          />

          <div
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              overflow: "hidden",
              border: `2px solid ${COLORS.inkBlack}`,
            }}
          >
            <HeroMediaLayer
              newsPhotoFile={newsPhotoFile}
              brollFile={brollFile}
              cameraMotion={cameraMotion}
              slideIndex={clampedIdx}
              accentColor={COLORS.visaBlue}
              isLightPaper
            />
          </div>

          {/* Torn-paper SVG bottom edge illusion */}
          <svg
            width="100%"
            height="18"
            viewBox="0 0 900 18"
            preserveAspectRatio="none"
            style={{
              position: "absolute",
              left: 0,
              bottom: -14,
              width: "100%",
              height: 18,
            }}
          >
            <polygon
              points="0,0 900,0 900,8 860,15 820,6 775,16 730,7 685,15 640,6 595,15 550,7 505,16 460,6 415,15 370,7 325,16 280,6 235,15 190,7 145,16 100,6 55,15 15,7 0,12"
              fill="#FFFFFF"
            />
          </svg>
        </div>

        {/* High-Contrast Ink Editorial Kinetic Headline with Highlighter Swipe */}
        <div
          style={{
            position: "absolute",
            top: 985,
            left: 48,
            right: 132,
            zIndex: 28,
            transform: `translateY(${(1 - slideReveal) * 18}px)`,
            opacity: slideReveal,
          }}
        >
          <div style={{ position: "relative", display: "inline-block" }}>
            <div
              style={{
                position: "absolute",
                left: -8,
                bottom: 4,
                height: 28,
                width: `${markerWidthPct}%`,
                background: "rgba(253, 224, 71, 0.85)",
                borderRadius: 4,
                zIndex: -1,
              }}
            />
            <div
              style={{
                fontFamily: FONTS.display,
                fontWeight: 800,
                fontSize: 54,
                lineHeight: 1.06,
                color: COLORS.inkBlack,
                letterSpacing: "-0.02em",
              }}
            >
              {isHookPhase ? hook : activeSlide.title}
            </div>
          </div>
        </div>

        <TopBrandHeader categoryTheme={categoryTheme} isLight stepLabel={stepLabel} />

        {!isOutroPhase && (
          <BottomKeyFactAndProgress
            templateId={templateId}
            categoryTheme={categoryTheme}
            isHook={isHookPhase}
            isTakeaway={isFinalSlide}
            slideIndex={clampedIdx}
            totalSlides={totalSlides}
            eyebrow={cardEyebrow}
            headline={cardHeadline}
            bodyText={cardBody}
            statValue={activeSlide.stat_value}
            progressPct={progressPct}
          />
        )}

        {isOutroPhase && (
          <TemplateOutroOverlay
            templateId={templateId}
            categoryTheme={categoryTheme}
            ctaQuestion={ctaQuestion}
          />
        )}
      </AbsoluteFill>
    );
  }

  // =========================================================================
  // TEMPLATE 4: MODERN SPLIT (Clean 56/44 Split-Frame Motion + Minimal Lower Deck)
  // =========================================================================
  if (templateId === "modern_split") {
    return (
      <AbsoluteFill style={{ backgroundColor: "#090D16" }}>
        {/* Top 56% Full-Bleed Split Media Viewport */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 1065,
            overflow: "hidden",
          }}
        >
          <HeroMediaLayer
            newsPhotoFile={newsPhotoFile}
            brollFile={brollFile}
            cameraMotion={cameraMotion}
            slideIndex={clampedIdx}
            accentColor={COLORS.teal}
          />
          {/* Clean top & bottom scrim inside media frame */}
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(9,13,22,0.68) 0%, rgba(9,13,22,0.08) 26%, rgba(9,13,22,0.12) 68%, rgba(9,13,22,0.98) 100%)",
            }}
          />
        </div>

        {/* Bottom 44% Deep Editorial Deck with subtle teal ambient glow */}
        <div
          style={{
            position: "absolute",
            top: 1065,
            left: 0,
            right: 0,
            bottom: 0,
            background:
              "radial-gradient(circle at 20% 10%, rgba(20, 184, 166, 0.16) 0%, transparent 55%), linear-gradient(180deg, #090D16 0%, #05070B 100%)",
          }}
        />

        {/* Animated Split Seam Accent Bar */}
        <div
          style={{
            position: "absolute",
            top: 1062,
            left: 0,
            right: 0,
            height: 6,
            background: `linear-gradient(90deg, ${COLORS.tealBright} 0%, ${COLORS.champagne} 55%, transparent 100%)`,
            zIndex: 25,
          }}
        />

        {/* Crisp Overlapping Editorial Headline resting cleanly above the split seam */}
        <div
          style={{
            position: "absolute",
            top: 845,
            left: 44,
            right: 132,
            zIndex: 30,
            transform: `translateY(${(1 - slideReveal) * 20}px)`,
            opacity: slideReveal,
          }}
        >
          <div
            style={{
              display: "inline-block",
              padding: "8px 18px",
              borderRadius: 10,
              background: COLORS.teal,
              color: COLORS.obsidian,
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: 19,
              letterSpacing: "0.09em",
              marginBottom: 14,
            }}
          >
            {isHookPhase ? "AUSTRALIA BRIEFING" : `POINT 0${clampedIdx + 1}`}
          </div>
          <div
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: 60,
              lineHeight: 1.06,
              color: COLORS.white,
              textShadow: "0 8px 28px rgba(0, 0, 0, 0.85)",
            }}
          >
            {isHookPhase ? hook : activeSlide.title}
          </div>
        </div>

        <TopBrandHeader categoryTheme={categoryTheme} isLight={false} stepLabel={stepLabel} />

        {!isOutroPhase && (
          <BottomKeyFactAndProgress
            templateId={templateId}
            categoryTheme={categoryTheme}
            isHook={isHookPhase}
            isTakeaway={isFinalSlide}
            slideIndex={clampedIdx}
            totalSlides={totalSlides}
            eyebrow={cardEyebrow}
            headline={cardHeadline}
            bodyText={cardBody}
            statValue={activeSlide.stat_value}
            progressPct={progressPct}
          />
        )}

        {isOutroPhase && (
          <TemplateOutroOverlay
            templateId={templateId}
            categoryTheme={categoryTheme}
            ctaQuestion={ctaQuestion}
          />
        )}
      </AbsoluteFill>
    );
  }

  // =========================================================================
  // TEMPLATE 1 (breaking_desk) & TEMPLATE 2 (finance_data):
  // Full-Bleed Dark Obsidian (#070709) Editorial Motion Canvas
  // =========================================================================
  const isFinance = templateId === "finance_data";
  const heroAccent = isFinance ? COLORS.financeGold : categoryTheme.accent;

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidian }}>
      {/* Full-Bleed 1080x1920 Photo (0-4s) -> B-Roll / Ken Burns Body */}
      <HeroMediaLayer
        newsPhotoFile={newsPhotoFile}
        brollFile={brollFile}
        cameraMotion={cameraMotion}
        slideIndex={clampedIdx}
        accentColor={heroAccent}
      />

      {/* Cinematic Obsidian Gradient Overlay protecting top header & lower-third safe zone */}
      <AbsoluteFill
        style={{
          background: isFinance
            ? "linear-gradient(180deg, rgba(7,7,9,0.78) 0%, rgba(7,7,9,0.22) 26%, rgba(7,7,9,0.38) 54%, rgba(7,7,9,0.92) 76%, rgba(7,7,9,0.98) 100%)"
            : "linear-gradient(180deg, rgba(7,7,9,0.82) 0%, rgba(7,7,9,0.24) 24%, rgba(7,7,9,0.34) 54%, rgba(7,7,9,0.92) 75%, rgba(7,7,9,0.98) 100%)",
        }}
      />

      {/* Finance subtle gold coordinate grid OR Breaking Desk animated red/amber accent sweep */}
      {isFinance ? (
        <AbsoluteFill
          style={{
            backgroundImage:
              "linear-gradient(rgba(212, 175, 55, 0.07) 1px, transparent 1px), linear-gradient(90deg, rgba(212, 175, 55, 0.07) 1px, transparent 1px)",
            backgroundSize: "64px 64px",
            pointerEvents: "none",
          }}
        />
      ) : (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: sweepX,
            width: 320,
            height: 1920,
            background: `linear-gradient(90deg, transparent, ${heroAccent}26, transparent)`,
            transform: "skewX(-16deg)",
            pointerEvents: "none",
          }}
        />
      )}

      {/* Top Kinetic Slam Headline Stage */}
      <div
        style={{
          position: "absolute",
          top: 176,
          left: 44,
          right: 132,
          zIndex: 28,
          transform: isHookPhase
            ? `scale(${1.18 - hookSlam * 0.18}) translateY(${(1 - hookSlam) * -18}px)`
            : `translateY(${(1 - slideReveal) * 16}px)`,
          opacity: isHookPhase ? hookSlam : slideReveal,
          transformOrigin: "left center",
        }}
      >
        {/* Accent sweep bar above kinetic headline */}
        <div
          style={{
            width: isHookPhase ? 140 : 96,
            height: 8,
            borderRadius: 999,
            background: heroAccent,
            boxShadow: `0 0 20px ${heroAccent}`,
            marginBottom: 18,
          }}
        />
        <div
          style={{
            fontFamily: FONTS.display,
            fontWeight: 800,
            fontSize: isHookPhase ? 68 : 54,
            lineHeight: 1.05,
            color: COLORS.white,
            textTransform: isFinance ? "none" : "uppercase",
            letterSpacing: isFinance ? "-0.02em" : "0.01em",
            textShadow: "0 10px 30px rgba(0, 0, 0, 0.9)",
          }}
        >
          {isHookPhase ? hook : activeSlide.title}
        </div>
      </div>

      {/* Finance Data Animated Number Counter + Gold Bar Reveal (active after initial hook slam) */}
      {isFinance && !isOutroPhase && (
        <FinanceDataWidget slide={activeSlide} slideLocalFrame={slideLocalFrame} />
      )}

      <TopBrandHeader categoryTheme={categoryTheme} isLight={false} stepLabel={stepLabel} />

      {/* Frameless animated bottom progress line (replaces boxy BottomKeyFactAndProgress card) */}
      <div
        style={{
          position: "absolute",
          left: 48,
          right: 112,
          bottom: 44,
          height: 6,
          borderRadius: 999,
          background: "rgba(255,255,255,0.22)",
          overflow: "hidden",
          zIndex: 40,
        }}
      >
        <div
          style={{
            width: `${progressPct.toFixed(2)}%`,
            height: "100%",
            borderRadius: 999,
            background: heroAccent,
            boxShadow: `0 0 14px ${heroAccent}`,
          }}
        />
      </div>

      {/* Frameless kinetic outro text (replaces boxy TemplateOutroOverlay) */}
      {isOutroPhase && (
        <AbsoluteFill
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "0 72px",
            background: "rgba(6, 11, 23, 0.78)",
            zIndex: 45,
          }}
        >
          <div
            style={{
              fontFamily: FONTS.display,
              fontWeight: 900,
              fontSize: 66,
              lineHeight: 1.08,
              color: "#FFFFFF",
              textAlign: "center",
              textShadow: "0 10px 30px rgba(0,0,0,0.85)",
            }}
          >
            {ctaQuestion}
          </div>
          <div
            style={{
              marginTop: 28,
              width: 180,
              height: 7,
              borderRadius: 999,
              background: heroAccent,
              boxShadow: `0 0 18px ${heroAccent}`,
            }}
          />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
