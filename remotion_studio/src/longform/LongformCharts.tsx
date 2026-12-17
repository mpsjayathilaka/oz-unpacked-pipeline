import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS } from "../types";
import { LongformChartItem, LongformChartType, ThemePalette } from "./types";

interface LongformChartPanelProps {
  chartType: LongformChartType;
  chartTitle: string;
  items: LongformChartItem[];
  keyStatValue: string;
  keyStatLabel: string;
  theme: ThemePalette;
}

const SEGMENT_COLORS = [
  COLORS.tealBright,
  COLORS.amber,
  COLORS.sky,
  "#FB7185",
];

// 1. Animated Vertical Bar Chart (driven strictly by chart_items)
const AnimatedBarChart: React.FC<{
  items: LongformChartItem[];
  theme: ThemePalette;
}> = ({ items, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const maxVal = Math.max(...items.map((it) => Math.max(0.1, it.value)), 1);

  const w = 800;
  const h = 420;
  const padX = 56;
  const baseY = 338;
  const maxBarH = 248;
  const colW = (w - padX * 2) / Math.max(1, items.length);
  const barW = Math.min(118, Math.max(66, colW * 0.56));

  return (
    <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`}>
      {/* Horizontal editorial gridlines */}
      {[0.25, 0.5, 0.75, 1.0].map((g) => (
        <line
          key={g}
          x1="28"
          y1={baseY - g * maxBarH}
          x2={w - 28}
          y2={baseY - g * maxBarH}
          stroke="rgba(148, 163, 184, 0.18)"
          strokeDasharray="6 6"
          strokeWidth="2"
        />
      ))}
      <line x1="28" y1={baseY} x2={w - 28} y2={baseY} stroke="rgba(148, 163, 184, 0.52)" strokeWidth="3" />

      {items.map((item, idx) => {
        const sp = spring({
          frame: Math.max(0, frame - 6 - idx * 5),
          fps,
          config: { damping: 13, stiffness: 140 },
        });
        const norm = Math.max(0.12, item.value / maxVal);
        const bh = norm * maxBarH * sp;
        const cx = padX + idx * colW + colW / 2;
        const fill = item.highlight ? theme.secondary : theme.primary;
        const stroke = item.highlight ? COLORS.white : theme.primaryBright;
        const labelOpacity = interpolate(sp, [0.55, 1], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });

        return (
          <g key={`${item.label}-${idx}`}>
            {item.highlight && (
              <rect
                x={cx - barW / 2 - 6}
                y={baseY - bh - 6}
                width={barW + 12}
                height={Math.max(16, bh + 12)}
                rx="18"
                fill={theme.secondary}
                opacity="0.16"
              />
            )}
            <rect
              x={cx - barW / 2}
              y={baseY - bh}
              width={barW}
              height={Math.max(10, bh)}
              rx="14"
              fill={fill}
              fillOpacity={item.highlight ? 0.96 : 0.72}
              stroke={stroke}
              strokeWidth={item.highlight ? 3.5 : 2}
            />
            {/* Exact display_value above each bar */}
            <text
              x={cx}
              y={baseY - bh - 18}
              textAnchor="middle"
              fill={item.highlight ? theme.secondaryBright : COLORS.white}
              fontSize={item.display_value.length > 9 ? "22" : "27"}
              fontWeight="800"
              fontFamily={FONTS.display}
              opacity={labelOpacity}
            >
              {item.display_value}
            </text>
            {/* Category label below baseline */}
            <text
              x={cx}
              y={baseY + 38}
              textAnchor="middle"
              fill={item.highlight ? COLORS.white : "#CBD5E1"}
              fontSize="21"
              fontWeight={item.highlight ? "800" : "600"}
              fontFamily={FONTS.body}
            >
              {item.label.length > 16 ? `${item.label.slice(0, 15)}…` : item.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

// 2. Animated Segmented Donut / Ring Chart + Legend
const AnimatedRingChart: React.FC<{
  items: LongformChartItem[];
  keyStatValue: string;
  keyStatLabel: string;
  theme: ThemePalette;
}> = ({ items, keyStatValue, keyStatLabel, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const total = Math.max(
    items.reduce((acc, it) => acc + Math.max(0.1, it.value), 0),
    1
  );
  const sweep = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 16, stiffness: 105 },
  });
  const textPop = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 12, stiffness: 190 },
  });

  const r = 136;
  const circ = 2 * Math.PI * r;
  const highlightColor = theme.secondaryBright;
  const nonHighlightPalette = [
    COLORS.amber,
    COLORS.sky,
    "#FB7185",
    "#A78BFA",
    COLORS.tealBright,
  ].filter((c) => c !== highlightColor && c !== theme.secondary);

  let running = 0;
  let nonHlIdx = 0;
  const segments = items.map((it) => {
    const frac = Math.max(0.05, it.value / total);
    const startFrac = running;
    running += frac;
    const color = it.highlight
      ? highlightColor
      : nonHighlightPalette[nonHlIdx++ % nonHighlightPalette.length];
    return { it, frac, startFrac, color };
  });

  const centerFontSize =
    keyStatValue.length <= 6 ? 48 : keyStatValue.length <= 10 ? 36 : 28;

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 36, height: 420, padding: "0 12px" }}>
      {/* Left: Animated SVG Donut */}
      <div style={{ width: 356, height: 356, position: "relative", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <svg width="356" height="356" viewBox="0 0 356 356" style={{ transform: "rotate(-90deg)", position: "absolute" }}>
          <circle cx="178" cy="178" r={r} fill="none" stroke="rgba(148,163,184,0.16)" strokeWidth="36" />
          {segments.map(({ it, frac, startFrac, color }, idx) => {
            const segLen = Math.max(4, frac * circ * sweep - 6);
            const dashOffset = -(startFrac * circ * sweep);
            return (
              <circle
                key={`${it.label}-${idx}`}
                cx="178"
                cy="178"
                r={r}
                fill="none"
                stroke={color}
                strokeWidth={it.highlight ? 42 : 34}
                strokeDasharray={`${segLen} ${circ}`}
                strokeDashoffset={dashOffset}
                strokeLinecap="butt"
              />
            );
          })}
        </svg>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            textAlign: "center",
            maxWidth: 224,
            transform: `scale(${0.86 + Math.min(1, textPop) * 0.14})`,
            opacity: Math.min(1, textPop),
            zIndex: 2,
          }}
        >
          <div style={{ fontFamily: FONTS.display, fontWeight: 800, fontSize: centerFontSize, lineHeight: 1.05, color: COLORS.white, textShadow: `0 0 22px ${theme.primaryGlow}` }}>
            {keyStatValue}
          </div>
          <div style={{ fontFamily: FONTS.body, fontWeight: 700, fontSize: 18, color: "#CBD5E1", marginTop: 8, lineHeight: 1.2 }}>
            {keyStatLabel}
          </div>
        </div>
      </div>

      {/* Right: Color-coded Exact Breakdown Legend */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
        {segments.map(({ it, color }, idx) => {
          const rowSp = spring({ frame: Math.max(0, frame - 8 - idx * 4), fps, config: { damping: 14, stiffness: 170 } });
          return (
            <div
              key={`${it.label}-${idx}`}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 14,
                padding: "16px 20px",
                borderRadius: 18,
                background: it.highlight ? "rgba(245, 158, 11, 0.12)" : "rgba(15, 23, 42, 0.72)",
                border: `2px solid ${it.highlight ? color : "rgba(148, 163, 184, 0.22)"}`,
                transform: `translateX(${interpolate(rowSp, [0, 1], [28, 0])}px)`,
                opacity: rowSp,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                <div style={{ width: 16, height: 16, borderRadius: 5, background: color, flexShrink: 0 }} />
                <span style={{ fontFamily: FONTS.body, fontWeight: 700, fontSize: 23, color: COLORS.white, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {it.label}
                </span>
              </div>
              <span style={{ fontFamily: FONTS.display, fontWeight: 800, fontSize: 27, color: it.highlight ? theme.secondaryBright : color, flexShrink: 0 }}>
                {it.display_value}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// 3. Animated Side-by-Side Comparison View
const AnimatedComparisonChart: React.FC<{
  items: LongformChartItem[];
  theme: ThemePalette;
}> = ({ items, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pair = items.slice(0, 2);
  const maxVal = Math.max(...pair.map((p) => Math.max(0.1, p.value)), 1);

  return (
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 26, height: 420, padding: "0 8px" }}>
      {pair.map((item, idx) => {
        const sp = spring({ frame: Math.max(0, frame - 5 - idx * 7), fps, config: { damping: 13, stiffness: 150 } });
        const pct = Math.max(14, Math.min(100, (item.value / maxVal) * 100)) * sp;
        const barColor = item.highlight ? theme.secondary : theme.primary;
        return (
          <div
            key={`${item.label}-${idx}`}
            style={{
              padding: "24px 28px",
              borderRadius: 24,
              background: item.highlight ? "rgba(245, 158, 11, 0.10)" : "rgba(15, 23, 42, 0.78)",
              border: `2.5px solid ${item.highlight ? barColor : "rgba(148, 163, 184, 0.28)"}`,
              display: "flex",
              flexDirection: "column",
              gap: 16,
              transform: `scale(${0.94 + sp * 0.06})`,
              opacity: sp,
            }}
          >
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 16 }}>
              <span style={{ fontFamily: FONTS.display, fontWeight: 800, fontSize: 28, color: COLORS.white }}>
                {item.label}
              </span>
              <span style={{ fontFamily: FONTS.display, fontWeight: 800, fontSize: 44, color: item.highlight ? theme.secondaryBright : theme.primaryBright }}>
                {item.display_value}
              </span>
            </div>
            <div style={{ width: "100%", height: 26, borderRadius: 999, background: "rgba(148, 163, 184, 0.16)", overflow: "hidden" }}>
              <div
                style={{
                  width: `${pct}%`,
                  height: "100%",
                  borderRadius: 999,
                  background: `linear-gradient(90deg, ${barColor}, ${item.highlight ? theme.secondaryBright : theme.primaryBright})`,
                  boxShadow: `0 0 18px ${barColor}55`,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

// 4. Animated KPI Stat Cards Grid
const AnimatedStatCards: React.FC<{
  items: LongformChartItem[];
  theme: ThemePalette;
}> = ({ items, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const maxVal = Math.max(...items.map((it) => Math.max(0.1, it.value)), 1);

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: items.length === 3 ? "repeat(3, 1fr)" : "repeat(2, 1fr)",
        gap: 20,
        height: 420,
        alignContent: "center",
      }}
    >
      {items.map((item, idx) => {
        const sp = spring({ frame: Math.max(0, frame - 4 - idx * 5), fps, config: { damping: 12, stiffness: 170 } });
        const barPct = Math.max(18, (item.value / maxVal) * 100) * sp;
        const accent = item.highlight ? theme.secondary : theme.primaryBright;
        return (
          <div
            key={`${item.label}-${idx}`}
            style={{
              padding: "24px 24px",
              borderRadius: 22,
              background: item.highlight
                ? "linear-gradient(155deg, rgba(245, 158, 11, 0.16) 0%, rgba(15, 23, 42, 0.94) 100%)"
                : "rgba(15, 23, 42, 0.80)",
              border: `2.5px solid ${item.highlight ? accent : "rgba(148, 163, 184, 0.25)"}`,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              minHeight: items.length <= 2 ? 250 : 182,
              transform: `translateY(${interpolate(sp, [0, 1], [24, 0])}px) scale(${0.94 + sp * 0.06})`,
              opacity: sp,
            }}
          >
            <div style={{ fontFamily: FONTS.body, fontWeight: 700, fontSize: 22, color: "#CBD5E1" }}>
              {item.label}
            </div>
            <div
              style={{
                fontFamily: FONTS.display,
                fontWeight: 800,
                fontSize: item.display_value.length > 9 ? 36 : 48,
                color: item.highlight ? theme.secondaryBright : COLORS.white,
                margin: "10px 0",
              }}
            >
              {item.display_value}
            </div>
            <div style={{ width: "100%", height: 10, borderRadius: 999, background: "rgba(148, 163, 184, 0.16)", overflow: "hidden" }}>
              <div style={{ width: `${barPct}%`, height: "100%", borderRadius: 999, background: accent }} />
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const LongformChartPanel: React.FC<LongformChartPanelProps> = ({
  chartType,
  chartTitle,
  items,
  keyStatValue,
  keyStatLabel,
  theme,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const panelSp = spring({ frame: Math.max(0, frame - 2), fps, config: { damping: 14, stiffness: 155 } });

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        borderRadius: 30,
        padding: "28px 32px",
        background: "linear-gradient(155deg, rgba(30, 41, 59, 0.92) 0%, rgba(15, 23, 42, 0.96) 100%)",
        border: `2.5px solid ${theme.primary}88`,
        boxShadow: `0 22px 54px rgba(0, 0, 0, 0.55), 0 0 32px ${theme.primaryGlow}`,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        position: "relative",
        overflow: "hidden",
        transform: `translateY(${interpolate(panelSp, [0, 1], [18, 0])}px)`,
        opacity: panelSp,
      }}
    >
      {/* Top gradient accent bar */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 6,
          background: `linear-gradient(90deg, ${theme.primaryBright}, ${theme.secondaryBright})`,
        }}
      />

      {/* Header Row: Chart Title + Canonical Key Stat Pill (skipped on ring where stat sits inside center) */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 18, paddingBottom: 14, borderBottom: `1.5px solid ${COLORS.borderSlate}` }}>
        <div>
          <div style={{ fontFamily: FONTS.display, fontWeight: 700, fontSize: 16, color: theme.primaryBright, letterSpacing: "0.1em", textTransform: "uppercase" }}>
            DATA BREAKDOWN
          </div>
          <div style={{ fontFamily: FONTS.display, fontWeight: 800, fontSize: 28, color: COLORS.white, marginTop: 2 }}>
            {chartTitle}
          </div>
        </div>

        {chartType !== "ring" && keyStatValue && (
          <div
            style={{
              padding: "10px 20px",
              borderRadius: 18,
              background: "rgba(9, 15, 30, 0.88)",
              border: `2px solid ${theme.secondary}`,
              textAlign: "right",
              flexShrink: 0,
            }}
          >
            <div style={{ fontFamily: FONTS.display, fontWeight: 800, fontSize: 30, color: theme.secondaryBright, lineHeight: 1.05 }}>
              {keyStatValue}
            </div>
            <div style={{ fontFamily: FONTS.body, fontWeight: 700, fontSize: 14, color: "#CBD5E1", marginTop: 2 }}>
              {keyStatLabel}
            </div>
          </div>
        )}
      </div>

      {/* Main Chart Body */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center" }}>
        {chartType === "ring" ? (
          <AnimatedRingChart
            items={items}
            keyStatValue={keyStatValue}
            keyStatLabel={keyStatLabel}
            theme={theme}
          />
        ) : chartType === "comparison" ? (
          <AnimatedComparisonChart items={items} theme={theme} />
        ) : chartType === "stat_cards" ? (
          <AnimatedStatCards items={items} theme={theme} />
        ) : (
          <AnimatedBarChart items={items} theme={theme} />
        )}
      </div>
    </div>
  );
};
