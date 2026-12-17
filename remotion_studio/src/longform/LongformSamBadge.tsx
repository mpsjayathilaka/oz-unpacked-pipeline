import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { CharacterMood, COLORS, FONTS } from "../types";

interface LongformSamBadgeProps {
  mood: CharacterMood;
  note: string;
  isSpeaking: boolean;
}

export const LongformSamBadge: React.FC<LongformSamBadgeProps> = ({
  mood,
  note,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pop = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 12, stiffness: 180 } });
  const bobY = Math.sin(frame / 8) * (isSpeaking ? 3.5 : 1.5);
  const blinkCycle = frame % 96;
  const isBlinking = mood !== "shocked" && blinkCycle >= 91 && blinkCycle <= 94;
  const mouthOpen = isSpeaking ? 0.35 + 0.65 * Math.abs(Math.sin(frame * 0.72)) : 0;

  const accent =
    mood === "shocked"
      ? COLORS.coral
      : mood === "happy"
      ? COLORS.amber
      : mood === "thinking"
      ? COLORS.sky
      : COLORS.tealBright;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 16,
        padding: "10px 18px 10px 12px",
        borderRadius: 22,
        background: "linear-gradient(135deg, rgba(15, 23, 42, 0.94) 0%, rgba(30, 41, 59, 0.88) 100%)",
        border: `2px solid ${accent}88`,
        boxShadow: `0 12px 28px rgba(0,0,0,0.45)`,
        transform: `scale(${0.92 + pop * 0.08})`,
        opacity: pop,
      }}
    >
      <div style={{ width: 92, height: 92, flexShrink: 0, transform: `translateY(${bobY}px)` }}>
        <svg width="92" height="92" viewBox="0 0 268 268" fill="none">
          <circle cx="134" cy="134" r="118" fill="rgba(9,15,30,0.9)" stroke={accent} strokeWidth="7" />
          <clipPath id="lf-sam-clip">
            <circle cx="134" cy="134" r="112" />
          </clipPath>
          <g clipPath="url(#lf-sam-clip)">
            <path d="M46 266 C50 202 82 180 134 180 C186 180 218 202 222 266 Z" fill="#14B8A6" />
            <path d="M108 182 L134 228 L160 182 Z" fill={COLORS.bgNavy} />
            <rect x="120" y="152" width="28" height="36" rx="12" fill="#DCA176" />
            <rect x="86" y="56" width="96" height="108" rx="46" fill="#F2BE96" />
            <path d="M83 100 C80 54 106 38 138 40 C168 41 188 56 185 98 C178 80 168 71 150 70 C132 69 114 78 99 74 Z" fill="#1E293B" />
            {isBlinking ? (
              <g stroke="#0F172A" strokeWidth="5" strokeLinecap="round">
                <path d="M108 108 Q116 112 124 108" />
                <path d="M144 108 Q152 112 160 108" />
              </g>
            ) : (
              <g>
                <circle cx="116" cy="108" r={mood === "shocked" ? 9 : 7} fill="#0F172A" />
                <circle cx="152" cy="108" r={mood === "shocked" ? 9 : 7} fill="#0F172A" />
                <circle cx="118" cy="105" r="2.5" fill={COLORS.white} />
                <circle cx="154" cy="105" r="2.5" fill={COLORS.white} />
              </g>
            )}
            {isSpeaking && mouthOpen > 0.25 ? (
              <path d={`M119 138 Q134 ${141 + mouthOpen * 18} 149 138 Z`} fill="#7F1D1D" stroke="#0F172A" strokeWidth="3" />
            ) : (
              <path d="M120 138 Q134 150 148 138" stroke="#0F172A" strokeWidth="4.5" strokeLinecap="round" />
            )}
          </g>
        </svg>
      </div>

      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ padding: "4px 12px", borderRadius: 999, background: COLORS.white, color: COLORS.bgNavy, fontFamily: FONTS.display, fontWeight: 800, fontSize: 20 }}>
            “{note}”
          </span>
          <span style={{ fontFamily: FONTS.display, fontWeight: 700, fontSize: 14, color: accent, letterSpacing: "0.08em" }}>
            SAM • HOST
          </span>
        </div>

        {/* Mini speaking equalizer */}
        <div style={{ display: "flex", alignItems: "center", gap: 4, height: 22 }}>
          {Array.from({ length: 18 }).map((_, i) => {
            const wave = isSpeaking
              ? 0.25 + 0.75 * Math.abs(Math.sin(frame * 0.42 + i * 0.65))
              : 0.2;
            return (
              <div
                key={i}
                style={{
                  flex: 1,
                  height: Math.max(5, Math.round(wave * 20)),
                  borderRadius: 999,
                  background: i % 2 === 0 ? accent : COLORS.amber,
                  opacity: isSpeaking ? 0.92 : 0.4,
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
