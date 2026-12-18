import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { SamPose, ScenePalette, STYLE_GUIDE } from "./types";

interface CompactSamBadgeProps {
  pose: SamPose;
  isSpeaking: boolean;
  palette: ScenePalette;
  size?: number;
}

/**
 * Compact, expressive 2D Sam host badge supporting all 5 storyboard poses:
 * `idle`, `surprised`, `idea`, `happy`, and `pointing`.
 * Designed to integrate naturally beside scene headers/data blocks with zero empty bottom gap.
 */
export const CompactSamBadge: React.FC<CompactSamBadgeProps> = ({
  pose,
  isSpeaking,
  palette,
  size = 116,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pop = spring({
    frame,
    fps,
    config: { damping: 12, stiffness: 210, mass: 0.6 },
  });

  const bobY = Math.sin(frame / 7.5) * (isSpeaking ? 3.5 : 1.8);
  const headTilt =
    pose === "idea"
      ? -7 + Math.sin(frame / 13) * 2
      : pose === "surprised"
      ? Math.sin(frame / 4) * 2.5
      : pose === "pointing"
      ? 4 + Math.sin(frame / 9) * 2
      : Math.sin(frame / 11) * 2;

  const blinkCycle = frame % 92;
  const isBlinking = pose !== "surprised" && blinkCycle >= 87 && blinkCycle <= 90;
  const mouthOpen = isSpeaking ? 0.35 + 0.65 * Math.abs(Math.sin(frame * 0.72)) : 0;
  const sparkPulse = 0.72 + 0.28 * Math.sin(frame / 5);

  const ringBg = palette.isLight ? STYLE_GUIDE.navy : "#070D1B";

  return (
    <div
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        transform: `scale(${0.86 + pop * 0.14}) translateY(${bobY}px)`,
      }}
    >
      <svg width={size} height={size} viewBox="0 0 240 240" fill="none">
        <circle
          cx="120"
          cy="124"
          r="98"
          fill={ringBg}
          stroke={palette.accent}
          strokeWidth="6"
          strokeDasharray={pose === "idea" ? "12 7" : undefined}
        />

        {/* Pose-Specific Accent Sparks */}
        {pose === "surprised" && (
          <g opacity={sparkPulse}>
            <circle cx="198" cy="54" r="22" fill={STYLE_GUIDE.coral} />
            <text
              x="198"
              y="64"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="28"
              fontWeight="800"
              fontFamily={STYLE_GUIDE.fontHeading}
            >
              !
            </text>
          </g>
        )}
        {pose === "idea" && (
          <g opacity={sparkPulse} transform={`translate(0, ${Math.sin(frame / 7) * 3})`}>
            <circle cx="196" cy="50" r="22" fill={STYLE_GUIDE.amber} />
            <circle cx="196" cy="47" r="9" fill="#FFFFFF" />
            <rect x="191" y="57" width="10" height="5" rx="2" fill={STYLE_GUIDE.navy} />
          </g>
        )}
        {pose === "happy" && (
          <g opacity={sparkPulse}>
            <path
              d="M196 34 L200 46 L212 50 L200 54 L196 66 L192 54 L180 50 L192 46 Z"
              fill={STYLE_GUIDE.amber}
            />
            <path
              d="M42 42 L45 50 L53 53 L45 56 L42 64 L39 56 L31 53 L39 50 Z"
              fill={STYLE_GUIDE.mint}
            />
          </g>
        )}

        <clipPath id={`sam-clip-${pose}`}>
          <circle cx="120" cy="124" r="94" />
        </clipPath>

        {/* Bust & Jacket */}
        <g clipPath={`url(#sam-clip-${pose})`}>
          <path
            d="M36 226 C40 168 72 152 120 152 C168 152 200 168 204 226 Z"
            fill={STYLE_GUIDE.mint}
          />
          <path d="M96 154 L120 198 L144 154 Z" fill={STYLE_GUIDE.navy} />
          <rect x="107" y="130" width="26" height="30" rx="11" fill="#DCA176" />
        </g>

        {/* Animated Head */}
        <g transform={`rotate(${headTilt}, 120, 112)`}>
          <circle cx="74" cy="96" r="11" fill="#E3A87D" />
          <circle cx="166" cy="96" r="11" fill="#E3A87D" />
          <rect x="76" y="44" width="88" height="100" rx="42" fill="#F4C29B" />

          {/* Hair */}
          <path
            d="M73 84 C70 42 94 28 124 30 C152 31 170 44 167 82 C160 66 151 58 134 57 C118 56 102 64 88 60 C82 68 78 75 73 84 Z"
            fill="#1E293B"
          />

          {/* Eyebrows */}
          {pose === "surprised" ? (
            <g stroke="#0F172A" strokeWidth="4.6" strokeLinecap="round">
              <path d="M92 73 Q104 63 113 71" fill="none" />
              <path d="M127 71 Q136 63 148 73" fill="none" />
            </g>
          ) : pose === "idea" ? (
            <g stroke="#0F172A" strokeWidth="4.5" strokeLinecap="round">
              <path d="M92 80 L112 78" />
              <path d="M127 72 Q138 66 148 75" fill="none" />
            </g>
          ) : (
            <g stroke="#0F172A" strokeWidth="4.2" strokeLinecap="round">
              <path d="M93 77 Q103 71 112 77" fill="none" />
              <path d="M128 77 Q137 71 147 77" fill="none" />
            </g>
          )}

          {/* Eyes */}
          {isBlinking ? (
            <g stroke="#0F172A" strokeWidth="4" strokeLinecap="round">
              <path d="M96 92 Q103 96 110 92" fill="none" />
              <path d="M130 92 Q137 96 144 92" fill="none" />
            </g>
          ) : pose === "happy" ? (
            <g stroke="#0F172A" strokeWidth="4.2" strokeLinecap="round">
              <path d="M96 94 Q103 85 111 94" fill="none" />
              <path d="M129 94 Q137 85 144 94" fill="none" />
            </g>
          ) : pose === "surprised" ? (
            <g>
              <circle cx="103" cy="92" r="9.5" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2.8" />
              <circle cx="137" cy="92" r="9.5" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2.8" />
              <circle cx="103" cy="92" r="4.2" fill="#0F172A" />
              <circle cx="137" cy="92" r="4.2" fill="#0F172A" />
            </g>
          ) : (
            <g>
              <circle cx="103" cy="92" r="6.5" fill="#0F172A" />
              <circle cx="137" cy="92" r="6.5" fill="#0F172A" />
              <circle cx="105" cy="89.5" r="2.2" fill="#FFFFFF" />
              <circle cx="139" cy="89.5" r="2.2" fill="#FFFFFF" />
            </g>
          )}

          {/* Mouth */}
          {pose === "surprised" ? (
            <ellipse
              cx="120"
              cy="122"
              rx={8 + mouthOpen * 2.5}
              ry={9 + mouthOpen * 3.5}
              fill="#7F1D1D"
              stroke="#0F172A"
              strokeWidth="2.5"
            />
          ) : isSpeaking && mouthOpen > 0.25 ? (
            <path
              d={`M107 118 Q120 ${121 + mouthOpen * 16} 133 118 Q120 116 107 118 Z`}
              fill="#7F1D1D"
              stroke="#0F172A"
              strokeWidth="2.4"
            />
          ) : pose === "happy" ? (
            <path d="M104 117 Q120 133 136 117" stroke="#0F172A" strokeWidth="3.8" strokeLinecap="round" fill="none" />
          ) : (
            <path d="M108 119 Q120 127 132 119" stroke="#0F172A" strokeWidth="3.8" strokeLinecap="round" fill="none" />
          )}
        </g>

        {/* Pointing / Gesture Hand */}
        {pose === "pointing" && (
          <g transform={`translate(${Math.sin(frame / 5) * 4}, 0)`}>
            <rect x="172" y="152" width="38" height="14" rx="7" fill="#F4C29B" stroke="#0F172A" strokeWidth="2.5" />
            <circle cx="176" cy="162" r="14" fill="#F4C29B" stroke="#0F172A" strokeWidth="2.5" />
          </g>
        )}
      </svg>
    </div>
  );
};
