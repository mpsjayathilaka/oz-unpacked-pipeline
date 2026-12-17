import React from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { COLORS, FONTS } from "../types";
import { FlagBadgeStrip } from "./AnimatedFlags";

interface IntroSceneProps {
  hook: string;
  source: string;
  newsPhotoFile?: string;
  leadCountries?: string[];
}

export const IntroScene: React.FC<IntroSceneProps> = ({
  hook,
  source,
  newsPhotoFile,
  leadCountries = ["AU"],
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Frame-0 Pattern-Interrupt explosive zoom-in on Hook
  const zoomSpring = spring({
    frame,
    fps,
    config: { damping: 12, stiffness: 260, mass: 0.65 },
  });
  const headlineScale = interpolate(zoomSpring, [0, 1], [1.34, 1.0]);

  const stampSpring = spring({
    frame,
    fps,
    config: { damping: 10, stiffness: 280, mass: 0.6 },
  });
  const stampScale = interpolate(stampSpring, [0, 1], [1.85, 1.0]);
  const stampRotate = interpolate(stampSpring, [0, 1], [-5, 0]);
  const shockP = interpolate(frame, [0, 18], [0, 1], { extrapolateRight: "clamp" });
  const shimmerX = interpolate(frame, [6, 38], [-220, 1020], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const photoZoom = interpolate(frame, [0, 45], [1.02, 1.08], {
    extrapolateRight: "clamp",
  });

  const words = hook.split(/\s+/).filter(Boolean);
  const sourceLabel = (source || "AUSTRALIAN NEWS").toUpperCase();

  return (
    <AbsoluteFill
      style={{
        // Matches SlideScene safe zone pixel-for-pixel (left=44, right=124 -> width=912)
        padding: "120px 124px 0 44px",
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
      }}
    >
      {/* Top Stamp + Country Flag Row (y = 120..180) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          width: "100%",
          height: 60,
          marginBottom: 12,
          flexShrink: 0,
        }}
      >
        <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
          <div
            style={{
              position: "absolute",
              inset: -10,
              borderRadius: 999,
              border: `3px solid ${COLORS.amberBright}`,
              transform: `scale(${0.86 + shockP * 0.45})`,
              opacity: (1 - shockP) * 0.85,
            }}
          />
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
              padding: "9px 22px",
              borderRadius: 999,
              background: `linear-gradient(90deg, ${COLORS.amber}, #F97316)`,
              boxShadow: `0 0 30px ${COLORS.amberGlow}, 0 8px 22px rgba(0,0,0,0.48)`,
              transform: `scale(${stampScale}) rotate(${stampRotate}deg)`,
            }}
          >
            <div
              style={{
                width: 11,
                height: 11,
                borderRadius: "50%",
                background: COLORS.bgNavy,
                transform: `scale(${0.8 + 0.35 * Math.abs(Math.sin(frame / 3))})`,
              }}
            />
            <span
              style={{
                fontFamily: FONTS.display,
                fontWeight: 800,
                fontSize: 22,
                color: COLORS.bgNavy,
                letterSpacing: "0.08em",
              }}
            >
              OZ UNPACKED • BREAKING
            </span>
          </div>
        </div>

        {leadCountries.length > 0 && (
          <FlagBadgeStrip countries={leadCountries.slice(0, 2)} delay={1} />
        )}
      </div>

      {/* Full-Bleed Real News Photo Preview (y = 192..676, height = 484px — exact match to SlideScene) */}
      <div
        style={{
          width: "100%",
          height: 484,
          borderRadius: 28,
          overflow: "hidden",
          position: "relative",
          border: `2.5px solid ${COLORS.amber}`,
          boxShadow: `0 18px 46px rgba(0,0,0,0.58), 0 0 32px ${COLORS.amberGlow}`,
          flexShrink: 0,
        }}
      >
        {newsPhotoFile ? (
          <Img
            src={staticFile(newsPhotoFile)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "center",
              transform: `scale(${photoZoom})`,
              transformOrigin: "center center",
              filter: "contrast(1.08) saturate(1.08)",
            }}
          />
        ) : (
          <div
            style={{
              width: "100%",
              height: "100%",
              background: "linear-gradient(135deg, #0E294B 0%, #0F766E 100%)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg width="360" height="280" viewBox="0 0 430 350">
              <path
                d="M188 50 L215 40 L248 56 L262 84 L290 88 L302 52 L318 68 L334 114 L362 152 L372 192 L352 232 L322 260 L292 256 L264 236 L246 218 L216 206 L176 212 L134 230 L96 226 L80 198 L72 152 L96 112 L144 92 L176 74 Z"
                fill="rgba(245, 158, 11, 0.25)"
                stroke={COLORS.amberBright}
                strokeWidth="5"
              />
            </svg>
          </div>
        )}
        <div
          style={{
            position: "absolute",
            inset: 0,
            background:
              "linear-gradient(180deg, rgba(7,12,24,0.16) 0%, transparent 42%, rgba(7,12,24,0.72) 100%)",
          }}
        />
        {/* Subtle Translucent Credit Pill Inside Bottom-Left of Photo Box */}
        <div
          style={{
            position: "absolute",
            bottom: 14,
            left: 16,
            padding: "6px 14px",
            borderRadius: 999,
            background: "rgba(9, 15, 30, 0.74)",
            border: "1px solid rgba(148, 163, 184, 0.34)",
            fontFamily: FONTS.body,
            fontWeight: 600,
            fontSize: 16,
            color: "rgba(226, 232, 240, 0.90)",
            letterSpacing: "0.05em",
          }}
        >
          SOURCE: {sourceLabel}
          {newsPhotoFile ? `  •  PHOTO: ${sourceLabel}` : ""}
        </div>
      </div>

      {/* Explosive Zoom-In Hook Headline Card (y = 842..1138, height = 296px — leaves y=676..842 clear for captions!) */}
      <div
        style={{
          marginTop: 166,
          width: "100%",
          height: 296,
          padding: "26px 32px",
          borderRadius: 28,
          background:
            "linear-gradient(155deg, rgba(30, 41, 59, 0.95) 0%, rgba(15, 23, 42, 0.98) 100%)",
          border: `3px solid ${COLORS.tealBright}`,
          boxShadow: `0 20px 50px rgba(0, 0, 0, 0.6), 0 0 34px ${COLORS.tealGlow}`,
          position: "relative",
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          transform: `scale(${headlineScale})`,
          transformOrigin: "center center",
          flexShrink: 0,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            width: 160,
            left: shimmerX,
            background:
              "linear-gradient(90deg, transparent, rgba(255,255,255,0.16), transparent)",
            transform: "skewX(-20deg)",
          }}
        />

        <div style={{ display: "flex", alignItems: "stretch", gap: 20, width: "100%" }}>
          <div
            style={{
              width: 10,
              borderRadius: 999,
              background: `linear-gradient(180deg, ${COLORS.amberBright}, ${COLORS.tealBright})`,
              flexShrink: 0,
            }}
          />
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", flex: 1 }}>
            {words.map((word, idx) => {
              const isAccent = idx === 0 || idx === words.length - 1;
              return (
                <span
                  key={idx}
                  style={{
                    fontFamily: FONTS.display,
                    fontWeight: 800,
                    fontSize: words.length > 6 ? 56 : 64,
                    lineHeight: 1.08,
                    color: isAccent ? COLORS.amberBright : COLORS.white,
                    textShadow: isAccent
                      ? `0 0 24px ${COLORS.amberGlow}`
                      : "0 6px 20px rgba(0,0,0,0.5)",
                    display: "inline-block",
                  }}
                >
                  {word}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
