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
  const photoZoom = interpolate(frame, [0, 45], [1.06, 1.18], {
    extrapolateRight: "clamp",
  });

  const words = hook.split(/\s+/).filter(Boolean);

  return (
    <AbsoluteFill
      style={{
        padding: "162px 52px 0 52px",
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
      }}
    >
      {/* Top Stamp + Country Flag Row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          width: "100%",
          marginBottom: 22,
        }}
      >
        <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
          <div
            style={{
              position: "absolute",
              inset: -12,
              borderRadius: 999,
              border: `3px solid ${COLORS.amberBright}`,
              transform: `scale(${0.86 + shockP * 0.5})`,
              opacity: (1 - shockP) * 0.85,
            }}
          />
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 12,
              padding: "12px 26px",
              borderRadius: 999,
              background: `linear-gradient(90deg, ${COLORS.amber}, #F97316)`,
              boxShadow: `0 0 34px ${COLORS.amberGlow}, 0 10px 26px rgba(0,0,0,0.5)`,
              transform: `scale(${stampScale}) rotate(${stampRotate}deg)`,
            }}
          >
            <div
              style={{
                width: 13,
                height: 13,
                borderRadius: "50%",
                background: COLORS.bgNavy,
                transform: `scale(${0.8 + 0.35 * Math.abs(Math.sin(frame / 3))})`,
              }}
            />
            <span
              style={{
                fontFamily: FONTS.display,
                fontWeight: 800,
                fontSize: 25,
                color: COLORS.bgNavy,
                letterSpacing: "0.09em",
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

      {/* Full-Bleed Real News Photo Preview Strip (or Branded Australia Visual) */}
      <div
        style={{
          width: "100%",
          height: 430,
          borderRadius: 32,
          overflow: "hidden",
          position: "relative",
          border: `3px solid ${COLORS.amber}`,
          boxShadow: `0 22px 54px rgba(0,0,0,0.6), 0 0 36px ${COLORS.amberGlow}`,
          marginBottom: 22,
        }}
      >
        {newsPhotoFile ? (
          <Img
            src={staticFile(newsPhotoFile)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "50% 24%",
              transform: `scale(${photoZoom})`,
              filter: "contrast(1.1) saturate(1.1)",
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
            <svg width="380" height="300" viewBox="0 0 430 350">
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
              "linear-gradient(180deg, rgba(7,12,24,0.18) 0%, transparent 45%, rgba(7,12,24,0.72) 100%)",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: 18,
            left: 24,
            padding: "8px 18px",
            borderRadius: 999,
            background: "rgba(9, 15, 30, 0.88)",
            border: `2px solid ${COLORS.tealBright}`,
            fontFamily: FONTS.display,
            fontWeight: 800,
            fontSize: 20,
            color: COLORS.tealBright,
            letterSpacing: "0.08em",
          }}
        >
          UNPACKED IN SECONDS • VIA {source.toUpperCase()}
        </div>
      </div>

      {/* Explosive Zoom-In Hook Headline Card (fills right down to Host Commentary Strip) */}
      <div
        style={{
          width: "100%",
          height: 392,
          padding: "34px 36px",
          borderRadius: 32,
          background:
            "linear-gradient(155deg, rgba(30, 41, 59, 0.94) 0%, rgba(15, 23, 42, 0.97) 100%)",
          border: `3.5px solid ${COLORS.tealBright}`,
          boxShadow: `0 24px 56px rgba(0, 0, 0, 0.6), 0 0 40px ${COLORS.tealGlow}`,
          position: "relative",
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          transform: `scale(${headlineScale})`,
          transformOrigin: "center center",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            width: 170,
            left: shimmerX,
            background:
              "linear-gradient(90deg, transparent, rgba(255,255,255,0.16), transparent)",
            transform: "skewX(-20deg)",
          }}
        />

        <div style={{ display: "flex", alignItems: "stretch", gap: 24, width: "100%" }}>
          <div
            style={{
              width: 12,
              borderRadius: 999,
              background: `linear-gradient(180deg, ${COLORS.amberBright}, ${COLORS.tealBright})`,
              flexShrink: 0,
            }}
          />
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 16px", flex: 1 }}>
            {words.map((word, idx) => {
              const isAccent = idx === 0 || idx === words.length - 1;
              return (
                <span
                  key={idx}
                  style={{
                    fontFamily: FONTS.display,
                    fontWeight: 800,
                    fontSize: words.length > 6 ? 68 : 78,
                    lineHeight: 1.08,
                    color: isAccent ? COLORS.amberBright : COLORS.white,
                    textShadow: isAccent
                      ? `0 0 26px ${COLORS.amberGlow}`
                      : "0 6px 24px rgba(0,0,0,0.5)",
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
