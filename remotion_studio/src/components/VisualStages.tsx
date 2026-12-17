import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, InfographicSlide, TrendDirection } from "../types";

interface ParsedStat {
  hasNumber: boolean;
  prefix: string;
  target: number;
  decimals: number;
  useCommas: boolean;
  suffix: string;
}

function parseStatValue(raw: string): ParsedStat {
  const trimmed = (raw || "").trim();
  const match = trimmed.match(/^([^0-9-+]*)([-+]?[0-9][0-9,]*(?:\.[0-9]+)?)(.*)$/);
  if (!match) {
    return { hasNumber: false, prefix: "", target: 0, decimals: 0, useCommas: false, suffix: "" };
  }
  const [, prefix, numStr, suffix] = match;
  const useCommas = numStr.includes(",");
  const cleanNum = numStr.replace(/,/g, "");
  const dotIdx = cleanNum.indexOf(".");
  const decimals = dotIdx >= 0 ? cleanNum.length - dotIdx - 1 : 0;
  const target = parseFloat(cleanNum);
  return {
    hasNumber: Number.isFinite(target),
    prefix,
    target: Number.isFinite(target) ? target : 0,
    decimals,
    useCommas,
    suffix,
  };
}

function formatAnimatedNumber(parsed: ParsedStat, progress: number): string {
  const current = parsed.target * progress;
  const fixed = current.toFixed(parsed.decimals);
  if (!parsed.useCommas) return `${parsed.prefix}${fixed}${parsed.suffix}`;
  const parts = fixed.split(".");
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${parsed.prefix}${parts.join(".")}${parsed.suffix}`;
}

export const TrendPill: React.FC<{ direction: TrendDirection; statValue?: string }> = ({
  direction,
  statValue,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 11, stiffness: 200 } });
  const color =
    direction === "up"
      ? COLORS.tealBright
      : direction === "down"
      ? COLORS.coral
      : COLORS.amberBright;
  const sym = direction === "up" ? "▲" : direction === "down" ? "▼" : "●";
  const label =
    direction === "up" ? "RISING" : direction === "down" ? "DROPPING" : "KEY FACT";

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, transform: `scale(${pop})`, transformOrigin: "left center" }}>
      {statValue && (
        <div
          style={{
            padding: "6px 16px",
            borderRadius: 999,
            background: COLORS.amber,
            fontFamily: FONTS.display,
            fontWeight: 800,
            fontSize: 22,
            color: COLORS.bgNavy,
          }}
        >
          {statValue}
        </div>
      )}
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 7,
          padding: "6px 14px",
          borderRadius: 999,
          background: `${color}22`,
          border: `2px solid ${color}`,
        }}
      >
        <span style={{ color, fontSize: 17, fontWeight: 900 }}>{sym}</span>
        <span
          style={{
            fontFamily: FONTS.display,
            fontWeight: 800,
            fontSize: 18,
            color,
            letterSpacing: "0.08em",
          }}
        >
          {label}
        </span>
      </div>
    </div>
  );
};

// 1. Animated Mini Bar + Line Chart (Right Column ~310x215)
const MiniTrendChart: React.FC<{ trend: TrendDirection }> = ({ trend }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const ratios =
    trend === "down"
      ? [0.92, 0.80, 0.65, 0.48, 0.30]
      : trend === "up"
      ? [0.28, 0.42, 0.58, 0.76, 0.95]
      : [0.48, 0.68, 0.54, 0.78, 0.66];

  const lineColor = trend === "down" ? COLORS.coral : COLORS.tealBright;
  const peakColor = trend === "down" ? COLORS.coral : COLORS.amber;

  const w = 304;
  const h = 204;
  const padX = 24;
  const baseY = 178;
  const maxH = 136;
  const step = (w - padX * 2) / ratios.length;

  const pts = ratios.map((r, i) => ({
    x: padX + i * step + step / 2,
    y: baseY - r * maxH,
    r,
  }));
  const drawP = interpolate(frame, [4, 34], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const last = pts[pts.length - 1];
  const pulse = 1 + Math.sin(frame / 5) * 0.28;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {[0.33, 0.66, 1].map((g) => (
        <line
          key={g}
          x1="14"
          y1={baseY - g * maxH}
          x2={w - 14}
          y2={baseY - g * maxH}
          stroke="rgba(148,163,184,0.2)"
          strokeDasharray="5 5"
          strokeWidth="1.5"
        />
      ))}
      <line x1="14" y1={baseY} x2={w - 14} y2={baseY} stroke="rgba(148,163,184,0.5)" strokeWidth="2.5" />

      {pts.map((pt, i) => {
        const sp = spring({ frame: Math.max(0, frame - i * 3), fps, config: { damping: 12, stiffness: 160 } });
        const bh = pt.r * maxH * sp;
        const isLast = i === pts.length - 1;
        return (
          <rect
            key={i}
            x={pt.x - 17}
            y={baseY - bh}
            width="34"
            height={Math.max(4, bh)}
            rx="7"
            fill={isLast ? peakColor : "rgba(20, 184, 166, 0.48)"}
            stroke={isLast ? COLORS.white : lineColor}
            strokeWidth={isLast ? 2.5 : 1.5}
          />
        );
      })}

      <polyline
        points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
        fill="none"
        stroke={lineColor}
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="480"
        strokeDashoffset={480 * (1 - drawP)}
      />

      {drawP > 0.8 && (
        <g>
          <circle cx={last.x} cy={last.y} r={14 * pulse} fill={peakColor} opacity="0.35" />
          <circle cx={last.x} cy={last.y} r="7" fill={peakColor} stroke={COLORS.white} strokeWidth="2.5" />
        </g>
      )}
    </svg>
  );
};

// 2. Animated Radial Gauge + Live Count-Up (or Rising Signal Meter when no number)
const MiniStatGauge: React.FC<{ statValue: string; trend: TrendDirection }> = ({
  statValue,
  trend,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const parsed = parseStatValue(statValue);
  const accent =
    trend === "down" ? COLORS.coral : trend === "up" ? COLORS.tealBright : COLORS.amberBright;

  if (!parsed.hasNumber) {
    return <MiniTrendChart trend={trend} />;
  }

  const countP = spring({ frame: Math.max(0, frame - 3), fps, config: { damping: 20, stiffness: 75 } });
  const r = 78;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - interpolate(countP, [0, 1], [0, 0.84]));

  return (
    <div style={{ width: 210, height: 204, position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <svg width="204" height="204" viewBox="0 0 204 204" style={{ position: "absolute", transform: "rotate(-90deg)" }}>
        <circle cx="102" cy="102" r={r} fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth="12" />
        <circle
          cx="102"
          cy="102"
          r={r}
          fill="none"
          stroke={accent}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
        />
      </svg>
      <div
        style={{
          fontFamily: FONTS.display,
          fontWeight: 800,
          fontSize: statValue.length > 6 ? 36 : 48,
          color: COLORS.white,
          textShadow: `0 0 22px ${accent}88`,
          textAlign: "center",
          zIndex: 2,
        }}
      >
        {formatAnimatedNumber(parsed, Math.min(1, countP))}
      </div>
    </div>
  );
};

// 3. Compact Australia Radar Map Widget
const AU_PINS = [
  { label: "QLD", x: 350, y: 175, kw: ["toowoomba", "brisbane", "townsville", "queensland", "qld", "cairns"] },
  { label: "NSW", x: 344, y: 215, kw: ["sydney", "nsw", "new south wales"] },
  { label: "ACT", x: 328, y: 230, kw: ["canberra", "act", "federal", "parliament", "rba"] },
  { label: "VIC", x: 306, y: 246, kw: ["melbourne", "victoria", "vic"] },
  { label: "TAS", x: 315, y: 294, kw: ["hobart", "tasmania", "tas"] },
  { label: "SA", x: 256, y: 222, kw: ["adelaide", "south australia", "eyre", "sa"] },
  { label: "WA", x: 108, y: 204, kw: ["perth", "western australia", "wa"] },
  { label: "NT", x: 214, y: 66, kw: ["darwin", "northern territory", "nt"] },
];

const MiniAustraliaMap: React.FC<{ text: string }> = ({ text }) => {
  const frame = useCurrentFrame();
  const lower = text.toLowerCase();
  const pin = AU_PINS.find((p) => p.kw.some((k) => lower.includes(k))) || {
    label: "AUS",
    x: 248,
    y: 168,
  };
  const ping = (frame % 40) / 40;

  return (
    <div style={{ width: 280, height: 204, position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <svg width="265" height="200" viewBox="0 0 430 340">
        <path
          d="M188 50 L215 40 L248 56 L262 84 L290 88 L302 52 L318 68 L334 114 L362 152 L372 192 L352 232 L322 260 L292 256 L264 236 L246 218 L216 206 L176 212 L134 230 L96 226 L80 198 L72 152 L96 112 L144 92 L176 74 Z"
          fill="rgba(20, 184, 166, 0.34)"
          stroke={COLORS.tealBright}
          strokeWidth="6"
          strokeLinejoin="round"
        />
        <path
          d="M300 282 L326 284 L322 310 L304 312 Z"
          fill="rgba(20, 184, 166, 0.34)"
          stroke={COLORS.tealBright}
          strokeWidth="5"
        />
        <circle cx={pin.x} cy={pin.y} r={16 + ping * 68} fill="none" stroke={COLORS.amber} strokeWidth="5" opacity={1 - ping} />
        <circle cx={pin.x} cy={pin.y} r="15" fill={COLORS.amber} stroke={COLORS.white} strokeWidth="4" />
      </svg>
      <div
        style={{
          position: "absolute",
          bottom: 4,
          right: 8,
          padding: "4px 12px",
          borderRadius: 999,
          background: COLORS.bgNavy,
          border: `2px solid ${COLORS.amber}`,
          fontFamily: FONTS.display,
          fontWeight: 800,
          fontSize: 16,
          color: COLORS.amberBright,
        }}
      >
        {pin.label}
      </div>
    </div>
  );
};

// 4. Compact Orbiting Flag Stack Widget
const MiniFlagWidget: React.FC<{ countries: string[] }> = ({ countries }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const list = countries.length > 0 ? countries.slice(0, 2) : ["AU"];

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 16, width: 300, height: 200 }}>
      {list.map((code, idx) => {
        const enter = spring({ frame: Math.max(0, frame - idx * 5), fps, config: { damping: 10, stiffness: 180 } });
        const floatY = Math.sin((frame + idx * 14) / 11) * 6;
        const isAU = code === "AU";
        return (
          <div
            key={code}
            style={{
              padding: "14px 16px",
              borderRadius: 22,
              background: "rgba(15, 23, 42, 0.92)",
              border: `3px solid ${isAU ? COLORS.amber : COLORS.tealBright}`,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 8,
              transform: `translateY(${floatY}px) scale(${enter})`,
            }}
          >
            <span
              className={`fi fi-${code.toLowerCase()}`}
              style={{ width: list.length === 1 ? 120 : 92, height: list.length === 1 ? 86 : 66, borderRadius: 10, display: "block" }}
            />
            <span style={{ fontFamily: FONTS.display, fontWeight: 800, fontSize: 20, color: isAU ? COLORS.amberBright : COLORS.white }}>
              {code}
            </span>
          </div>
        );
      })}
    </div>
  );
};

// 5. Compact Pulsing Impact Radar + Intensity Meter
const MiniAlertMeter: React.FC<{ trend: TrendDirection }> = ({ trend }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const spin = frame * 2.1;
  const bars = [0.42, 0.64, 0.85, 0.96, 0.72];
  const col = trend === "down" ? COLORS.coral : COLORS.amber;

  return (
    <div style={{ width: 295, height: 204, display: "flex", alignItems: "center", justifyContent: "center", gap: 18 }}>
      <svg width="128" height="128" viewBox="0 0 128 128">
        <circle cx="64" cy="64" r="52" fill="none" stroke={col} strokeWidth="4" strokeDasharray="14 10" transform={`rotate(${spin}, 64, 64)`} />
        <circle cx="64" cy="64" r="36" fill={`${col}28`} stroke={col} strokeWidth="3.5" />
        <polygon points="64,38 86,78 42,78" fill={col} stroke={COLORS.white} strokeWidth="2.5" strokeLinejoin="round" />
        <rect x="61.5" y="50" width="5" height="14" rx="2.5" fill={COLORS.bgNavy} />
        <circle cx="64" cy="70" r="3" fill={COLORS.bgNavy} />
      </svg>

      <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 118 }}>
        {bars.map((b, i) => {
          const sp = spring({ frame: Math.max(0, frame - i * 3), fps, config: { damping: 11, stiffness: 170 } });
          const wobble = 0.85 + 0.15 * Math.sin(frame * 0.25 + i * 1.1);
          return (
            <div
              key={i}
              style={{
                width: 16,
                height: Math.max(14, b * 110 * sp * wobble),
                borderRadius: 6,
                background: i >= 3 ? COLORS.coral : COLORS.amber,
              }}
            />
          );
        })}
      </div>
    </div>
  );
};

// Exported Right-Column Animated Mini-Widget for the 2-Column Middle Card
export const MiniDataWidget: React.FC<{ slide: InfographicSlide }> = ({ slide }) => {
  switch (slide.visual_type) {
    case "stat_counter":
      return <MiniStatGauge statValue={slide.stat_value} trend={slide.trend_direction} />;
    case "trend_chart":
      return <MiniTrendChart trend={slide.trend_direction} />;
    case "map_callout":
      return (
        <MiniAustraliaMap
          text={`${slide.title} ${slide.key_stat_or_point} ${slide.subtext}`}
        />
      );
    case "flag_comparison":
      return <MiniFlagWidget countries={slide.countries} />;
    case "alert_badge":
      return <MiniAlertMeter trend={slide.trend_direction} />;
    case "character_explainer":
    default:
      return <MiniTrendChart trend={slide.trend_direction} />;
  }
};
