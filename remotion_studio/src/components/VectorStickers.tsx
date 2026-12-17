import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, IconKeyword } from "../types";

interface VectorStickerProps {
  keyword: IconKeyword;
  size?: number;
  delay?: number;
  accentColor?: string;
}

const renderIconGlyph = (keyword: IconKeyword, accent: string) => {
  switch (keyword) {
    case "money":
      return (
        <g>
          <rect
            x="14"
            y="24"
            width="52"
            height="32"
            rx="7"
            fill={COLORS.teal}
            stroke={COLORS.white}
            strokeWidth="3"
          />
          <circle cx="40" cy="40" r="10" fill={COLORS.bgNavy} stroke={COLORS.amber} strokeWidth="3" />
          <text
            x="40"
            y="45"
            textAnchor="middle"
            fill={COLORS.amber}
            fontSize="16"
            fontWeight="800"
            fontFamily="sans-serif"
          >
            $
          </text>
          <circle cx="22" cy="40" r="2.5" fill={COLORS.white} />
          <circle cx="58" cy="40" r="2.5" fill={COLORS.white} />
        </g>
      );
    case "house":
      return (
        <g>
          <path
            d="M14 40 L40 16 L66 40"
            fill="none"
            stroke={COLORS.amber}
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M22 36 V62 H58 V36"
            fill={COLORS.surfaceSlate}
            stroke={COLORS.tealBright}
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <rect x="34" y="45" width="12" height="17" rx="2" fill={COLORS.amber} />
          <rect x="27" y="42" width="6" height="6" rx="1" fill={COLORS.sky} />
          <rect x="47" y="42" width="6" height="6" rx="1" fill={COLORS.sky} />
        </g>
      );
    case "police":
      return (
        <g>
          <path
            d="M40 14 L62 23 V41 C62 55 52 63 40 67 C28 63 18 55 18 41 V23 Z"
            fill="#1D4ED8"
            stroke={COLORS.amber}
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <path
            d="M40 25 L43.5 34 L53 34.5 L45.5 40.5 L48 49.5 L40 44.5 L32 49.5 L34.5 40.5 L27 34.5 L36.5 34 Z"
            fill={COLORS.amberBright}
          />
        </g>
      );
    case "plane":
      return (
        <g>
          <path
            d="M64 20 L48 36 L55 58 L48 61 L38 43 L27 50 L28 58 L23 60 L19 49 L10 45 L12 40 L20 41 L28 30 L10 21 L14 15 L36 22 L52 10 C57 8 65 13 64 20 Z"
            fill={COLORS.sky}
            stroke={COLORS.white}
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
        </g>
      );
    case "warning":
      return (
        <g>
          <path
            d="M40 14 L67 62 H13 Z"
            fill={COLORS.amber}
            stroke={COLORS.white}
            strokeWidth="3.2"
            strokeLinejoin="round"
          />
          <rect x="37" y="30" width="6" height="17" rx="3" fill={COLORS.bgNavy} />
          <circle cx="40" cy="54" r="3.6" fill={COLORS.bgNavy} />
        </g>
      );
    case "fuel":
      return (
        <g>
          <rect
            x="18"
            y="18"
            width="30"
            height="46"
            rx="5"
            fill={COLORS.coral}
            stroke={COLORS.white}
            strokeWidth="3"
          />
          <rect x="24" y="25" width="18" height="13" rx="2" fill={COLORS.bgNavy} />
          <path
            d="M48 28 H56 V48 C56 52 62 52 62 47 V30 L56 22"
            fill="none"
            stroke={COLORS.amber}
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="14" y="61" width="38" height="5" rx="2" fill={COLORS.white} />
        </g>
      );
    case "law":
      return (
        <g>
          <line x1="40" y1="18" x2="40" y2="62" stroke={COLORS.amber} strokeWidth="4" strokeLinecap="round" />
          <line x1="18" y1="26" x2="62" y2="26" stroke={COLORS.white} strokeWidth="4" strokeLinecap="round" />
          <path d="M22 26 L14 44 H30 Z" fill="none" stroke={COLORS.tealBright} strokeWidth="3" />
          <path d="M58 26 L50 44 H66 Z" fill="none" stroke={COLORS.tealBright} strokeWidth="3" />
          <rect x="28" y="60" width="24" height="5" rx="2.5" fill={COLORS.amber} />
        </g>
      );
    case "graph":
      return (
        <g>
          <rect x="16" y="44" width="10" height="18" rx="3" fill={COLORS.teal} />
          <rect x="31" y="34" width="10" height="28" rx="3" fill={COLORS.sky} />
          <rect x="46" y="24" width="10" height="38" rx="3" fill={COLORS.amber} />
          <path
            d="M16 34 L34 24 L46 28 L63 15"
            fill="none"
            stroke={COLORS.white}
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points="54,15 63,15 63,24"
            fill="none"
            stroke={COLORS.white}
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    case "health":
      return (
        <g>
          <rect
            x="16"
            y="16"
            width="48"
            height="48"
            rx="12"
            fill={COLORS.coral}
            stroke={COLORS.white}
            strokeWidth="3"
          />
          <rect x="35" y="25" width="10" height="30" rx="3" fill={COLORS.white} />
          <rect x="25" y="35" width="30" height="10" rx="3" fill={COLORS.white} />
        </g>
      );
    case "energy":
      return (
        <g>
          <polygon
            points="44,12 20,44 38,44 34,68 60,34 42,34"
            fill={COLORS.amberBright}
            stroke={COLORS.white}
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </g>
      );
    case "globe":
      return (
        <g>
          <circle cx="40" cy="40" r="24" fill="#0E7490" stroke={COLORS.tealBright} strokeWidth="3.5" />
          <ellipse cx="40" cy="40" rx="11" ry="24" fill="none" stroke={COLORS.white} strokeWidth="2.5" opacity="0.85" />
          <line x1="16" y1="40" x2="64" y2="40" stroke={COLORS.white} strokeWidth="2.5" opacity="0.85" />
          <path d="M21 28 Q40 34 59 28" fill="none" stroke={COLORS.white} strokeWidth="2" opacity="0.7" />
          <path d="M21 52 Q40 46 59 52" fill="none" stroke={COLORS.white} strokeWidth="2" opacity="0.7" />
        </g>
      );
    case "news":
    default:
      return (
        <g>
          <rect
            x="16"
            y="18"
            width="48"
            height="44"
            rx="7"
            fill={COLORS.surfaceSlate}
            stroke={accent}
            strokeWidth="3.5"
          />
          <rect x="23" y="26" width="20" height="14" rx="2" fill={COLORS.amber} />
          <line x1="47" y1="29" x2="57" y2="29" stroke={COLORS.white} strokeWidth="3" strokeLinecap="round" />
          <line x1="47" y1="37" x2="57" y2="37" stroke={COLORS.muted} strokeWidth="3" strokeLinecap="round" />
          <line x1="23" y1="48" x2="57" y2="48" stroke={COLORS.tealBright} strokeWidth="3" strokeLinecap="round" />
          <line x1="23" y1="55" x2="49" y2="55" stroke={COLORS.muted} strokeWidth="3" strokeLinecap="round" />
        </g>
      );
  }
};

export const VectorSticker: React.FC<VectorStickerProps> = ({
  keyword,
  size = 120,
  delay = 8,
  accentColor = COLORS.teal,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pop = spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: { damping: 9, stiffness: 185, mass: 0.7 },
  });

  const rotate = interpolate(pop, [0, 1], [-18, 0]);
  const floatY = Math.sin((frame + delay * 3) / 14) * 5;
  const pulse = 1 + Math.sin(frame / 10) * 0.04;

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: `radial-gradient(circle at 30% 30%, rgba(30, 41, 59, 0.96), rgba(15, 23, 42, 0.96))`,
        border: `3px solid ${accentColor}`,
        boxShadow: `0 12px 32px rgba(0, 0, 0, 0.45), 0 0 28px ${accentColor}55`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transform: `translateY(${floatY}px) scale(${pop * pulse}) rotate(${rotate}deg)`,
        opacity: interpolate(pop, [0, 0.3], [0, 1], { extrapolateRight: "clamp" }),
      }}
    >
      <svg width={size * 0.72} height={size * 0.72} viewBox="0 0 80 80">
        {renderIconGlyph(keyword, accentColor)}
      </svg>
    </div>
  );
};
