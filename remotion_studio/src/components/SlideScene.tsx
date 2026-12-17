import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, InfographicSlide } from "../types";
import { FlagBadgeStrip } from "./AnimatedFlags";
import { HeroVisualStage } from "./AnimatedStickerLayer";
import { MiniDataWidget, TrendPill } from "./VisualStages";

interface SlideSceneProps {
  slide: InfographicSlide;
  slideNumber: number;
  newsPhotoFile?: string;
}

export const SlideScene: React.FC<SlideSceneProps> = ({
  slide,
  slideNumber,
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

  return (
    <AbsoluteFill
      style={{
        padding: "156px 52px 0 52px",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Ultra-Tight Header Row: POINT Pill + Single-Line Title + Country Flag */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 14,
          height: 82,
          marginBottom: 14,
          transform: `translateY(${interpolate(headerSpring, [0, 1], [-16, 0])}px)`,
          opacity: headerSpring,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14, flex: 1, minWidth: 0 }}>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 9,
              padding: "8px 18px",
              borderRadius: 999,
              background: "rgba(30, 41, 59, 0.94)",
              border: `2.5px solid ${COLORS.amber}`,
              boxShadow: `0 6px 18px ${COLORS.amberGlow}`,
              flexShrink: 0,
            }}
          >
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: COLORS.amberBright }} />
            <span
              style={{
                fontFamily: FONTS.display,
                fontWeight: 800,
                fontSize: 21,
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
              fontSize: slide.title.length > 22 ? 36 : 42,
              lineHeight: 1.05,
              color: COLORS.white,
              textTransform: "uppercase",
              letterSpacing: "0.015em",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              textShadow: "0 4px 16px rgba(0,0,0,0.45)",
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

      {/* UPPER FULL-BLEED HERO STAGE (~568px tall: Ken Burns News Photo OR Layered Cartoon Scene) */}
      <div
        style={{
          width: "100%",
          transform: `scale(${0.96 + heroSpring * 0.04})`,
          opacity: heroSpring,
          flexShrink: 0,
        }}
      >
        <HeroVisualStage
          slide={slide}
          slideNumber={slideNumber}
          newsPhotoFile={newsPhotoFile}
        />
      </div>

      {/* MIDDLE DENSE 2-COLUMN EDITORIAL DATA CARD (y = ~842..1110, height = 264px) */}
      <div
        style={{
          marginTop: 22,
          width: "100%",
          height: 264,
          borderRadius: 28,
          padding: "20px 26px",
          background:
            "linear-gradient(145deg, rgba(30, 41, 59, 0.94) 0%, rgba(15, 23, 42, 0.97) 100%)",
          border: `2.5px solid ${borderAccent}`,
          boxShadow: `0 18px 44px rgba(0, 0, 0, 0.52), 0 0 26px ${borderAccent}28`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 22,
          position: "relative",
          overflow: "hidden",
          transform: `translateY(${interpolate(cardSpring, [0, 1], [26, 0])}px)`,
          opacity: cardSpring,
          flexShrink: 0,
        }}
      >
        {/* Top glowing edge strip */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 34,
            width: 140,
            height: 5,
            borderBottomLeftRadius: 5,
            borderBottomRightRadius: 5,
            background: `linear-gradient(90deg, ${COLORS.amber}, ${borderAccent})`,
          }}
        />

        {/* LEFT COLUMN (~64%): Badge/Stat + Bold Headline + Crisp Subtext */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: 12,
          }}
        >
          <TrendPill direction={slide.trend_direction} statValue={slide.stat_value} />

          <div
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: slide.key_stat_or_point.length > 26 ? 34 : 40,
              lineHeight: 1.12,
              color: COLORS.white,
            }}
          >
            {slide.key_stat_or_point}
          </div>

          <div
            style={{
              fontFamily: FONTS.body,
              fontWeight: 600,
              fontSize: 25,
              lineHeight: 1.28,
              color: "#CBD5E1",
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

        {/* RIGHT COLUMN (~36%): Lively Animated SVG Mini-Chart / Gauge / Map */}
        <div
          style={{
            width: 312,
            height: 214,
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
