import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS } from "../types";

interface OutroSceneProps {
  ctaQuestion: string;
}

export const OutroScene: React.FC<OutroSceneProps> = ({ ctaQuestion }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const badgeSpring = spring({ frame, fps, config: { damping: 11, stiffness: 220 } });
  const cardSpring = spring({ frame: Math.max(0, frame - 3), fps, config: { damping: 12, stiffness: 180 } });
  const followSpring = spring({ frame: Math.max(0, frame - 10), fps, config: { damping: 10, stiffness: 200 } });
  const shimmerX = interpolate(frame, [12, 50], [-260, 1020], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const pulse = 1 + Math.sin(frame / 5) * 0.035;
  const words = (ctaQuestion || "What do you make of this?").split(/\s+/).filter(Boolean);

  return (
    <AbsoluteFill
      style={{
        padding: "215px 52px 0 52px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      }}
    >
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 14,
          padding: "14px 30px",
          borderRadius: 999,
          background: "rgba(30, 41, 59, 0.94)",
          border: `2.5px solid ${COLORS.tealBright}`,
          boxShadow: `0 10px 30px ${COLORS.tealGlow}`,
          transform: `scale(${badgeSpring})`,
          marginBottom: 34,
        }}
      >
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
          <path d="M4 5C4 3.9 4.9 3 6 3H18C19.1 3 20 3.9 20 5V15C20 16.1 19.1 17 18 17H9L4 21V5Z" fill={COLORS.amber} />
          <circle cx="9" cy="10" r="1.4" fill={COLORS.bgNavy} />
          <circle cx="12" cy="10" r="1.4" fill={COLORS.bgNavy} />
          <circle cx="15" cy="10" r="1.4" fill={COLORS.bgNavy} />
        </svg>
        <span style={{ fontFamily: FONTS.display, fontWeight: 800, fontSize: 26, color: COLORS.tealBright, letterSpacing: "0.1em" }}>
          WEIGH IN BELOW
        </span>
      </div>

      {/* Debate Question Card */}
      <div
        style={{
          width: "100%",
          padding: "64px 40px",
          borderRadius: 36,
          background: "linear-gradient(155deg, rgba(30, 41, 59, 0.94) 0%, rgba(15, 23, 42, 0.97) 100%)",
          border: `3.5px solid ${COLORS.amber}`,
          boxShadow: `0 26px 60px rgba(0, 0, 0, 0.6), 0 0 44px ${COLORS.amberGlow}`,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 28,
          position: "relative",
          overflow: "hidden",
          transform: `scale(${0.88 + cardSpring * 0.12})`,
          opacity: cardSpring,
        }}
      >
        <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 8, background: `linear-gradient(90deg, ${COLORS.tealBright}, ${COLORS.amberBright})` }} />

        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "12px 18px" }}>
          {words.map((word, idx) => {
            const wSpring = spring({ frame: Math.max(0, frame - 4 - idx * 3), fps, config: { damping: 10, stiffness: 220 } });
            const isEmphasis = idx === 0 || idx === words.length - 1;
            return (
              <span
                key={idx}
                style={{
                  fontFamily: FONTS.display,
                  fontWeight: 800,
                  fontSize: 74,
                  lineHeight: 1.1,
                  color: isEmphasis ? COLORS.amberBright : COLORS.white,
                  textShadow: isEmphasis ? `0 0 28px ${COLORS.amberGlow}` : "0 6px 24px rgba(0,0,0,0.5)",
                  transform: `translateY(${interpolate(wSpring, [0, 1], [30, 0])}px) scale(${wSpring})`,
                  opacity: wSpring,
                  display: "inline-block",
                }}
              >
                {word}
              </span>
            );
          })}
        </div>

        <div style={{ fontFamily: FONTS.body, fontWeight: 600, fontSize: 32, color: COLORS.muted, textAlign: "center" }}>
          Drop your take in the comments
        </div>
      </div>

      {/* Follow Pill */}
      <div
        style={{
          marginTop: 40,
          width: "100%",
          padding: "30px 34px",
          borderRadius: 999,
          background: `linear-gradient(90deg, ${COLORS.teal} 0%, #0D9488 100%)`,
          border: `3px solid ${COLORS.white}`,
          boxShadow: `0 18px 44px rgba(0,0,0,0.55), 0 0 34px ${COLORS.tealGlow}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 18,
          position: "relative",
          overflow: "hidden",
          transform: `scale(${followSpring * pulse})`,
          opacity: followSpring,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            width: 140,
            left: shimmerX,
            background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.28), transparent)",
            transform: "skewX(-20deg)",
          }}
        />
        <div
          style={{
            width: 46,
            height: 46,
            borderRadius: "50%",
            background: COLORS.bgNavy,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: COLORS.amberBright,
            fontFamily: FONTS.display,
            fontWeight: 900,
            fontSize: 32,
            flexShrink: 0,
          }}
        >
          +
        </div>
        <span style={{ fontFamily: FONTS.display, fontWeight: 800, fontSize: 34, color: COLORS.white, letterSpacing: "0.02em" }}>
          Follow @OzUnpacked for daily Aus updates
        </span>
      </div>
    </AbsoluteFill>
  );
};
