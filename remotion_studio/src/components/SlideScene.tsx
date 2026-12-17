import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, InfographicSlide } from "../types";
import { FlagBadgeStrip } from "./AnimatedFlags";
import { HeroVisualStage } from "./AnimatedStickerLayer";
import { getCanonicalStatValue, MiniDataWidget, TrendPill } from "./VisualStages";

interface SlideSceneProps {
  slide: InfographicSlide;
  slideNumber: number;
  source: string;
  newsPhotoFile?: string;
}

export const SlideScene: React.FC<SlideSceneProps> = ({
  slide,
  slideNumber,
  source,
  newsPhotoFile,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const headerSpring = spring({
    frame,
    fps,
    config: { damping: 12, stiffness: 200 },
  });

  const heroSpring = spring({
    frame: Math.max(0, frame - 2),
    fps,
    config: { damping: 13, stiffness: 170 },
  });

  const cardSpring = spring({
    frame: Math.max(0, frame - 5),
    fps,
    config: { damping: 14, stiffness: 165 },
  });

  const borderAccent =
    slide.visual_type === "alert_badge"
      ? COLORS.coral
      : slide.visual_type === "map_callout"
      ? COLORS.amber
      : COLORS.tealBright;

  const canonicalStat = getCanonicalStatValue(slide.stat_value);
  // When MiniStatGauge renders the canonical stat prominently inside the ring,
  // avoid showing a redundant stat badge on TrendPill so numbers stay clean & consistent.
  const ringDisplaysStat = slide.visual_type === "stat_counter" && Boolean(canonicalStat);

  return (
    <AbsoluteFill
      style={{
        // Strictly honors right 124px safe zone (x=44..956, width=912px) for Shorts/Reels action icons
        padding: "120px 124px 0 44px",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Compact Header Row (y = 120..180): POINT Pill + Single-Line Title + Country Flag */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          height: 60,
          marginBottom: 12,
          transform: `translateY(${interpolate(headerSpring, [0, 1], [-14, 0])}px)`,
          opacity: headerSpring,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12, flex: 1, minWidth: 0 }}>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "6px 15px",
              borderRadius: 999,
              background: "rgba(30, 41, 59, 0.94)",
              border: `2.5px solid ${COLORS.amber}`,
              boxShadow: `0 6px 16px ${COLORS.amberGlow}`,
              flexShrink: 0,
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: COLORS.amberBright }} />
            <span
              style={{
                fontFamily: FONTS.display,
                fontWeight: 800,
                fontSize: 20,
                color: COLORS.amberBright,
                letterSpacing: "0.08em",
              }}
            >
              0{slideNumber}
            </span>
          </div>

          <div
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: slide.title.length > 22 ? 32 : 37,
              lineHeight: 1.05,
              color: COLORS.white,
              textTransform: "uppercase",
              letterSpacing: "0.015em",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              textShadow: "0 4px 14px rgba(0,0,0,0.45)",
            }}
          >
            {slide.title}
          </div>
        </div>

        {slide.countries.length > 0 && (
          <div style={{ flexShrink: 0 }}>
            <FlagBadgeStrip countries={slide.countries.slice(0, 2)} delay={3} />
          </div>
        )}
      </div>

      {/* UPPER FULL-BLEED HERO STAGE (y = 192..676, height = 484px) */}
      <div
        style={{
          width: "100%",
          transform: `scale(${0.97 + heroSpring * 0.03})`,
          opacity: heroSpring,
          flexShrink: 0,
        }}
      >
        <HeroVisualStage
          slide={slide}
          slideNumber={slideNumber}
          source={source}
          newsPhotoFile={newsPhotoFile}
        />
      </div>

      {/* RESERVED 166px SLOT (y = 676..842) FOR DYNAMIC WORD-HIGHLIGHTED CAPTIONS */}

      {/* MIDDLE DENSE 2-COLUMN EDITORIAL DATA CARD (y = 842..1138, height = 296px) */}
      <div
        style={{
          marginTop: 166,
          width: "100%",
          height: 296,
          borderRadius: 26,
          padding: "20px 24px",
          background:
            "linear-gradient(145deg, rgba(30, 41, 59, 0.95) 0%, rgba(15, 23, 42, 0.98) 100%)",
          border: `2.5px solid ${borderAccent}`,
          boxShadow: `0 16px 40px rgba(0, 0, 0, 0.52), 0 0 24px ${borderAccent}26`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 18,
          position: "relative",
          overflow: "hidden",
          transform: `translateY(${interpolate(cardSpring, [0, 1], [22, 0])}px)`,
          opacity: cardSpring,
          flexShrink: 0,
        }}
      >
        {/* Top glowing edge strip */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 28,
            width: 132,
            height: 5,
            borderBottomLeftRadius: 5,
            borderBottomRightRadius: 5,
            background: `linear-gradient(90deg, ${COLORS.amber}, ${borderAccent})`,
          }}
        />

        {/* LEFT COLUMN (~66%): Trend/Stat Pill + Bold Headline + High-Contrast Readable Subtext */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: 11,
          }}
        >
          <TrendPill
            direction={slide.trend_direction}
            statValue={canonicalStat}
            hideStatBadge={ringDisplaysStat}
          />

          <div
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: slide.key_stat_or_point.length > 26 ? 33 : 38,
              lineHeight: 1.12,
              color: COLORS.white,
            }}
          >
            {slide.key_stat_or_point}
          </div>

          <div
            style={{
              fontFamily: FONTS.body,
              fontWeight: 700,
              fontSize: 29,
              lineHeight: 1.28,
              color: "#F1F5F9",
            }}
          >
            {slide.subtext}
          </div>
        </div>

        {/* Subtle vertical divider */}
        <div
          style={{
            width: 2,
            height: "82%",
            background: `linear-gradient(180deg, transparent, ${COLORS.borderSlate}, transparent)`,
            flexShrink: 0,
          }}
        />

        {/* RIGHT COLUMN (~34%): Consistent Animated SVG Mini-Chart / Gauge / Map */}
        <div
          style={{
            width: 268,
            height: 204,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <MiniDataWidget slide={slide} />
        </div>
      </div>
    </AbsoluteFill>
  );
};
