import React from "react";
import {
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  ScenePalette,
  StoryboardDataItem,
  StoryboardScene,
  STYLE_GUIDE,
} from "../storyboard/types";
import { SamRig } from "./SamRig";

export interface AdvancedModuleProps {
  scene: StoryboardScene;
  palette: ScenePalette;
  isSpeaking: boolean;
  topicTitle: string;
  ctaQuestionFallback: string;
}

const STAGE_ADV: React.CSSProperties = {
  position: "absolute",
  top: 112,
  left: 78,
  right: 78,
  bottom: 126,
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
};

function parseNum(raw: string): {
  prefix: string;
  target: number;
  decimals: number;
  suffix: string;
} | null {
  const clean = String(raw || "").trim();
  const m = clean.match(/^([^0-9-]*)(-?\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!m) return null;
  const numStr = m[2].replace(/,/g, "");
  const target = Number(numStr);
  if (!Number.isFinite(target)) return null;
  const decimals = numStr.includes(".") ? Math.min(2, numStr.split(".")[1].length) : 0;
  return { prefix: m[1] || "", target, decimals, suffix: m[3] || "" };
}

function formatRollup(raw: string, progress: number): string {
  const parsed = parseNum(raw);
  if (!parsed) return raw;
  const val = parsed.target * Math.max(0, Math.min(1, progress));
  return `${parsed.prefix}${val.toLocaleString("en-AU", {
    minimumFractionDigits: parsed.decimals,
    maximumFractionDigits: parsed.decimals,
  })}${parsed.suffix}`;
}

const KickerBadge: React.FC<{ text: string; palette: ScenePalette }> = ({
  text,
  palette,
}) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 10,
      padding: "7px 18px",
      borderRadius: 999,
      background: palette.accentSoft,
      border: `1.5px solid ${palette.accent}`,
      marginBottom: 14,
    }}
  >
    <div style={{ width: 9, height: 9, borderRadius: "50%", background: palette.accent }} />
    <span
      style={{
        fontFamily: STYLE_GUIDE.fontHeading,
        fontWeight: 800,
        fontSize: 17,
        letterSpacing: "0.1em",
        color: palette.accent,
        textTransform: "uppercase",
      }}
    >
      {text}
    </span>
  </div>
);

/** Quadratic Bezier helper for parabolic coin arcs & flight trajectories */
function quadBezier(
  t: number,
  p0: [number, number],
  p1: [number, number],
  p2: [number, number]
): [number, number] {
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
  ];
}

// ============================================================================
// 1. PhysicsCoinGate: Hydraulic Sliding Gate + Parabolic Bezier Coins + Spark Burst + SamRig
// ============================================================================
export const PhysicsCoinGate: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;

  // Hydraulic gate slides upward with metallic spring easing between frames 18..58
  const gateOpen = spring({
    frame: Math.max(0, frame - 18),
    fps,
    config: { damping: 14, stiffness: 90, mass: 1.1 },
  });
  const counterSpring = spring({
    frame: Math.max(0, frame - 26),
    fps,
    config: { damping: 14, stiffness: 75, mass: 1.0 },
  });

  const baseStat = osd.secondary_stat || "65 pts";
  const targetStat = osd.primary_stat || "90 pts";
  const parsedBase = parseNum(baseStat);
  const parsedTarget = parseNum(targetStat);

  const liveScore =
    parsedBase && parsedTarget
      ? `${parsedTarget.prefix}${Math.round(
          parsedBase.target + (parsedTarget.target - parsedBase.target) * counterSpring
        ).toLocaleString("en-AU")}${parsedTarget.suffix}`
      : formatRollup(targetStat, counterSpring);

  // Hydraulic piston vertical offset: closed y=235 -> raised y=72
  const gateBarY = interpolate(gateOpen, [0, 1], [235, 76]);

  // 4 glowing point coins arcing along parabolic Bezier curves cleanly into the vault entry rail at (558, 276)
  const coinLaunches = [
    { startFrame: 22, p0: [120, 404] as [number, number], ctrl: [340, 56] as [number, number], p2: [558, 276] as [number, number], label: "+5" },
    { startFrame: 34, p0: [135, 424] as [number, number], ctrl: [365, 84] as [number, number], p2: [558, 276] as [number, number], label: "+10" },
    { startFrame: 46, p0: [110, 392] as [number, number], ctrl: [350, 32] as [number, number], p2: [558, 276] as [number, number], label: "+5" },
    { startFrame: 58, p0: [140, 418] as [number, number], ctrl: [375, 68] as [number, number], p2: [558, 276] as [number, number], label: "+5" },
  ];

  return (
    <div style={STAGE_ADV}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 38,
          height: "100%",
        }}
      >
        {/* Left Column: Editorial Headline + Articulated Full-Body SamRig */}
        <div
          style={{
            flex: "0 0 41%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            height: "100%",
            paddingTop: 10,
          }}
        >
          <div>
            <KickerBadge text={scene.chapter_label || "THRESHOLD GATE"} palette={palette} />
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 56,
                lineHeight: 1.05,
                letterSpacing: "-0.02em",
                color: palette.textPrimary,
              }}
            >
              {osd.headline}
            </div>
            {osd.subtitle && (
              <div
                style={{
                  marginTop: 14,
                  fontFamily: STYLE_GUIDE.fontBody,
                  fontWeight: 500,
                  fontSize: 24,
                  lineHeight: 1.35,
                  color: palette.textSecondary,
                }}
              >
                {osd.subtitle}
              </div>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "flex-start", paddingLeft: 18 }}>
            <SamRig
              pose={scene.sam_pose || "surprised_jump"}
              isSpeaking={isSpeaking}
              palette={palette}
              height={340}
              note={osd.sam_note}
            />
          </div>
        </div>

        {/* Right Interactive Physics Stage: Hydraulic Gate + Parabolic Coins + Score Vault */}
        <div
          style={{
            flex: 1,
            height: 760,
            borderRadius: 34,
            background: palette.cardBg,
            border: `2.5px solid ${palette.accent}`,
            boxShadow: palette.cardShadow,
            position: "relative",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            padding: "32px 36px",
          }}
        >
          {/* SVG Hydraulic Gate & Parabolic Bezier Coin Physics Canvas */}
          <svg
            width="920"
            height="540"
            viewBox="0 0 920 540"
            style={{ width: "100%", height: 530, overflow: "visible" }}
          >
            <defs>
              <linearGradient id="metal-piston" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#475569" />
                <stop offset="50%" stopColor="#94A3B8" />
                <stop offset="100%" stopColor="#334155" />
              </linearGradient>
              <linearGradient id="gold-coin" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FDE68A" />
                <stop offset="50%" stopColor="#F59E0B" />
                <stop offset="100%" stopColor="#B45309" />
              </linearGradient>
              <pattern id="hazard-stripe" width="28" height="28" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="14" height="28" fill={STYLE_GUIDE.coral} />
                <rect x="14" width="14" height="28" fill="#1E293B" />
              </pattern>
            </defs>

            {/* Floor Track Rail */}
            <line
              x1="40"
              y1="478"
              x2="880"
              y2="478"
              stroke={palette.cardBorder}
              strokeWidth="4"
              strokeLinecap="round"
            />

            {/* Left Entry Pad ("ON PAPER: 65 PTS") */}
            <g transform="translate(56, 392)">
              <rect
                x="0"
                y="0"
                width="178"
                height="84"
                rx="18"
                fill={palette.bgSubtle}
                stroke={palette.cardBorder}
                strokeWidth="2"
              />
              <text
                x="89"
                y="32"
                textAnchor="middle"
                fill={palette.textSecondary}
                fontSize="15"
                fontWeight="800"
                fontFamily={STYLE_GUIDE.fontHeading}
              >
                ENTRY GATE
              </text>
              <text
                x="89"
                y="66"
                textAnchor="middle"
                fill={palette.textPrimary}
                fontSize="28"
                fontWeight="800"
                fontFamily={STYLE_GUIDE.fontHeading}
              >
                {baseStat}
              </text>
            </g>

            {/* Hydraulic Pillar Columns */}
            <rect x="292" y="34" width="28" height="444" rx="10" fill="url(#metal-piston)" />
            <rect x="466" y="34" width="28" height="444" rx="10" fill="url(#metal-piston)" />
            {/* Top Hydraulic Crossbeam */}
            <rect x="278" y="20" width="230" height="28" rx="10" fill="#1E293B" stroke={palette.accent} strokeWidth="2.5" />

            {/* Moving Hydraulic Piston Rod + Striped Gate Barrier */}
            <rect
              x="386"
              y="44"
              width="14"
              height={Math.max(24, gateBarY - 38)}
              fill="#CBD5E1"
            />
            <g transform={`translate(306, ${gateBarY.toFixed(1)})`}>
              <rect
                x="0"
                y="0"
                width="174"
                height="62"
                rx="12"
                fill="url(#hazard-stripe)"
                stroke={STYLE_GUIDE.coral}
                strokeWidth="3"
              />
              <rect x="18" y="12" width="138" height="38" rx="8" fill="rgba(15, 23, 42, 0.92)" />
              <text
                x="87"
                y="38"
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize="21"
                fontWeight="800"
                fontFamily={STYLE_GUIDE.fontHeading}
              >
                {gateOpen > 0.65 ? "GATE OPEN" : "LOCKED"}
              </text>
            </g>

            {/* Subtle Dashed Parabolic Flight Path Guide */}
            <path
              d="M125 408 Q355 58 558 276"
              stroke={STYLE_GUIDE.amber}
              strokeWidth="3"
              strokeDasharray="10 10"
              strokeOpacity="0.35"
              fill="none"
            />

            {/* Right Score Vault Target (Receives Coins & Displays Rolling Total!) */}
            <g transform="translate(556, 152)">
              {/* Glowing Pulse Ring behind Vault */}
              <rect
                x="-8"
                y="-8"
                width="326"
                height="268"
                rx="32"
                fill="none"
                stroke={palette.accent}
                strokeWidth="3"
                strokeOpacity={0.35 + 0.35 * Math.sin(frame / 7)}
              />
              <rect
                x="0"
                y="0"
                width="310"
                height="252"
                rx="26"
                fill={palette.bgSubtle}
                stroke={palette.accent}
                strokeWidth="3"
              />
              <text
                x="155"
                y="54"
                textAnchor="middle"
                fill={palette.accent}
                fontSize="19"
                fontWeight="800"
                letterSpacing="2"
                fontFamily={STYLE_GUIDE.fontHeading}
              >
                COMPETITIVE SCORE
              </text>
              <text
                x="155"
                y="148"
                textAnchor="middle"
                fill={palette.textPrimary}
                fontSize={liveScore.length > 7 ? "60" : "76"}
                fontWeight="800"
                fontFamily={STYLE_GUIDE.fontHeading}
              >
                {liveScore}
              </text>
              <rect x="42" y="182" width="226" height="40" rx="20" fill={palette.accentSoft} />
              <text
                x="155"
                y="208"
                textAnchor="middle"
                fill={palette.accent}
                fontSize="18"
                fontWeight="800"
                fontFamily={STYLE_GUIDE.fontHeading}
              >
                REAL INVITATION BAND
              </text>
            </g>

            {/* Parabolic Arcing Golden Coins + Radial Impact Spark Bursts */}
            {coinLaunches.map((coin, idx) => {
              const localF = frame - coin.startFrame;
              const flightDur = 26;
              if (localF < 0) return null;

              if (localF <= flightDur) {
                const t = localF / flightDur;
                const [cx, cy] = quadBezier(t, coin.p0, coin.ctrl, coin.p2);
                const spinX = Math.max(0.28, Math.abs(Math.cos(localF * 0.35)));
                return (
                  <g key={`coin-${idx}`} transform={`translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`}>
                    <ellipse
                      cx="0"
                      cy="0"
                      rx={26 * spinX}
                      ry="26"
                      fill="url(#gold-coin)"
                      stroke="#FEF3C7"
                      strokeWidth="3"
                    />
                    <text
                      x="0"
                      y="7"
                      textAnchor="middle"
                      fill="#0F172A"
                      fontSize="18"
                      fontWeight="800"
                      fontFamily={STYLE_GUIDE.fontHeading}
                      transform={`scale(${spinX.toFixed(3)}, 1)`}
                    >
                      {coin.label}
                    </text>
                  </g>
                );
              }

              // Impact Spark & Expanding Ring Burst at Target (frames 0..18 post-impact)
              const burstF = localF - flightDur;
              if (burstF <= 20) {
                const bt = burstF / 20;
                const [ix, iy] = coin.p2;
                return (
                  <g key={`burst-${idx}`} transform={`translate(${ix}, ${iy})`} opacity={1 - bt}>
                    <circle
                      cx="0"
                      cy="0"
                      r={18 + bt * 64}
                      stroke={STYLE_GUIDE.amber}
                      strokeWidth={4 * (1 - bt) + 1}
                      fill="none"
                    />
                    {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
                      const rad = (deg * Math.PI) / 180;
                      const dist = 16 + bt * 56;
                      return (
                        <circle
                          key={deg}
                          cx={Math.cos(rad) * dist}
                          cy={Math.sin(rad) * dist}
                          r={4.5 * (1 - bt) + 1}
                          fill={deg % 90 === 0 ? STYLE_GUIDE.amber : palette.accent}
                        />
                      );
                    })}
                  </g>
                );
              }
              return null;
            })}
          </svg>

          {/* Bottom Supporting Fact Strip */}
          {osd.items && osd.items.length > 0 && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${Math.min(3, osd.items.length)}, 1fr)`,
                gap: 16,
                paddingTop: 18,
                borderTop: `1.5px solid ${palette.cardBorder}`,
              }}
            >
              {osd.items.slice(0, 3).map((item, i) => {
                const pop = spring({
                  frame: Math.max(0, frame - 24 - i * 8),
                  fps,
                  config: { damping: 14, stiffness: 190 },
                });
                return (
                  <div
                    key={i}
                    style={{
                      padding: "14px 18px",
                      borderRadius: 18,
                      background: item.highlight ? palette.accentSoft : palette.bgSubtle,
                      border: `1.5px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
                      transform: `translateY(${(1 - pop) * 14}px)`,
                      opacity: pop,
                    }}
                  >
                    <div
                      style={{
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 26,
                        color: item.highlight ? palette.accent : palette.textPrimary,
                      }}
                    >
                      {item.value}
                    </div>
                    <div
                      style={{
                        fontFamily: STYLE_GUIDE.fontBody,
                        fontWeight: 600,
                        fontSize: 18,
                        color: palette.textSecondary,
                      }}
                    >
                      {item.label}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 2. InteractiveAusMap: Stylized Australia SVG Map + State Zoom + Radar Pins + Flight Arcs
// ============================================================================
const AUS_CITIES: Record<
  string,
  { x: number; y: number; state: string; label: string; ldx: number; ldy: number }
> = {
  perth: { x: 162, y: 382, state: "WA", label: "Perth", ldx: 16, ldy: -15 },
  darwin: { x: 432, y: 112, state: "NT", label: "Darwin", ldx: 16, ldy: -15 },
  adelaide: { x: 528, y: 424, state: "SA", label: "Adelaide", ldx: -118, ldy: -15 },
  brisbane: { x: 744, y: 312, state: "QLD", label: "Brisbane", ldx: -118, ldy: -15 },
  sydney: { x: 718, y: 416, state: "NSW", label: "Sydney", ldx: 16, ldy: -15 },
  canberra: { x: 692, y: 448, state: "ACT", label: "Canberra", ldx: -116, ldy: 10 },
  melbourne: { x: 632, y: 472, state: "VIC", label: "Melbourne", ldx: 16, ldy: -12 },
  hobart: { x: 656, y: 556, state: "TAS", label: "Hobart", ldx: 16, ldy: -14 },
};

export const InteractiveAusMap: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const osd = scene.on_screen_data;

  // Resolve requested cities (fallback to 5 major capitals!)
  const rawCities = osd.map_cities && osd.map_cities.length > 0
    ? osd.map_cities
    : ["Sydney", "Melbourne", "Brisbane", "Adelaide", "Perth"];
  const pinnedCities = rawCities
    .map((c) => AUS_CITIES[String(c).trim().toLowerCase()])
    .filter(Boolean)
    .slice(0, 6);
  const activeCities =
    pinnedCities.length >= 2
      ? pinnedCities
      : [AUS_CITIES.sydney, AUS_CITIES.melbourne, AUS_CITIES.brisbane, AUS_CITIES.adelaide, AUS_CITIES.perth];

  // Smooth zoom/pan over the map focusing on the eastern & regional corridors
  const p = frame / Math.max(1, durationInFrames - 1);
  const mapZoom = interpolate(p, [0, 0.35, 0.78, 1], [0.96, 1.14, 1.22, 1.08]);
  const mapPanX = interpolate(p, [0, 0.4, 0.8, 1], [20, -45, -72, -24]);
  const mapPanY = interpolate(p, [0, 0.4, 0.8, 1], [10, -26, -34, -12]);

  const routeProgress = spring({
    frame: Math.max(0, frame - 20),
    fps,
    config: { damping: 16, stiffness: 55, mass: 1.0 },
  });

  const landFill = palette.isLight ? "#1E293B" : "#1E293B";
  const landStroke = palette.accent;

  return (
    <div style={STAGE_ADV}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 44,
          height: "100%",
        }}
      >
        {/* Left Interactive Stylized Australia Vector Map (59%) */}
        <div
          style={{
            flex: "0 0 58%",
            height: 760,
            borderRadius: 34,
            background: palette.cardBg,
            border: `2.5px solid ${palette.cardBorder}`,
            boxShadow: palette.cardShadow,
            position: "relative",
            overflow: "hidden",
          }}
        >
          {/* Live Radar Telemetry Header Badge inside Map Viewport */}
          <div
            style={{
              position: "absolute",
              top: 24,
              left: 28,
              zIndex: 20,
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "9px 18px",
              borderRadius: 999,
              background: palette.isLight ? "rgba(15, 23, 42, 0.90)" : "rgba(7, 13, 27, 0.90)",
              border: `1.5px solid ${palette.accent}`,
            }}
          >
            <div
              style={{
                width: 10,
                height: 10,
                borderRadius: "50%",
                background: palette.accent,
                opacity: 0.45 + 0.55 * Math.sin(frame / 6),
              }}
            />
            <span
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 16,
                letterSpacing: "0.1em",
                color: "#FFFFFF",
              }}
            >
              AUSTRALIA REGIONAL RADAR
            </span>
          </div>

          <svg
            width="980"
            height="760"
            viewBox="0 0 880 640"
            style={{
              width: "100%",
              height: "100%",
              transform: `scale(${mapZoom.toFixed(4)}) translate3d(${mapPanX.toFixed(1)}px, ${mapPanY.toFixed(1)}px, 0)`,
              transformOrigin: "55% 52%",
            }}
          >
            {/* Subtle Latitude/Longitude Radar Grid */}
            {[160, 320, 480].map((y) => (
              <line key={`lat-${y}`} x1="40" y1={y} x2="840" y2={y} stroke={palette.gridLine} strokeWidth="1.5" strokeDasharray="6 6" />
            ))}
            {[220, 440, 660].map((x) => (
              <line key={`lon-${x}`} x1={x} y1="40" x2={x} y2="600" stroke={palette.gridLine} strokeWidth="1.5" strokeDasharray="6 6" />
            ))}

            {/* Stylized Crisp Australia Mainland Silhouette */}
            <path
              d="M158 262 L212 204 L286 168 L344 134 L418 92 L478 96 L516 146 L546 156 L588 86 L618 112 L652 178 L718 242 L764 316 L750 398 L714 452 L658 494 L594 486 L552 454 L518 430 L476 410 L424 388 L352 384 L284 414 L198 424 L152 386 L132 326 Z"
              fill={landFill}
              stroke={landStroke}
              strokeWidth="4"
              strokeLinejoin="round"
            />
            {/* Tasmania */}
            <path
              d="M618 534 L672 534 L664 576 L632 580 Z"
              fill={landFill}
              stroke={landStroke}
              strokeWidth="3.5"
              strokeLinejoin="round"
            />

            {/* State Boundary Internal Lines (WA | NT | SA | QLD | NSW | VIC) */}
            <path
              d="M374 148 L374 386 M374 282 L552 282 M552 158 L552 336 M552 336 L748 336 M584 336 L584 472 M584 432 L704 452"
              stroke="rgba(248, 250, 252, 0.24)"
              strokeWidth="2"
              strokeDasharray="6 5"
              fill="none"
            />

            {/* State Abbreviations */}
            {[
              { x: 256, y: 298, t: "WA" },
              { x: 454, y: 208, t: "NT" },
              { x: 472, y: 356, t: "SA" },
              { x: 644, y: 254, t: "QLD" },
              { x: 652, y: 392, t: "NSW" },
              { x: 616, y: 458, t: "VIC" },
            ].map((st) => (
              <text
                key={st.t}
                x={st.x}
                y={st.y}
                textAnchor="middle"
                fill="rgba(248, 250, 252, 0.22)"
                fontSize="24"
                fontWeight="800"
                fontFamily={STYLE_GUIDE.fontHeading}
              >
                {st.t}
              </text>
            ))}

            {/* Animated Dashed Route / Flight Arcs Connecting Pinned Cities */}
            {activeCities.slice(1).map((dest, idx) => {
              const origin = activeCities[0];
              const mx = (origin.x + dest.x) / 2;
              const my = Math.min(origin.y, dest.y) - 65 - idx * 14;
              const dPath = `M${origin.x} ${origin.y} Q${mx} ${my} ${dest.x} ${dest.y}`;
              return (
                <path
                  key={`arc-${idx}`}
                  d={dPath}
                  stroke={idx % 2 === 0 ? STYLE_GUIDE.amber : palette.accent}
                  strokeWidth="3.5"
                  strokeDasharray="10 8"
                  strokeDashoffset={(1 - routeProgress) * 520 - frame * 1.1}
                  fill="none"
                  opacity={routeProgress}
                />
              );
            })}

            {/* Bouncing Radar City Pins + Expanding Concentric Ripple Rings */}
            {activeCities.map((city, idx) => {
              const drop = spring({
                frame: Math.max(0, frame - 10 - idx * 9),
                fps,
                config: { damping: 9, stiffness: 210, mass: 0.7 },
              });
              const ripplePhase = ((frame + idx * 14) % 42) / 42;
              const isPrimary = idx === 0;
              const pinCol = isPrimary ? STYLE_GUIDE.coral : STYLE_GUIDE.amber;

              return (
                <g key={city.label} opacity={drop}>
                  {/* Expanding Concentric Radar Ripple */}
                  <circle
                    cx={city.x}
                    cy={city.y}
                    r={10 + ripplePhase * 42}
                    stroke={pinCol}
                    strokeWidth="2.5"
                    fill="none"
                    opacity={(1 - ripplePhase) * 0.8}
                  />
                  {/* Bouncing Pin Head */}
                  <g transform={`translate(${city.x}, ${(city.y - (1 - drop) * 48).toFixed(1)})`}>
                    <circle cx="0" cy="0" r={isPrimary ? 11 : 8.5} fill={pinCol} stroke="#FFFFFF" strokeWidth="3" />
                    {/* Label Pill (non-overlapping per-city placement) */}
                    <rect
                      x={city.ldx}
                      y={city.ldy}
                      width="104"
                      height="30"
                      rx="15"
                      fill="rgba(15, 23, 42, 0.94)"
                      stroke={pinCol}
                      strokeWidth="1.8"
                    />
                    <text
                      x={city.ldx + 52}
                      y={city.ldy + 20}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="15"
                      fontWeight="800"
                      fontFamily={STYLE_GUIDE.fontHeading}
                    >
                      {city.label}
                    </text>
                  </g>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Right Editorial Column: Headline + State Stat Chips + Articulated SamRig */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            height: 760,
          }}
        >
          <div>
            <KickerBadge text={scene.chapter_label || "REGIONAL MAP"} palette={palette} />
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 52,
                lineHeight: 1.06,
                letterSpacing: "-0.02em",
                color: palette.textPrimary,
              }}
            >
              {osd.headline}
            </div>
            {osd.subtitle && (
              <div
                style={{
                  marginTop: 12,
                  fontFamily: STYLE_GUIDE.fontBody,
                  fontWeight: 500,
                  fontSize: 23,
                  lineHeight: 1.35,
                  color: palette.textSecondary,
                }}
              >
                {osd.subtitle}
              </div>
            )}

            {/* City / Pathway Highlight Cards */}
            {osd.items && osd.items.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 22 }}>
                {osd.items.slice(0, 3).map((item, idx) => {
                  const pop = spring({
                    frame: Math.max(0, frame - 16 - idx * 8),
                    fps,
                    config: { damping: 13, stiffness: 190 },
                  });
                  return (
                    <div
                      key={idx}
                      style={{
                        padding: "14px 20px",
                        borderRadius: 18,
                        background: item.highlight ? palette.accentSoft : palette.cardBg,
                        border: `2px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        transform: `translateX(${(1 - pop) * 30}px)`,
                        opacity: pop,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: STYLE_GUIDE.fontHeading,
                          fontWeight: 800,
                          fontSize: 23,
                          color: palette.textPrimary,
                        }}
                      >
                        {item.label}
                      </span>
                      <span
                        style={{
                          fontFamily: STYLE_GUIDE.fontHeading,
                          fontWeight: 800,
                          fontSize: 24,
                          color: item.highlight ? palette.accent : palette.textSecondary,
                        }}
                      >
                        {item.value}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", paddingRight: 10 }}>
            <SamRig
              pose={scene.sam_pose || "pointing_at_graph"}
              isSpeaking={isSpeaking}
              palette={palette}
              height={265}
              note={osd.sam_note}
              flipX
            />
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 3. LiveLineChart: SVG strokeDashoffset Path Drawing + Glowing Area + Moving Tracker Tooltip
// ============================================================================
export const LiveLineChart: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;

  const rawItems: StoryboardDataItem[] =
    osd.items && osd.items.length >= 3
      ? osd.items.slice(0, 5)
      : [
          { label: "Age 18-24", value: "25 pts", numeric: 25, highlight: false },
          { label: "Age 25-32", value: "30 pts", numeric: 30, highlight: true },
          { label: "Age 33-39", value: "25 pts", numeric: 25, highlight: false },
          { label: "Age 40-44", value: "15 pts", numeric: 15, highlight: false },
          { label: "Age 45+", value: "0 pts", numeric: 0, highlight: false },
        ];

  const chartW = 860;
  const chartH = 440;
  const padL = 70;
  const padR = 45;
  const padT = 58;
  const padB = 64;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const maxY = Math.max(10, ...rawItems.map((it) => Number(it.numeric) || 0)) * 1.15;
  const pts = rawItems.map((it, i) => {
    const x = padL + (i / Math.max(1, rawItems.length - 1)) * plotW;
    const y = padT + plotH - (Math.max(0, Number(it.numeric) || 0) / maxY) * plotH;
    return { x, y, item: it };
  });

  // Build smooth Catmull-Rom / cubic Bezier SVG path through data points
  let linePath = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = (p0.x + p1.x) / 2;
    linePath += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(
    1
  )} L ${pts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  // Smooth drawing progress (frames 8..92)
  const drawProg = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 20, stiffness: 45, mass: 1.1 },
  });
  const pathApproxLen = 1400;

  // Interpolate moving glowing dot position along the piecewise segments
  const segFloat = drawProg * (pts.length - 1);
  const segIdx = Math.min(pts.length - 2, Math.floor(segFloat));
  const segT = segFloat - segIdx;
  const dotX = interpolate(segT, [0, 1], [pts[segIdx].x, pts[segIdx + 1].x]);
  const dotY = interpolate(segT, [0, 1], [pts[segIdx].y, pts[segIdx + 1].y]);
  const dotNum = interpolate(
    segT,
    [0, 1],
    [pts[segIdx].item.numeric, pts[segIdx + 1].item.numeric]
  );

  // Determine display unit suffix/prefix from highlighted item
  const sampleParsed = parseNum(rawItems.find((r) => r.highlight)?.value || rawItems[0].value);
  const liveDotLabel = sampleParsed
    ? `${sampleParsed.prefix}${Math.round(dotNum).toLocaleString("en-AU")}${sampleParsed.suffix}`
    : `${Math.round(dotNum)}`;

  return (
    <div style={STAGE_ADV}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 44,
          height: "100%",
        }}
      >
        {/* Left Editorial Column + Articulated SamRig (38%) */}
        <div
          style={{
            flex: "0 0 38%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            height: 760,
          }}
        >
          <div>
            <KickerBadge text={scene.chapter_label || "LIVE TREND CURVE"} palette={palette} />
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 54,
                lineHeight: 1.05,
                letterSpacing: "-0.02em",
                color: palette.textPrimary,
              }}
            >
              {osd.headline}
            </div>
            {osd.subtitle && (
              <div
                style={{
                  marginTop: 14,
                  fontFamily: STYLE_GUIDE.fontBody,
                  fontWeight: 500,
                  fontSize: 23,
                  lineHeight: 1.36,
                  color: palette.textSecondary,
                }}
              >
                {osd.subtitle}
              </div>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "flex-start", paddingLeft: 12 }}>
            <SamRig
              pose={scene.sam_pose || "thinking_tilt"}
              isSpeaking={isSpeaking}
              palette={palette}
              height={325}
              note={osd.sam_note}
            />
          </div>
        </div>

        {/* Right Live SVG Stroke-Drawn Curve Card (62%) */}
        <div
          style={{
            flex: 1,
            height: 760,
            borderRadius: 34,
            background: palette.cardBg,
            border: `2.5px solid ${palette.cardBorder}`,
            boxShadow: palette.cardShadow,
            padding: "36px 40px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          {/* Live Telemetry Header Row */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              paddingBottom: 16,
              borderBottom: `1.5px solid ${palette.cardBorder}`,
            }}
          >
            <span
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 20,
                letterSpacing: "0.08em",
                color: palette.textSecondary,
                textTransform: "uppercase",
              }}
            >
              LIVE CURVE TRACKER
            </span>
            <div
              style={{
                padding: "8px 22px",
                borderRadius: 999,
                background: palette.accent,
                color: palette.accentFg,
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 26,
              }}
            >
              {osd.primary_stat || liveDotLabel}
            </div>
          </div>

          {/* Live SVG Curve Canvas */}
          <svg
            width={chartW}
            height={chartH}
            viewBox={`0 0 ${chartW} ${chartH}`}
            style={{ width: "100%", height: 510, overflow: "visible" }}
          >
            <defs>
              <linearGradient id="area-glow" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={palette.accent} stopOpacity="0.42" />
                <stop offset="100%" stopColor={palette.accent} stopOpacity="0.02" />
              </linearGradient>
              <clipPath id="area-reveal-clip">
                <rect x="0" y="0" width={padL + plotW * drawProg + 20} height={chartH} />
              </clipPath>
            </defs>

            {/* Horizontal Grid Lines */}
            {[0, 0.25, 0.5, 0.75, 1].map((g, i) => {
              const gy = padT + plotH * (1 - g);
              return (
                <g key={i}>
                  <line
                    x1={padL}
                    y1={gy}
                    x2={padL + plotW}
                    y2={gy}
                    stroke={palette.gridLine}
                    strokeWidth="1.5"
                    strokeDasharray="6 6"
                  />
                  <text
                    x={padL - 14}
                    y={gy + 5}
                    textAnchor="end"
                    fill={palette.textSecondary}
                    fontSize="15"
                    fontWeight="600"
                    fontFamily={STYLE_GUIDE.fontBody}
                  >
                    {Math.round(maxY * g)}
                  </text>
                </g>
              );
            })}

            {/* Glowing Area Fill Under Curve */}
            <path d={areaPath} fill="url(#area-glow)" clipPath="url(#area-reveal-clip)" />

            {/* Live Drawn SVG Stroke Curve */}
            <path
              d={linePath}
              stroke={palette.accent}
              strokeWidth="6.5"
              strokeLinecap="round"
              fill="none"
              strokeDasharray={pathApproxLen}
              strokeDashoffset={pathApproxLen * (1 - drawProg)}
            />

            {/* X-Axis Nodes & Peak Markers */}
            {pts.map((pt, i) => {
              const reached = drawProg >= i / Math.max(1, pts.length - 1) - 0.04;
              return (
                <g key={i}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={pt.item.highlight ? 10 : 6.5}
                    fill={pt.item.highlight ? STYLE_GUIDE.amber : palette.accent}
                    stroke={palette.bg}
                    strokeWidth="3"
                    opacity={reached ? 1 : 0.2}
                  />
                  <text
                    x={pt.x}
                    y={padT + plotH + 34}
                    textAnchor="middle"
                    fill={pt.item.highlight ? palette.accent : palette.textSecondary}
                    fontSize="18"
                    fontWeight="700"
                    fontFamily={STYLE_GUIDE.fontHeading}
                  >
                    {pt.item.label}
                  </text>
                  {pt.item.highlight && reached && (
                    <g transform={`translate(${pt.x}, ${pt.y - 26})`}>
                      <rect x="-72" y="-32" width="144" height="34" rx="17" fill={STYLE_GUIDE.amber} />
                      <text
                        x="0"
                        y="-10"
                        textAnchor="middle"
                        fill={STYLE_GUIDE.navy}
                        fontSize="17"
                        fontWeight="800"
                        fontFamily={STYLE_GUIDE.fontHeading}
                      >
                        PEAK {pt.item.value}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Animated Moving Glowing Dot Tracker + Live Ticking Value Tooltip */}
            <g transform={`translate(${dotX.toFixed(1)}, ${dotY.toFixed(1)})`}>
              <circle cx="0" cy="0" r="22" fill={palette.accent} fillOpacity="0.28" />
              <circle cx="0" cy="0" r="10" fill="#FFFFFF" stroke={palette.accent} strokeWidth="4" />
              <g transform="translate(0, -48)">
                <rect
                  x="-54"
                  y="-16"
                  width="108"
                  height="36"
                  rx="12"
                  fill={STYLE_GUIDE.navy}
                  stroke={palette.accent}
                  strokeWidth="2"
                />
                <text
                  x="0"
                  y="8"
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="19"
                  fontWeight="800"
                  fontFamily={STYLE_GUIDE.fontHeading}
                >
                  {liveDotLabel}
                </text>
              </g>
            </g>
          </svg>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 4. AnimatedBarRace: Elastic Overshoot Bars + Value Roll-Ups + Winner Shimmer Sweep
// ============================================================================
export const AnimatedBarRace: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const items = (osd.items || []).slice(0, 4);
  const maxVal = Math.max(1, ...items.map((it) => Number(it.numeric) || 0));
  const shimmerX = interpolate((frame * 9) % 1100, [0, 1100], [-220, 960]);

  return (
    <div style={STAGE_ADV}>
      <div style={{ display: "flex", alignItems: "center", gap: 44, height: "100%" }}>
        {/* Left Column + Articulated SamRig */}
        <div
          style={{
            flex: "0 0 36%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            height: 760,
          }}
        >
          <div>
            <KickerBadge text={scene.chapter_label || "LEADERBOARD RACE"} palette={palette} />
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 54,
                lineHeight: 1.05,
                color: palette.textPrimary,
              }}
            >
              {osd.headline}
            </div>
            {osd.subtitle && (
              <div
                style={{
                  marginTop: 14,
                  fontFamily: STYLE_GUIDE.fontBody,
                  fontWeight: 500,
                  fontSize: 23,
                  lineHeight: 1.36,
                  color: palette.textSecondary,
                }}
              >
                {osd.subtitle}
              </div>
            )}
          </div>

          <SamRig
            pose={scene.sam_pose || "pointing_at_graph"}
            isSpeaking={isSpeaking}
            palette={palette}
            height={325}
            note={osd.sam_note}
          />
        </div>

        {/* Right Elastic Bar Race Card */}
        <div
          style={{
            flex: 1,
            height: 760,
            borderRadius: 34,
            background: palette.cardBg,
            border: `2.5px solid ${palette.cardBorder}`,
            boxShadow: palette.cardShadow,
            padding: "42px 44px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: items.length <= 3 ? 42 : 28,
          }}
        >
          {items.map((item, idx) => {
            // Elastic overshoot spring!
            const barElastic = spring({
              frame: Math.max(0, frame - 8 - idx * 9),
              fps,
              config: { damping: 8.5, stiffness: 135, mass: 0.8 },
            });
            const rollupProg = spring({
              frame: Math.max(0, frame - 8 - idx * 9),
              fps,
              config: { damping: 18, stiffness: 90 },
            });
            const ratio = item.numeric > 0 ? item.numeric / maxVal : Math.max(0.3, 0.95 - idx * 0.2);
            const widthPct = Math.min(100, Math.max(12, ratio * 100 * barElastic));
            const liveText = formatRollup(item.value || `${item.numeric}`, rollupProg);
            const barBg = item.highlight
              ? palette.accent
              : palette.isLight
              ? "#334155"
              : "#475569";

            return (
              <div key={idx}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 10,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <span
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        background: item.highlight ? palette.accent : palette.accentSoft,
                        color: item.highlight ? palette.accentFg : palette.accent,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 20,
                      }}
                    >
                      #{idx + 1}
                    </span>
                    <span
                      style={{
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 28,
                        color: palette.textPrimary,
                      }}
                    >
                      {item.label}
                    </span>
                  </div>
                  <span
                    style={{
                      fontFamily: STYLE_GUIDE.fontHeading,
                      fontWeight: 800,
                      fontSize: 36,
                      color: item.highlight ? palette.accent : palette.textPrimary,
                    }}
                  >
                    {liveText}
                  </span>
                </div>

                <div
                  style={{
                    height: items.length <= 3 ? 52 : 42,
                    borderRadius: 16,
                    background: palette.isLight ? "rgba(15,23,42,0.08)" : "rgba(248,250,252,0.10)",
                    overflow: "hidden",
                    position: "relative",
                  }}
                >
                  <div
                    style={{
                      width: `${widthPct}%`,
                      height: "100%",
                      borderRadius: 16,
                      background: barBg,
                      position: "relative",
                      overflow: "hidden",
                    }}
                  >
                    {/* Animated Winner Highlight Shimmer Sweep */}
                    {item.highlight && (
                      <div
                        style={{
                          position: "absolute",
                          top: 0,
                          bottom: 0,
                          left: shimmerX,
                          width: 140,
                          background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.45), transparent)",
                          transform: "skewX(-22deg)",
                        }}
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 5. CardFanDeck: 3D-Perspective Fanning Cards with Glass Shimmer Sweep
// ============================================================================
export const CardFanDeck: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const cards = (osd.items || []).slice(0, 3);

  return (
    <div style={STAGE_ADV}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 28 }}>
        <div>
          <KickerBadge text={scene.chapter_label || "3D CARD DECK"} palette={palette} />
          <div
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 56,
              lineHeight: 1.05,
              color: palette.textPrimary,
            }}
          >
            {osd.headline}
          </div>
        </div>
        <SamRig
          pose={scene.sam_pose || "pointing_at_graph"}
          isSpeaking={isSpeaking}
          palette={palette}
          height={215}
          note={osd.sam_note}
          flipX
        />
      </div>

      <div
        style={{
          flex: 1,
          display: "grid",
          gridTemplateColumns: `repeat(${Math.max(2, cards.length)}, 1fr)`,
          gap: 32,
          perspective: 1600,
          alignItems: "stretch",
        }}
      >
        {cards.map((card, idx) => {
          const flip = spring({
            frame: Math.max(0, frame - 8 - idx * 11),
            fps,
            config: { damping: 12, stiffness: 135, mass: 0.78 },
          });
          const rotY = interpolate(flip, [0, 1], [-82, 0]);
          const fanZ = (idx - 1) * 1.8 * flip;
          const shimmer = interpolate((frame - idx * 16 + 120) % 130, [0, 130], [-260, 760]);

          return (
            <div
              key={idx}
              style={{
                borderRadius: 30,
                background: card.highlight ? palette.accent : palette.cardBg,
                border: `2.5px solid ${card.highlight ? palette.accent : palette.cardBorder}`,
                boxShadow: palette.cardShadow,
                padding: "36px 34px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                position: "relative",
                overflow: "hidden",
                transform: `rotateY(${rotY.toFixed(1)}deg) rotate(${fanZ.toFixed(2)}deg) scale(${0.9 + flip * 0.1})`,
                opacity: flip,
              }}
            >
              {/* Animated Glass Shimmer Light Sweep */}
              <div
                style={{
                  position: "absolute",
                  top: -40,
                  bottom: -40,
                  left: shimmer,
                  width: 140,
                  background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.22), transparent)",
                  transform: "skewX(-20deg)",
                  pointerEvents: "none",
                }}
              />

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 22 }}>
                  <span
                    style={{
                      width: 60,
                      height: 60,
                      borderRadius: 18,
                      background: card.highlight ? "rgba(15,23,42,0.22)" : palette.accentSoft,
                      border: `2px solid ${card.highlight ? "rgba(255,255,255,0.45)" : palette.accent}`,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontFamily: STYLE_GUIDE.fontHeading,
                      fontWeight: 800,
                      fontSize: 26,
                      color: card.highlight ? palette.accentFg : palette.accent,
                    }}
                  >
                    0{idx + 1}
                  </span>
                  {card.highlight && (
                    <span
                      style={{
                        padding: "8px 16px",
                        borderRadius: 999,
                        background: "rgba(15,23,42,0.24)",
                        color: palette.accentFg,
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 15,
                        height: 36,
                        display: "inline-flex",
                        alignItems: "center",
                      }}
                    >
                      FEATURED
                    </span>
                  )}
                </div>

                <div
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 38,
                    lineHeight: 1.08,
                    color: card.highlight ? palette.accentFg : palette.textPrimary,
                    marginBottom: 14,
                  }}
                >
                  {card.label}
                </div>
                {card.subtext && (
                  <div
                    style={{
                      fontFamily: STYLE_GUIDE.fontBody,
                      fontWeight: 500,
                      fontSize: 23,
                      lineHeight: 1.38,
                      color: card.highlight ? palette.accentFg : palette.textSecondary,
                    }}
                  >
                    {card.subtext}
                  </div>
                )}
              </div>

              {card.value && (
                <div
                  style={{
                    marginTop: 24,
                    padding: "16px 22px",
                    borderRadius: 18,
                    background: card.highlight ? "rgba(15,23,42,0.20)" : palette.accentSoft,
                    border: `1.5px solid ${card.highlight ? "rgba(255,255,255,0.35)" : palette.accent}`,
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 30,
                    color: card.highlight ? palette.accentFg : palette.accent,
                    textAlign: "center",
                  }}
                >
                  {card.value}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ============================================================================
// 6. FloatingPropCollage: Animated Passport+GRANTED Stamp, Coin, Clock, Plane, Gavel
// ============================================================================
export const FloatingPropCollage: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const propFocus = String(osd.prop_focus || "passport_stamp").toLowerCase();

  const stampSlam = spring({
    frame: Math.max(0, frame - 24),
    fps,
    config: { damping: 9, stiffness: 260, mass: 0.7 },
  });
  const inkRing = Math.max(0, Math.min(1, (frame - 28) / 22));
  const coinSpinX = Math.max(0.24, Math.abs(Math.cos(frame * 0.14)));
  const planeT = Math.min(1, frame / 90);
  const [px, py] = quadBezier(planeT, [36, 158], [290, 12], [540, 86]);
  const minuteAngle = frame * 3.8;
  const hourAngle = frame * 0.45;
  const gavelSwing = -35 + spring({ frame: Math.max(0, frame - 18), fps, config: { damping: 8, stiffness: 240 } }) * 42;

  return (
    <div style={STAGE_ADV}>
      <div style={{ display: "flex", alignItems: "center", gap: 46, height: "100%" }}>
        {/* Left Animated Vector Prop Theater (48%) */}
        <div
          style={{
            flex: "0 0 48%",
            height: 760,
            borderRadius: 34,
            background: palette.cardBg,
            border: `2.5px solid ${palette.accent}`,
            boxShadow: palette.cardShadow,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            position: "relative",
            overflow: "hidden",
          }}
        >
          <svg width="580" height="520" viewBox="0 0 580 520" style={{ overflow: "visible" }}>
            {propFocus === "ticking_clock" ? (
              <g transform="translate(290, 260)">
                <circle cx="0" cy="0" r="165" fill={palette.bgSubtle} stroke={palette.accent} strokeWidth="10" />
                <circle cx="0" cy="0" r="142" stroke={palette.cardBorder} strokeWidth="3" strokeDasharray="8 16" fill="none" />
                <line x1="0" y1="0" x2="0" y2="-82" stroke={palette.textPrimary} strokeWidth="10" strokeLinecap="round" transform={`rotate(${hourAngle})`} />
                <line x1="0" y1="0" x2="0" y2="-118" stroke={palette.accent} strokeWidth="6" strokeLinecap="round" transform={`rotate(${minuteAngle})`} />
                <circle cx="0" cy="0" r="14" fill={STYLE_GUIDE.amber} />
              </g>
            ) : propFocus === "spinning_coin" ? (
              <g transform={`translate(290, ${250 + Math.sin(frame / 10) * 14})`}>
                <ellipse cx="0" cy="0" rx={140 * coinSpinX} ry="140" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="10" />
                <ellipse cx="0" cy="0" rx={112 * coinSpinX} ry="112" fill="none" stroke="#B45309" strokeWidth="4" strokeDasharray="10 8" />
                <text x="0" y="34" textAnchor="middle" fill="#0F172A" fontSize="110" fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading} transform={`scale(${coinSpinX}, 1)`}>
                  $
                </text>
              </g>
            ) : propFocus === "gavel" ? (
              <g transform="translate(290, 290)">
                <rect x="-120" y="90" width="240" height="32" rx="14" fill="#475569" stroke={palette.accent} strokeWidth="3" />
                <g transform={`rotate(${gavelSwing} 80 40)`}>
                  <rect x="-20" y="18" width="180" height="22" rx="10" fill="#B45309" />
                  <rect x="-90" y="-42" width="104" height="68" rx="14" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="3" />
                </g>
              </g>
            ) : (
              /* Flagship Prop: Australian Passport + Slamming GRANTED Stamp + Ink Spread Ring + Flying Aeroplane */
              <g>
                {/* Stylized Navy Australian Passport Book */}
                <g transform={`translate(142, ${142 + Math.sin(frame / 14) * 6})`}>
                  <rect x="0" y="0" width="296" height="346" rx="22" fill="#0F172A" stroke={STYLE_GUIDE.amber} strokeWidth="4" />
                  <rect x="18" y="18" width="260" height="310" rx="14" fill="none" stroke={STYLE_GUIDE.amber} strokeWidth="1.5" strokeOpacity="0.45" />
                  <text x="148" y="84" textAnchor="middle" fill={STYLE_GUIDE.amber} fontSize="22" fontWeight="800" letterSpacing="4" fontFamily={STYLE_GUIDE.fontHeading}>
                    AUSTRALIA
                  </text>
                  {/* Stylized Southern Cross Emblem */}
                  <circle cx="148" cy="174" r="52" fill="none" stroke={STYLE_GUIDE.amber} strokeWidth="2.5" strokeDasharray="6 6" />
                  <circle cx="148" cy="144" r="6" fill={STYLE_GUIDE.amber} />
                  <circle cx="148" cy="204" r="7" fill={STYLE_GUIDE.amber} />
                  <circle cx="122" cy="172" r="5.5" fill={STYLE_GUIDE.amber} />
                  <circle cx="174" cy="168" r="5.5" fill={STYLE_GUIDE.amber} />
                  <text x="148" y="280" textAnchor="middle" fill="#F8FAFC" fontSize="20" fontWeight="700" letterSpacing="5" fontFamily={STYLE_GUIDE.fontHeading}>
                    PASSPORT
                  </text>

                  {/* Expanding Ink-Spread Ring on Stamp Slam */}
                  {frame >= 28 && (
                    <circle
                      cx="152"
                      cy="202"
                      r={24 + inkRing * 120}
                      stroke={STYLE_GUIDE.mint}
                      strokeWidth={6 * (1 - inkRing) + 1}
                      fill="none"
                      opacity={1 - inkRing}
                    />
                  )}

                  {/* Slamming Emerald GRANTED Rubber Stamp */}
                  <g
                    transform={`translate(152, 202) rotate(-14) scale(${interpolate(stampSlam, [0, 1], [2.2, 1.0]).toFixed(3)})`}
                    opacity={stampSlam}
                  >
                    <rect x="-112" y="-36" width="224" height="72" rx="14" fill="rgba(16, 185, 129, 0.22)" stroke={STYLE_GUIDE.mint} strokeWidth="6" />
                    <text x="0" y="12" textAnchor="middle" fill={STYLE_GUIDE.mint} fontSize="34" fontWeight="800" letterSpacing="4" fontFamily={STYLE_GUIDE.fontHeading}>
                      GRANTED
                    </text>
                  </g>
                </g>

                {/* Dashed Sky Flight Arc + Crisp Vector Aeroplane Soaring Cleanly Above Passport */}
                <path d="M36 158 Q290 12 540 86" stroke={STYLE_GUIDE.amber} strokeWidth="3" strokeDasharray="10 8" fill="none" opacity="0.65" />
                <g transform={`translate(${px.toFixed(1)}, ${py.toFixed(1)}) rotate(-10)`}>
                  <path d="M-24 0 L18 -8 L26 0 L18 8 Z M-6 -4 L-18 -20 L-6 -18 L6 -4 Z M-6 4 L-18 20 L-6 18 L6 4 Z" fill={STYLE_GUIDE.amber} stroke="#FFFFFF" strokeWidth="1.5" />
                </g>
              </g>
            )}
          </svg>
        </div>

        {/* Right Column: Headline + Booster Chips + Articulated SamRig */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", height: 760 }}>
          <div>
            <KickerBadge text={scene.chapter_label || "KEY BOOSTERS"} palette={palette} />
            <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 52, lineHeight: 1.06, color: palette.textPrimary }}>
              {osd.headline}
            </div>
            {osd.subtitle && (
              <div style={{ marginTop: 12, fontFamily: STYLE_GUIDE.fontBody, fontWeight: 500, fontSize: 23, lineHeight: 1.35, color: palette.textSecondary }}>
                {osd.subtitle}
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 24 }}>
              {(osd.items || []).slice(0, 3).map((item, idx) => {
                const snap = spring({ frame: Math.max(0, frame - 10 - idx * 9), fps, config: { damping: 12, stiffness: 210 } });
                return (
                  <div
                    key={idx}
                    style={{
                      padding: "16px 22px",
                      borderRadius: 20,
                      background: palette.cardBg,
                      border: `2px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      transform: `translateX(${(1 - snap) * 36}px)`,
                      opacity: snap,
                    }}
                  >
                    <div>
                      <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 25, color: palette.textPrimary }}>
                        {item.label}
                      </div>
                      {item.subtext && (
                        <div style={{ fontFamily: STYLE_GUIDE.fontBody, fontWeight: 500, fontSize: 19, color: palette.textSecondary }}>
                          {item.subtext}
                        </div>
                      )}
                    </div>
                    <div
                      style={{
                        padding: "9px 18px",
                        borderRadius: 14,
                        background: item.highlight ? palette.accent : palette.accentSoft,
                        color: item.highlight ? palette.accentFg : palette.accent,
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 24,
                      }}
                    >
                      {item.value}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <SamRig
              pose={scene.sam_pose || "celebrating"}
              isSpeaking={isSpeaking}
              palette={palette}
              height={240}
              note={osd.sam_note}
              flipX
            />
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 7. SplitTimeline: Continuous SVG Rail Drawing Forward + Popping Milestone Nodes
// ============================================================================
export const SplitTimeline: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const nodes = (osd.items || []).slice(0, 4);

  const railProg = spring({
    frame: Math.max(0, frame - 6),
    fps,
    config: { damping: 18, stiffness: 50, mass: 1.0 },
  });

  return (
    <div style={STAGE_ADV}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 22 }}>
        <div>
          <KickerBadge text={scene.chapter_label || "STEP-BY-STEP TIMELINE"} palette={palette} />
          <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 54, lineHeight: 1.05, color: palette.textPrimary }}>
            {osd.headline}
          </div>
        </div>
        <SamRig
          pose={scene.sam_pose || "walking_in"}
          isSpeaking={isSpeaking}
          palette={palette}
          height={210}
          note={osd.sam_note}
          flipX
        />
      </div>

      {/* Continuous Horizontal Timeline Rail + Alternating Milestone Cards */}
      <div
        style={{
          flex: 1,
          borderRadius: 34,
          background: palette.cardBg,
          border: `2.5px solid ${palette.cardBorder}`,
          boxShadow: palette.cardShadow,
          padding: "36px 48px",
          position: "relative",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
        }}
      >
        {/* SVG Drawn Glowing Horizontal Rail */}
        <svg
          width="1660"
          height="50"
          viewBox="0 0 1660 50"
          style={{ position: "absolute", left: 48, right: 48, top: "50%", transform: "translateY(-50%)", width: "calc(100% - 96px)" }}
        >
          <line x1="40" y1="25" x2="1620" y2="25" stroke={palette.cardBorder} strokeWidth="8" strokeLinecap="round" />
          <line
            x1="40"
            y1="25"
            x2="1620"
            y2="25"
            stroke={palette.accent}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray="1580"
            strokeDashoffset={1580 * (1 - railProg)}
          />
          {/* Traveling Active Beacon */}
          <circle cx={40 + 1580 * railProg} cy="25" r="14" fill={STYLE_GUIDE.amber} stroke="#FFFFFF" strokeWidth="3.5" />
        </svg>

        {/* Nodes Grid */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${Math.max(2, nodes.length)}, 1fr)`,
            gap: 28,
            height: "100%",
            position: "relative",
            zIndex: 8,
          }}
        >
          {nodes.map((node, idx) => {
            const pop = spring({
              frame: Math.max(0, frame - 12 - idx * 14),
              fps,
              config: { damping: 11, stiffness: 195 },
            });
            const isTop = idx % 2 === 0;
            return (
              <div
                key={idx}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: isTop ? "flex-start" : "flex-end",
                  alignItems: "center",
                  position: "relative",
                }}
              >
                {/* Milestone Node Dot on Center Rail */}
                <div
                  style={{
                    position: "absolute",
                    top: "50%",
                    left: "50%",
                    transform: `translate(-50%, -50%) scale(${pop})`,
                    width: 44,
                    height: 44,
                    borderRadius: "50%",
                    background: node.highlight ? palette.accent : STYLE_GUIDE.navy,
                    border: `4px solid ${palette.accent}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 18,
                    color: node.highlight ? palette.accentFg : "#FFFFFF",
                  }}
                >
                  {idx + 1}
                </div>

                {/* Milestone Card */}
                <div
                  style={{
                    width: "100%",
                    padding: "22px 24px",
                    borderRadius: 22,
                    background: node.highlight ? palette.accentSoft : palette.bgSubtle,
                    border: `2px solid ${node.highlight ? palette.accent : palette.cardBorder}`,
                    transform: `translateY(${(1 - pop) * (isTop ? -24 : 24)}px)`,
                    opacity: pop,
                  }}
                >
                  <div
                    style={{
                      fontFamily: STYLE_GUIDE.fontHeading,
                      fontWeight: 800,
                      fontSize: 24,
                      color: palette.accent,
                      marginBottom: 6,
                    }}
                  >
                    {node.value}
                  </div>
                  <div
                    style={{
                      fontFamily: STYLE_GUIDE.fontHeading,
                      fontWeight: 800,
                      fontSize: 25,
                      color: palette.textPrimary,
                      marginBottom: 6,
                    }}
                  >
                    {node.label}
                  </div>
                  {node.subtext && (
                    <div
                      style={{
                        fontFamily: STYLE_GUIDE.fontBody,
                        fontWeight: 500,
                        fontSize: 19,
                        lineHeight: 1.3,
                        color: palette.textSecondary,
                      }}
                    >
                      {node.subtext}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
