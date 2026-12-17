import React from "react";
import {
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  CartoonSceneType,
  COLORS,
  FONTS,
  InfographicSlide,
  TrendDirection,
  WordTiming,
} from "../types";

export interface ScheduledCueHit {
  id: string;
  slideIdx: number;
  startFrame: number;
  sceneType: CartoonSceneType;
  triggerWord: string;
}

function normalizeWord(word: string): string {
  return (word || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Compute word-synced trigger timestamps for pop SFX and dynamic scene accents.
 */
export function computeCueSchedule(
  slides: InfographicSlide[],
  sceneStarts: number[],
  slideDurations: number[],
  wordTimings: WordTiming[],
  fps: number
): ScheduledCueHit[] {
  const hits: ScheduledCueHit[] = [];

  for (let sIdx = 0; sIdx < slides.length; sIdx++) {
    const slide = slides[sIdx];
    const cues = (slide.sticker_cues || []).slice(0, 2);
    const slideStart = sceneStarts[sIdx + 1] ?? 0;
    const nextStart = sceneStarts[sIdx + 2] ?? slideStart + slideDurations[sIdx];
    const winStartSec = (slideStart - 10) / fps;
    const winEndSec = (nextStart - 16) / fps;

    cues.forEach((cue, cIdx) => {
      const needle = normalizeWord(cue.trigger_word);
      let hitFrame: number | null = null;
      if (needle.length >= 2 && wordTimings.length > 0) {
        const found = wordTimings.find((w) => {
          const wt = normalizeWord(w.text);
          const match =
            wt === needle ||
            (needle.length >= 4 && (wt.startsWith(needle) || needle.startsWith(wt)));
          return match && w.start >= winStartSec && w.start <= winEndSec;
        });
        if (found) {
          hitFrame = Math.max(slideStart + 4, Math.min(nextStart - 24, Math.round(found.start * fps)));
        }
      }
      if (hitFrame === null) {
        hitFrame = slideStart + (cIdx === 0 ? 8 : Math.floor(slideDurations[sIdx] * 0.45));
      }
      hits.push({
        id: `hit-${sIdx}-${cIdx}`,
        slideIdx: sIdx,
        startFrame: hitFrame,
        sceneType: cue.scene_type,
        triggerWord: cue.trigger_word,
      });
    });
  }

  return hits;
}

// ---------- FULL-BLEED KEN BURNS REAL NEWS PHOTO HERO ----------

const SLIDE_TINT_OVERLAYS = [
  "linear-gradient(135deg, rgba(20, 184, 166, 0.08) 0%, transparent 55%, rgba(15, 23, 42, 0.25) 100%)",
  "linear-gradient(135deg, rgba(245, 158, 11, 0.12) 0%, transparent 50%, rgba(15, 23, 42, 0.30) 100%)",
  "linear-gradient(135deg, rgba(56, 189, 248, 0.12) 0%, transparent 50%, rgba(15, 23, 42, 0.28) 100%)",
  "linear-gradient(135deg, rgba(251, 113, 133, 0.11) 0%, transparent 50%, rgba(15, 23, 42, 0.30) 100%)",
];

const NewsPhotoHero: React.FC<{
  newsPhotoFile: string;
  slideNumber: number;
  trend: TrendDirection;
  frame: number;
  fps: number;
}> = ({ newsPhotoFile, slideNumber, trend, frame, fps }) => {
  // Varied, gentle Ken Burns motion per slide with mathematically safe pan bounds
  // so object-fit: cover + object-position: center NEVER exposes blank edges.
  const mode = (slideNumber - 1) % 4;
  const progress = interpolate(frame, [0, 220], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const scale =
    mode === 0
      ? interpolate(progress, [0, 1], [1.02, 1.08])
      : mode === 1
      ? interpolate(progress, [0, 1], [1.08, 1.02])
      : mode === 2
      ? interpolate(progress, [0, 1], [1.03, 1.09])
      : interpolate(progress, [0, 1], [1.09, 1.03]);
  const panX =
    mode === 0
      ? interpolate(progress, [0, 1], [4, -4])
      : mode === 1
      ? interpolate(progress, [0, 1], [-4, 4])
      : mode === 2
      ? interpolate(progress, [0, 1], [5, -3])
      : interpolate(progress, [0, 1], [-3, 5]);
  const panY =
    mode % 2 === 0
      ? interpolate(progress, [0, 1], [3, -3])
      : interpolate(progress, [0, 1], [-3, 3]);

  const scanY = (frame * 4.5) % 484;
  const stampSpring = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 10, stiffness: 200 },
  });

  const trendColor =
    trend === "up"
      ? COLORS.tealBright
      : trend === "down"
      ? COLORS.coral
      : COLORS.amberBright;
  const trendLabel =
    trend === "up"
      ? "▲ SURGING"
      : trend === "down"
      ? "▼ DROPPING"
      : "● LIVE COVERAGE";

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <Img
        src={staticFile(newsPhotoFile)}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          objectPosition: "center",
          transform: `scale(${scale}) translate(${panX}px, ${panY}px)`,
          transformOrigin: "center center",
          filter:
            mode === 1
              ? "contrast(1.09) saturate(1.10)"
              : mode === 2
              ? "contrast(1.08) saturate(1.04) brightness(0.98)"
              : "contrast(1.07) saturate(1.07)",
        }}
      />

      {/* Subtle per-slide editorial tint so reused main story photos feel fresh across slides */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: SLIDE_TINT_OVERLAYS[mode],
        }}
      />

      {/* Cinematic top & bottom editorial gradient vignette */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "linear-gradient(180deg, rgba(7,12,24,0.42) 0%, rgba(7,12,24,0.05) 35%, rgba(7,12,24,0.12) 68%, rgba(7,12,24,0.72) 100%)",
        }}
      />

      {/* Subtle halftone / broadcast scan line sweep */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: scanY,
          height: 3,
          background:
            "linear-gradient(90deg, transparent, rgba(45, 212, 191, 0.36), transparent)",
        }}
      />

      {/* Clean Top-Left Status Stamp (no duplicate stat figure) */}
      <div
        style={{
          position: "absolute",
          top: 18,
          left: 20,
          display: "inline-flex",
          alignItems: "center",
          gap: 8,
          padding: "7px 16px",
          borderRadius: 999,
          background: "rgba(9, 15, 30, 0.84)",
          border: `2px solid ${trendColor}`,
          boxShadow: `0 6px 18px rgba(0,0,0,0.45), 0 0 16px ${trendColor}38`,
          transform: `scale(${stampSpring})`,
        }}
      >
        <span
          style={{
            fontFamily: FONTS.display,
            fontWeight: 800,
            fontSize: 19,
            color: trendColor,
            letterSpacing: "0.08em",
          }}
        >
          {trendLabel}
        </span>
      </div>
    </div>
  );
};

// ---------- 13 FULL-BLEED LAYERED ILLUSTRATED SVG CARTOON MINI-SCENES (976 x 580) ----------

const CricketSportsScene: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  const batCycle = (frame % 75) / 75;
  const batSwing =
    batCycle < 0.25
      ? interpolate(batCycle, [0, 0.25], [-48, 36])
      : interpolate(batCycle, [0.25, 0.65, 1], [36, -12, -48]);
  const ballProg = interpolate(batCycle, [0.18, 0.95], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const ballX = interpolate(ballProg, [0, 1], [345, 860]);
  const ballY = 390 - Math.sin(ballProg * Math.PI) * 245 - ballProg * 95;
  const flashPop = spring({
    frame: Math.max(0, (frame % 75) - 14),
    fps,
    config: { damping: 9, stiffness: 220 },
  });
  const shimmer = 0.72 + 0.28 * Math.sin(frame / 4);

  return (
    <svg width="976" height="580" viewBox="0 0 976 580">
      <defs>
        <linearGradient id="cr-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#09132A" />
          <stop offset="62%" stopColor="#162A52" />
          <stop offset="100%" stopColor="#0F766E" />
        </linearGradient>
        <linearGradient id="cr-turf" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0D9488" />
          <stop offset="100%" stopColor="#065F46" />
        </linearGradient>
      </defs>

      {/* Night Stadium Sky */}
      <rect width="976" height="580" fill="url(#cr-sky)" />

      {/* Stadium Floodlight Beams */}
      <polygon points="120,76 470,410 210,420" fill="rgba(251, 191, 36, 0.10)" />
      <polygon points="856,76 506,410 766,420" fill="rgba(45, 212, 191, 0.11)" />

      {/* Floodlight Towers */}
      {[100, 836].map((tx, idx) => (
        <g key={idx}>
          <rect x={tx + 14} y="92" width="12" height="230" fill="#334155" />
          <rect x={tx - 16} y="56" width="72" height="40" rx="8" fill="#1E293B" stroke={COLORS.amberBright} strokeWidth="3" />
          {[0, 1, 2, 3].map((li) => (
            <circle key={li} cx={tx - 2 + li * 15} cy="76" r="5" fill="#FEF08A" opacity={shimmer} />
          ))}
        </g>
      ))}

      {/* Stadium Bowl & Crowd Silhouette */}
      <path d="M 0 325 Q 488 228 976 325 V 385 H 0 Z" fill="#1E293B" stroke="#334155" strokeWidth="3" />
      {Array.from({ length: 24 }).map((_, i) => (
        <circle
          key={i}
          cx={36 + i * 40}
          cy={296 + Math.sin(i * 0.6) * 14 + (i % 2) * 8}
          r="7"
          fill={i % 3 === 0 ? COLORS.amber : i % 2 === 0 ? COLORS.tealBright : "#64748B"}
          opacity="0.55"
        />
      ))}

      {/* Lush Oval Turf & Pitch Strip */}
      <ellipse cx="488" cy="495" rx="620" ry="185" fill="url(#cr-turf)" stroke={COLORS.tealBright} strokeWidth="4" />
      <polygon points="390,340 586,340 695,580 281,580" fill="#D6B485" opacity="0.92" />
      <line x1="355" y1="425" x2="621" y2="425" stroke={COLORS.white} strokeWidth="5" />

      {/* Wooden Wicket Stumps & Bails */}
      <g transform="translate(196, 315)">
        <rect x="0" y="0" width="14" height="142" rx="5" fill={COLORS.amberBright} stroke="#78350F" strokeWidth="2.5" />
        <rect x="26" y="0" width="14" height="142" rx="5" fill={COLORS.amberBright} stroke="#78350F" strokeWidth="2.5" />
        <rect x="52" y="0" width="14" height="142" rx="5" fill={COLORS.amberBright} stroke="#78350F" strokeWidth="2.5" />
        <rect x="-2" y="-10" width="32" height="10" rx="4" fill={COLORS.white} />
        <rect x="34" y="-10" width="32" height="10" rx="4" fill={COLORS.white} />
      </g>

      {/* Swinging Cricket Bat */}
      <g transform={`translate(330, 392) rotate(${batSwing})`}>
        <rect x="-8" y="-128" width="16" height="52" rx="6" fill={COLORS.tealBright} stroke={COLORS.white} strokeWidth="2.5" />
        <rect x="-20" y="-76" width="40" height="122" rx="10" fill="#FDE68A" stroke="#92400E" strokeWidth="3.5" />
        <line x1="0" y1="-70" x2="0" y2="40" stroke="#D97706" strokeWidth="3" />
      </g>

      {/* Glowing Ball Arc Trail */}
      <path
        d="M 345 390 Q 595 95 860 295"
        fill="none"
        stroke={COLORS.amberBright}
        strokeWidth="6"
        strokeDasharray="16 14"
        opacity="0.78"
      />

      {/* Animated Red Leather Cricket Ball + Sparkles */}
      <g transform={`translate(${ballX}, ${ballY})`}>
        <circle r="30" fill={COLORS.coral} opacity="0.28" />
        <circle r="19" fill="#DC2626" stroke={COLORS.white} strokeWidth="3.5" />
        <path d="M -12 -10 Q 0 0 12 10" stroke={COLORS.white} strokeWidth="2.5" strokeDasharray="4 3" fill="none" />
      </g>

      {/* Comic Burst Impact Badge */}
      <g transform={`translate(740, 148) scale(${0.82 + flashPop * 0.2}) rotate(-6)`}>
        <polygon
          points="0,-54 18,-22 56,-34 36,-4 68,18 28,22 32,56 0,34 -32,56 -28,22 -68,18 -36,-4 -56,-34 -18,-22"
          fill={COLORS.amber}
          stroke={COLORS.white}
          strokeWidth="4"
        />
        <text
          x="0"
          y="9"
          textAnchor="middle"
          fill={COLORS.bgNavy}
          fontSize="24"
          fontWeight="900"
          fontFamily={FONTS.display}
        >
          CLUTCH!
        </text>
      </g>
    </svg>
  );
};

const BusOrCarScene: React.FC<{ frame: number; isBus: boolean }> = ({ frame, isBus }) => {
  const loop = (frame % 150) / 150;
  const vx = interpolate(loop, [0, 0.2, 0.8, 1], [-320, 240, 420, 1040]);
  const wheelAngle = frame * (isBus ? 18 : 24);
  const bounce = Math.sin(frame * 0.7) * 2.5;
  const dashOffset = (frame * 18) % 80;
  const skylineShift = (frame * 1.1) % 320;

  return (
    <svg width="976" height="580" viewBox="0 0 976 580">
      <defs>
        <linearGradient id="road-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0A142C" />
          <stop offset="68%" stopColor="#1E3A5F" />
          <stop offset="100%" stopColor="#0F172A" />
        </linearGradient>
      </defs>
      <rect width="976" height="580" fill="url(#road-sky)" />

      {/* Subtle Horizon Glow */}
      <ellipse cx="488" cy="360" rx="460" ry="110" fill={COLORS.amber} opacity="0.14" />

      {/* Scrolling Australian City Skyline */}
      <g transform={`translate(${-skylineShift}, 0)`} opacity="0.88">
        {[0, 320, 640, 960].map((ox) => (
          <g key={ox} transform={`translate(${ox}, 0)`}>
            <rect x="20" y="170" width="66" height="205" rx="6" fill="#172542" stroke="#334155" strokeWidth="2" />
            <rect x="98" y="120" width="74" height="255" rx="6" fill="#1E293B" stroke="#334155" strokeWidth="2" />
            <rect x="184" y="205" width="58" height="170" rx="6" fill="#172542" stroke="#334155" strokeWidth="2" />
            <rect x="252" y="150" width="56" height="225" rx="6" fill="#1E293B" stroke="#334155" strokeWidth="2" />
            {/* Lit windows */}
            {[140, 175, 210, 245].map((wy) => (
              <g key={wy} fill={COLORS.amberBright} opacity="0.55">
                <rect x="114" y={wy} width="12" height="16" rx="2" />
                <rect x="142" y={wy} width="12" height="16" rx="2" />
              </g>
            ))}
          </g>
        ))}
      </g>

      {/* Multi-Lane Highway */}
      <rect x="0" y="375" width="976" height="205" fill="#0F172A" />
      <line x1="0" y1="378" x2="976" y2="378" stroke={COLORS.tealBright} strokeWidth="4" />
      <line
        x1="0"
        y1="472"
        x2="976"
        y2="472"
        stroke={COLORS.amber}
        strokeWidth="8"
        strokeDasharray="44 36"
        strokeDashoffset={dashOffset}
        strokeLinecap="round"
      />

      {/* Vehicle */}
      {isBus ? (
        <g transform={`translate(${vx}, ${252 + bounce})`}>
          {[0, 1, 2].map((i) => {
            const p = ((frame + i * 9) % 27) / 27;
            return (
              <circle key={i} cx={-20 - p * 75} cy={145 - p * 26} r={10 + p * 16} fill={COLORS.muted} opacity={(1 - p) * 0.45} />
            );
          })}
          <polygon points="340,122 490,82 490,178 340,148" fill="rgba(251, 191, 36, 0.22)" />
          <rect x="0" y="18" width="342" height="148" rx="24" fill={COLORS.teal} stroke={COLORS.white} strokeWidth="5" />
          <rect x="5" y="106" width="332" height="26" fill={COLORS.amber} />
          <rect x="90" y="4" width="136" height="16" rx="7" fill={COLORS.surfaceSlate} stroke={COLORS.tealBright} strokeWidth="3" />
          {[26, 92, 158, 224].map((wx) => (
            <rect key={wx} x={wx} y="40" width="52" height="50" rx="8" fill="#0F172A" stroke="#38BDF8" strokeWidth="3" />
          ))}
          <path d="M290 40 H326 Q336 40 336 54 V96 H290 Z" fill="#0F172A" stroke="#38BDF8" strokeWidth="3" />
          {[76, 266].map((cx) => (
            <g key={cx} transform={`translate(${cx}, 168)`}>
              <circle r="32" fill="#0F172A" stroke={COLORS.white} strokeWidth="5" />
              <g transform={`rotate(${wheelAngle})`}>
                <circle r="13" fill={COLORS.amber} />
                <line x1="-22" y1="0" x2="22" y2="0" stroke={COLORS.white} strokeWidth="4" />
                <line x1="0" y1="-22" x2="0" y2="22" stroke={COLORS.white} strokeWidth="4" />
              </g>
            </g>
          ))}
        </g>
      ) : (
        <g transform={`translate(${vx}, ${300 + bounce})`}>
          <line x1="-88" y1="48" x2="-16" y2="48" stroke={COLORS.tealBright} strokeWidth="5" strokeLinecap="round" opacity="0.7" />
          <line x1="-120" y1="80" x2="-28" y2="80" stroke={COLORS.amber} strokeWidth="4" strokeLinecap="round" opacity="0.65" />
          <polygon points="282,84 440,52 440,136 282,110" fill="rgba(251, 191, 36, 0.26)" />
          <path
            d="M20 116 L34 62 L80 18 H190 L238 62 L278 72 Q292 78 292 98 V116 Z"
            fill={COLORS.sky}
            stroke={COLORS.white}
            strokeWidth="5"
            strokeLinejoin="round"
          />
          <path d="M86 30 H134 V64 H52 Z" fill={COLORS.bgNavy} stroke={COLORS.tealBright} strokeWidth="3" />
          <path d="M146 30 H184 L220 64 H146 Z" fill={COLORS.bgNavy} stroke={COLORS.tealBright} strokeWidth="3" />
          <rect x="24" y="90" width="262" height="10" rx="5" fill={COLORS.amber} />
          {[80, 224].map((cx) => (
            <g key={cx} transform={`translate(${cx}, 122)`}>
              <circle r="29" fill="#0F172A" stroke={COLORS.white} strokeWidth="5" />
              <g transform={`rotate(${wheelAngle})`}>
                <circle r="11" fill={COLORS.tealBright} />
                <line x1="-20" y1="0" x2="20" y2="0" stroke={COLORS.white} strokeWidth="3.5" />
                <line x1="0" y1="-20" x2="0" y2="20" stroke={COLORS.white} strokeWidth="3.5" />
              </g>
            </g>
          ))}
        </g>
      )}
    </svg>
  );
};

const StormWeatherScene: React.FC<{ frame: number }> = ({ frame }) => {
  const cloudShift = Math.sin(frame / 16) * 26;
  const flash = frame % 42 === 14 || frame % 42 === 15 ? 0.92 : 0;

  return (
    <svg width="976" height="580" viewBox="0 0 976 580">
      <defs>
        <linearGradient id="st-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#090F24" />
          <stop offset="65%" stopColor="#1E293B" />
          <stop offset="100%" stopColor="#0E3A53" />
        </linearGradient>
      </defs>
      <rect width="976" height="580" fill="url(#st-sky)" />
      {flash > 0 && <rect width="976" height="580" fill="#FEF08A" opacity="0.14" />}

      {/* Slanted Raindrops */}
      {Array.from({ length: 28 }).map((_, i) => {
        const prog = (frame * 0.055 + i * 0.13) % 1;
        const startX = 60 + (i % 14) * 70 + (i >= 14 ? 32 : 0);
        const x = startX - prog * 68;
        const y = 175 + prog * 345;
        return (
          <line
            key={i}
            x1={x}
            y1={y}
            x2={x - 14}
            y2={y + 34}
            stroke={i % 2 === 0 ? COLORS.sky : COLORS.tealBright}
            strokeWidth="4.5"
            strokeLinecap="round"
            opacity={0.82 * (1 - prog * 0.35)}
          />
        );
      })}

      {/* Water Surface & Ripples */}
      <rect x="0" y="486" width="976" height="94" fill="rgba(14, 116, 144, 0.35)" />
      {[180, 410, 640, 820].map((rx, idx) => {
        const rp = ((frame + idx * 11) % 32) / 32;
        return (
          <ellipse
            key={idx}
            cx={rx}
            cy="526"
            rx={18 + rp * 66}
            ry={5 + rp * 15}
            fill="none"
            stroke={COLORS.sky}
            strokeWidth="3.5"
            opacity={(1 - rp) * 0.72}
          />
        );
      })}

      {/* Jagged Lightning Bolt */}
      {flash > 0 && (
        <polygon
          points="510,185 456,310 506,310 470,455 566,286 516,286"
          fill={COLORS.amberBright}
          stroke={COLORS.white}
          strokeWidth="3"
        />
      )}

      {/* Layered Storm Clouds */}
      <g transform={`translate(${cloudShift}, 0)`}>
        <g transform="translate(80, 48)">
          <circle cx="110" cy="94" r="64" fill="#334155" />
          <circle cx="205" cy="68" r="80" fill="#475569" />
          <circle cx="315" cy="84" r="68" fill="#334155" />
          <circle cx="405" cy="96" r="56" fill="#475569" />
          <rect x="102" y="92" width="315" height="68" rx="34" fill="#475569" />
        </g>
        <g transform="translate(420, 74)">
          <circle cx="96" cy="84" r="58" fill="#1E293B" stroke={COLORS.sky} strokeWidth="3.5" />
          <circle cx="190" cy="62" r="76" fill="#334155" stroke={COLORS.sky} strokeWidth="3.5" />
          <circle cx="292" cy="76" r="62" fill="#1E293B" stroke={COLORS.sky} strokeWidth="3.5" />
          <rect x="90" y="80" width="212" height="64" rx="32" fill="#334155" />
        </g>
      </g>
    </svg>
  );
};

const PlaneFlyingScene: React.FC<{ frame: number }> = ({ frame }) => {
  const loop = (frame % 135) / 135;
  const px = interpolate(loop, [0, 1], [-100, 1080]);
  const py = interpolate(loop, [0, 1], [440, 96]);

  return (
    <svg width="976" height="580" viewBox="0 0 976 580">
      <defs>
        <linearGradient id="pl-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0B1938" />
          <stop offset="65%" stopColor="#164E63" />
          <stop offset="100%" stopColor="#0F172A" />
        </linearGradient>
        <clipPath id="pl-trail">
          <rect x="0" y="0" width={Math.max(0, px)} height="580" />
        </clipPath>
      </defs>
      <rect width="976" height="580" fill="url(#pl-sky)" />

      {/* Layered Drifting Clouds */}
      <g opacity="0.28" transform={`translate(${-(frame * 1.4) % 300}, 0)`}>
        {[120, 480, 820].map((cx, i) => (
          <g key={i} transform={`translate(${cx}, ${130 + (i % 2) * 210})`}>
            <circle cx="48" cy="30" r="28" fill={COLORS.white} />
            <circle cx="88" cy="24" r="36" fill={COLORS.white} />
            <circle cx="132" cy="32" r="26" fill={COLORS.white} />
            <rect x="44" y="28" width="92" height="30" rx="15" fill={COLORS.white} />
          </g>
        ))}
      </g>

      {/* Distant Coastline Silhouette */}
      <path d="M 0 510 Q 240 455 490 495 T 976 470 V 580 H 0 Z" fill="#0F172A" opacity="0.88" />

      {/* Glowing Dotted Flight Path */}
      <path
        d="M -80 445 Q 420 295 1040 105"
        fill="none"
        stroke={COLORS.amberBright}
        strokeWidth="7"
        strokeDasharray="20 16"
        strokeLinecap="round"
        clipPath="url(#pl-trail)"
      />

      {/* Banking Commercial Jet */}
      <g transform={`translate(${px}, ${py}) rotate(-18) scale(1.85)`}>
        <path
          d="M 56 0 C 44 -8 24 -8 10 -6 L -18 -36 L -30 -34 L -14 -6 L -40 -5 L -52 -18 L -60 -16 L -52 0 L -60 16 L -52 18 L -40 5 L -14 6 L -30 34 L -18 36 L 10 6 C 24 8 44 8 56 0 Z"
          fill={COLORS.white}
          stroke={COLORS.sky}
          strokeWidth="2.8"
          strokeLinejoin="round"
        />
        <ellipse cx="26" cy="0" rx="12" ry="3.5" fill={COLORS.amber} />
      </g>
    </svg>
  );
};

const EconomyMoneyScene: React.FC<{
  frame: number;
  fps: number;
  trend: TrendDirection;
}> = ({ frame, fps, trend }) => {
  const heights =
    trend === "down"
      ? [0.88, 0.78, 0.68, 0.56, 0.42, 0.30, 0.22]
      : [0.22, 0.32, 0.44, 0.56, 0.68, 0.80, 0.94];
  const accent = trend === "down" ? COLORS.coral : COLORS.tealBright;
  const pts = heights.map((h, i) => ({
    x: 118 + i * 124,
    y: 492 - h * 340,
    h,
  }));
  const drawP = interpolate(frame, [4, 38], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <svg width="976" height="580" viewBox="0 0 976 580">
      <defs>
        <linearGradient id="ec-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0C1730" />
          <stop offset="100%" stopColor="#091122" />
        </linearGradient>
      </defs>
      <rect width="976" height="580" fill="url(#ec-bg)" />

      {/* Grid Lines */}
      {[160, 270, 380, 492].map((gy) => (
        <line key={gy} x1="60" y1={gy} x2="916" y2={gy} stroke="rgba(148,163,184,0.22)" strokeDasharray="8 8" strokeWidth="2" />
      ))}

      {/* Animated Bars */}
      {pts.map((pt, i) => {
        const sp = spring({ frame: Math.max(0, frame - i * 3), fps, config: { damping: 12, stiffness: 150 } });
        const bh = pt.h * 340 * sp;
        const isLast = i === pts.length - 1;
        return (
          <rect
            key={i}
            x={pt.x - 32}
            y={492 - bh}
            width="64"
            height={Math.max(6, bh)}
            rx="12"
            fill={isLast ? COLORS.amber : "rgba(20, 184, 166, 0.42)"}
            stroke={isLast ? COLORS.white : accent}
            strokeWidth={isLast ? 3.5 : 2}
          />
        );
      })}

      {/* Luminous Trend Polyline */}
      <polyline
        points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
        fill="none"
        stroke={accent}
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="1100"
        strokeDashoffset={1100 * (1 - drawP)}
      />

      {/* Cascading Floating Coins & Banknotes */}
      {Array.from({ length: 10 }).map((_, i) => {
        const prog = (frame * 0.018 + i * 0.14) % 1;
        const x = 90 + (i % 5) * 195 + Math.sin(frame / 8 + i) * 32;
        const y = -50 + prog * 660;
        const rot = Math.sin(frame / 9 + i) * 24;
        return (
          <g key={i} transform={`translate(${x}, ${y}) rotate(${rot})`} opacity="0.9">
            {i % 2 === 0 ? (
              <g>
                <circle r="28" fill={COLORS.amber} stroke={COLORS.white} strokeWidth="3.5" />
                <text x="0" y="10" textAnchor="middle" fill={COLORS.bgNavy} fontSize="28" fontWeight="900" fontFamily={FONTS.display}>$</text>
              </g>
            ) : (
              <g>
                <rect x="-44" y="-22" width="88" height="44" rx="8" fill={COLORS.teal} stroke={COLORS.white} strokeWidth="3" />
                <text x="0" y="8" textAnchor="middle" fill={COLORS.white} fontSize="24" fontWeight="900" fontFamily={FONTS.display}>$</text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
};

const PoliceFlashScene: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  const isRed = Math.floor(frame / 6) % 2 === 0;
  const pop = spring({ frame, fps, config: { damping: 10, stiffness: 180 } });
  const shake = Math.sin(frame * 1.4) * 3;

  return (
    <svg width="976" height="580" viewBox="0 0 976 580">
      <rect width="976" height="580" fill="#090F22" />

      {/* Alternating Volumetric Siren Beams */}
      <polygon points="488,240 0,30 0,360" fill="#EF4444" opacity={isRed ? 0.34 : 0.05} />
      <polygon points="488,240 976,30 976,360" fill="#3B82F6" opacity={!isRed ? 0.36 : 0.05} />
      <circle cx="380" cy="230" r={isRed ? 220 : 120} fill="#EF4444" opacity={isRed ? 0.28 : 0.06} />
      <circle cx="596" cy="230" r={!isRed ? 220 : 120} fill="#3B82F6" opacity={!isRed ? 0.30 : 0.06} />

      {/* Midnight City Silhouette */}
      <g fill="#152039" opacity="0.9">
        <rect x="30" y="340" width="90" height="240" />
        <rect x="135" y="290" width="110" height="290" />
        <rect x="735" y="280" width="110" height="300" />
        <rect x="860" y="330" width="95" height="250" />
      </g>

      {/* Center Police Shield + Siren Lightbar */}
      <g transform={`translate(${488 + shake}, 295) scale(${pop * 1.18})`}>
        <path
          d="M 0 -132 L 112 -90 V -10 C 112 62 60 105 0 128 C -60 105 -112 62 -112 -10 V -90 Z"
          fill="#1E3A8A"
          stroke={COLORS.amber}
          strokeWidth="7"
          strokeLinejoin="round"
        />
        <path
          d="M 0 -54 L 14 -14 L 56 -14 L 22 10 L 34 50 L 0 26 L -34 50 L -22 10 L -56 -14 L -14 -14 Z"
          fill={COLORS.amberBright}
        />
        <rect x="-92" y="-146" width="184" height="34" rx="14" fill="#0F172A" stroke={COLORS.white} strokeWidth="3.5" />
        <rect x="-80" y="-138" width="68" height="18" rx="6" fill={isRed ? "#EF4444" : "#7F1D1D"} />
        <rect x="12" y="-138" width="68" height="18" rx="6" fill={!isRed ? "#3B82F6" : "#1E3A8A"} />
      </g>

      {/* Caution Hazard Tape Footer */}
      <rect x="0" y="532" width="976" height="48" fill={COLORS.amber} />
      {Array.from({ length: 16 }).map((_, i) => (
        <polygon key={i} points={`${i * 74 - 20},580 ${i * 74 + 16},532 ${i * 74 + 48},532 ${i * 74 + 12},580`} fill={COLORS.bgNavy} />
      ))}
    </svg>
  );
};

const HousePriceScene: React.FC<{
  frame: number;
  fps: number;
  trend: TrendDirection;
}> = ({ frame, fps, trend }) => {
  const pop = spring({ frame, fps, config: { damping: 10, stiffness: 155 } });
  const floatY = Math.sin(frame / 7) * 9;
  const isDown = trend === "down";
  const badgeColor = isDown ? COLORS.coral : COLORS.amber;

  return (
    <svg width="976" height="580" viewBox="0 0 976 580">
      <defs>
        <linearGradient id="hs-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0D1935" />
          <stop offset="100%" stopColor="#16294C" />
        </linearGradient>
      </defs>
      <rect width="976" height="580" fill="url(#hs-sky)" />
      <rect x="0" y="455" width="976" height="125" fill="#0F172A" />

      {/* Neighboring Australian Roof Silhouettes */}
      <g fill="#1E293B" opacity="0.72">
        <polygon points="40,360 155,275 270,360" />
        <rect x="65" y="358" width="180" height="100" />
        <polygon points="710,360 825,275 940,360" />
        <rect x="735" y="358" width="180" height="100" />
      </g>

      {/* Center Feature House */}
      <g transform={`translate(455, 325) scale(${pop})`}>
        <path d="M -175 0 L 0 -145 L 175 0" fill="none" stroke={COLORS.amber} strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="-136" y="-4" width="272" height="164" rx="14" fill="#1E293B" stroke={COLORS.tealBright} strokeWidth="6" />
        <rect x="-32" y="64" width="64" height="96" rx="8" fill={COLORS.amber} />
        <rect x="-104" y="32" width="48" height="48" rx="6" fill="#FEF08A" stroke={COLORS.tealBright} strokeWidth="3" />
        <rect x="56" y="32" width="48" height="48" rx="6" fill="#FEF08A" stroke={COLORS.tealBright} strokeWidth="3" />

        {/* Pulsing Price Arrow Tag */}
        <g transform={`translate(210, ${-62 + floatY})`}>
          <circle r="76" fill={badgeColor} opacity="0.24" />
          <circle r="60" fill={COLORS.bgNavy} stroke={badgeColor} strokeWidth="6" />
          <text x="0" y="18" textAnchor="middle" fill={badgeColor} fontSize="54" fontWeight="900" fontFamily={FONTS.display}>
            {isDown ? "↓$" : "↑$"}
          </text>
        </g>
      </g>
    </svg>
  );
};

const FireAlertScene: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  const pop = spring({ frame, fps, config: { damping: 10, stiffness: 170 } });
  const sway1 = Math.sin(frame * 0.52) * 14;
  const sway2 = Math.cos(frame * 0.7) * 10;

  return (
    <svg width="976" height="580" viewBox="0 0 976 580">
      <defs>
        <linearGradient id="fi-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1B1024" />
          <stop offset="70%" stopColor="#3B1520" />
          <stop offset="100%" stopColor="#0F172A" />
        </linearGradient>
      </defs>
      <rect width="976" height="580" fill="url(#fi-sky)" />
      <circle cx="488" cy="315" r={215 + Math.sin(frame / 4) * 20} fill={COLORS.coral} opacity="0.22" />
      <circle cx="488" cy="315" r={160} fill="none" stroke={COLORS.amber} strokeWidth="4" strokeDasharray="16 14" opacity="0.55" />

      {/* Rolling Smoke Puffs */}
      {[0, 1, 2, 3].map((i) => {
        const sp = ((frame * 0.015 + i * 0.25) % 1);
        return (
          <circle
            key={i}
            cx={488 + Math.sin(frame / 9 + i * 2) * 52}
            cy={240 - sp * 210}
            r={34 + sp * 48}
            fill="#64748B"
            opacity={(1 - sp) * 0.34}
          />
        );
      })}

      {/* Flickering Layered Flames */}
      <g transform={`translate(488, 470) scale(${pop * 1.45})`}>
        <path d={`M 0 0 C -92 -6 -98 -96 -44 -154 C -28 -122 -8 -122 ${sway1} -215 C 62 -154 98 -78 76 -12 C 60 6 24 4 0 0 Z`} fill={COLORS.coral} />
        <path d={`M 0 -6 C -60 -10 -66 -70 -26 -118 C -10 -92 2 -98 ${sway2} -162 C 44 -114 64 -54 48 -12 C 34 0 16 -4 0 -6 Z`} fill={COLORS.amber} />
        <path d="M 0 -14 C -30 -16 -34 -50 -8 -86 C 18 -58 32 -32 22 -16 Z" fill="#FEF08A" />
      </g>

      {/* Rising Glowing Embers */}
      {Array.from({ length: 14 }).map((_, i) => {
        const ep = (frame * 0.035 + i * 0.17) % 1;
        return (
          <circle
            key={i}
            cx={240 + (i % 7) * 82 + Math.sin(frame / 5 + i) * 18}
            cy={460 - ep * 420}
            r={6 * (1 - ep * 0.45)}
            fill={i % 2 === 0 ? COLORS.amberBright : COLORS.coral}
            opacity={1 - ep}
          />
        );
      })}
    </svg>
  );
};

const CourtLawScene: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  const enter = spring({ frame, fps, config: { damping: 12, stiffness: 170 } });
  const cycle = frame % 38;
  const angle =
    cycle < 10
      ? interpolate(cycle, [0, 10], [-44, 4])
      : cycle < 20
      ? interpolate(cycle, [10, 20], [4, -44])
      : -44;
  const strikeP = cycle >= 10 && cycle <= 22 ? (cycle - 10) / 12 : -1;

  return (
    <svg width="976" height="580" viewBox="0 0 976 580">
      <rect width="976" height="580" fill="#0E1832" />

      {/* Classical Courthouse Columns Backdrop */}
      <g fill="#1E293B" stroke="#334155" strokeWidth="2.5" opacity="0.82">
        <polygon points="110,128 488,36 866,128" />
        <rect x="130" y="128" width="716" height="24" />
        {[175, 315, 625, 765].map((cx) => (
          <rect key={cx} x={cx} y="152" width="44" height="350" rx="4" />
        ))}
        <rect x="90" y="502" width="796" height="36" rx="6" />
      </g>

      {/* Spotlight Glow Behind Gavel */}
      <circle cx="488" cy="315" r="195" fill={COLORS.amber} opacity="0.16" />

      {/* Slamming Gavel */}
      <g transform={`translate(488, 355) scale(${enter * 1.38})`}>
        <rect x="-98" y="64" width="196" height="30" rx="8" fill={COLORS.surfaceSlate} stroke={COLORS.amber} strokeWidth="4.5" />
        <rect x="-70" y="46" width="140" height="20" rx="6" fill={COLORS.amber} />

        {strikeP >= 0 && (
          <g opacity={1 - strikeP}>
            <ellipse cx="-18" cy="46" rx={28 + strikeP * 115} ry={10 + strikeP * 28} fill="none" stroke={COLORS.tealBright} strokeWidth="5" />
            <line x1="-74" y1="22" x2={-110 - strikeP * 32} y2="-4" stroke={COLORS.amberBright} strokeWidth="6" strokeLinecap="round" />
            <line x1="42" y1="22" x2={78 + strikeP * 32} y2="-4" stroke={COLORS.amberBright} strokeWidth="6" strokeLinecap="round" />
          </g>
        )}

        <g transform={`translate(98, 24) rotate(${angle})`}>
          <rect x="-136" y="-11" width="154" height="22" rx="11" fill={COLORS.amber} stroke={COLORS.white} strokeWidth="3.5" />
          <g transform="translate(-124, 0)">
            <rect x="-26" y="-56" width="52" height="112" rx="10" fill="#B45309" stroke={COLORS.white} strokeWidth="4" />
            <rect x="-34" y="-60" width="68" height="16" rx="6" fill={COLORS.amberBright} />
            <rect x="-34" y="44" width="68" height="16" rx="6" fill={COLORS.amberBright} />
          </g>
        </g>
      </g>
    </svg>
  );
};

const CityBreakingScene: React.FC<{ frame: number }> = ({ frame }) => {
  const beam1 = -24 + Math.sin(frame / 18) * 28;
  const beam2 = 24 + Math.cos(frame / 16) * 28;
  const r1 = (frame % 48) / 48;
  const r2 = ((frame + 24) % 48) / 48;

  return (
    <svg width="976" height="580" viewBox="0 0 976 580">
      <defs>
        <linearGradient id="cb-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#081229" />
          <stop offset="65%" stopColor="#162D54" />
          <stop offset="100%" stopColor="#0D4A58" />
        </linearGradient>
      </defs>
      <rect width="976" height="580" fill="url(#cb-sky)" />

      {/* Sweeping Twin Broadcast Spotlights */}
      <g transform={`translate(240, 480) rotate(${beam1})`}>
        <polygon points="0,0 -90,-520 90,-520" fill="rgba(45, 212, 191, 0.14)" />
      </g>
      <g transform={`translate(736, 480) rotate(${beam2})`}>
        <polygon points="0,0 -90,-520 90,-520" fill="rgba(245, 158, 11, 0.14)" />
      </g>

      {/* Pulsing Concentric Radar Rings */}
      <circle cx="488" cy="240" r={45 + r1 * 185} fill="none" stroke={COLORS.tealBright} strokeWidth="3.5" opacity={(1 - r1) * 0.72} />
      <circle cx="488" cy="240" r={45 + r2 * 185} fill="none" stroke={COLORS.amber} strokeWidth="3" opacity={(1 - r2) * 0.65} />

      {/* Stylized Harbour Bridge Arch */}
      <path d="M 80 430 Q 290 190 500 430" fill="none" stroke="#334155" strokeWidth="14" />
      <path d="M 110 430 Q 290 230 470 430" fill="none" stroke={COLORS.tealBright} strokeWidth="3" opacity="0.6" />

      {/* City Towers Silhouette */}
      <g fill="#1E293B" stroke="#334155" strokeWidth="2.5">
        <rect x="40" y="290" width="66" height="150" />
        <rect x="468" y="215" width="76" height="225" />
        <rect x="556" y="175" width="84" height="265" />
        <rect x="652" y="245" width="68" height="195" />
        <rect x="850" y="275" width="84" height="165" />
      </g>

      {/* Stylized Opera House Sails */}
      <g fill="#0F172A" stroke={COLORS.tealBright} strokeWidth="3.5">
        <path d="M 695 440 Q 725 325 790 305 Q 768 380 785 440 Z" />
        <path d="M 758 440 Q 790 345 845 335 Q 825 395 838 440 Z" />
      </g>

      {/* Shimmering Harbour Water */}
      <rect x="0" y="440" width="976" height="140" fill="#091326" />
      <line x1="0" y1="442" x2="976" y2="442" stroke={COLORS.tealBright} strokeWidth="3.5" opacity="0.7" />
      {[120, 320, 560, 760].map((wx, i) => (
        <rect
          key={i}
          x={wx + Math.sin(frame / 8 + i) * 14}
          y={476 + (i % 2) * 32}
          width="110"
          height="5"
          rx="3"
          fill={i % 2 === 0 ? COLORS.tealBright : COLORS.amber}
          opacity="0.45"
        />
      ))}
    </svg>
  );
};

function renderCartoonScene(
  sceneType: CartoonSceneType,
  frame: number,
  fps: number,
  trend: TrendDirection
): React.ReactNode {
  switch (sceneType) {
    case "cricket_sports":
      return <CricketSportsScene frame={frame} fps={fps} />;
    case "bus_driving":
      return <BusOrCarScene frame={frame} isBus={true} />;
    case "car_driving":
      return <BusOrCarScene frame={frame} isBus={false} />;
    case "rain_falling":
    case "storm_weather":
      return <StormWeatherScene frame={frame} />;
    case "plane_flying":
      return <PlaneFlyingScene frame={frame} />;
    case "money_rain":
    case "economy_chart":
      return <EconomyMoneyScene frame={frame} fps={fps} trend={trend} />;
    case "police_flash":
      return <PoliceFlashScene frame={frame} fps={fps} />;
    case "house_price":
      return <HousePriceScene frame={frame} fps={fps} trend={trend} />;
    case "fire_alert":
      return <FireAlertScene frame={frame} fps={fps} />;
    case "court_law":
      return <CourtLawScene frame={frame} fps={fps} />;
    case "city_breaking":
    case "news_photo_focus":
    default:
      return <CityBreakingScene frame={frame} />;
  }
}

// ---------- FULL-BLEED UPPER HERO STAGE COMPONENT ----------

interface HeroVisualStageProps {
  slide: InfographicSlide;
  slideNumber: number;
  source: string;
  newsPhotoFile?: string;
}

export const HeroVisualStage: React.FC<HeroVisualStageProps> = ({
  slide,
  slideNumber,
  source,
  newsPhotoFile,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const chosenScene: CartoonSceneType = slide.hero_scene || "news_photo_focus";
  const hasPhoto = Boolean(newsPhotoFile);
  // Always reuse the story's main article photo across all slides when available
  // so later slides never drop back to dark abstract vector placeholders.
  const usePhotoHero = hasPhoto;
  const sourceLabel = (source || "AUSTRALIAN NEWS").toUpperCase();

  return (
    <div
      style={{
        width: "100%",
        height: 484,
        borderRadius: 28,
        position: "relative",
        overflow: "hidden",
        border: `2.5px solid ${slideNumber % 2 === 1 ? COLORS.amber : COLORS.tealBright}`,
        boxShadow: `0 18px 46px rgba(0, 0, 0, 0.56), 0 0 30px ${
          slideNumber % 2 === 1 ? COLORS.amberGlow : COLORS.tealGlow
        }`,
        background: COLORS.bgDeep,
      }}
    >
      {/* Edge-to-Edge Real News Photo (Ken Burns + Subtle Slide Tint) OR Cartoon Fallback only if no photo */}
      {usePhotoHero && newsPhotoFile ? (
        <NewsPhotoHero
          newsPhotoFile={newsPhotoFile}
          slideNumber={slideNumber}
          trend={slide.trend_direction}
          frame={frame}
          fps={fps}
        />
      ) : (
        <div style={{ position: "absolute", inset: 0 }}>
          <div
            style={{
              position: "absolute",
              top: "50%",
              left: "50%",
              width: 976,
              height: 580,
              transform: "translate(-50%, -50%) scale(0.94)",
            }}
          >
            {renderCartoonScene(chosenScene, frame, fps, slide.trend_direction)}
          </div>
          <div
            style={{
              position: "absolute",
              inset: 0,
              background:
                "linear-gradient(180deg, rgba(7,12,24,0.12) 0%, transparent 35%, transparent 72%, rgba(7,12,24,0.68) 100%)",
            }}
          />
        </div>
      )}

      {/* Subtle Broadcast Corner Scan Brackets */}
      <div
        style={{
          position: "absolute",
          top: 12,
          left: 14,
          width: 22,
          height: 22,
          borderTop: `3px solid ${COLORS.tealBright}`,
          borderLeft: `3px solid ${COLORS.tealBright}`,
          borderTopLeftRadius: 6,
          opacity: 0.78,
        }}
      />
      <div
        style={{
          position: "absolute",
          top: 12,
          right: 14,
          width: 22,
          height: 22,
          borderTop: `3px solid ${COLORS.amberBright}`,
          borderRight: `3px solid ${COLORS.amberBright}`,
          borderTopRightRadius: 6,
          opacity: 0.78,
        }}
      />

      {/* Subtle Translucent Source / Photo Credit Pill Inside Bottom-Left of Image Box */}
      <div
        style={{
          position: "absolute",
          left: 16,
          bottom: 14,
          padding: "6px 14px",
          borderRadius: 999,
          background: "rgba(9, 15, 30, 0.74)",
          border: "1px solid rgba(148, 163, 184, 0.34)",
          boxShadow: "0 4px 12px rgba(0, 0, 0, 0.42)",
          fontFamily: FONTS.body,
          fontWeight: 600,
          fontSize: 16,
          color: "rgba(226, 232, 240, 0.90)",
          letterSpacing: "0.05em",
          maxWidth: "88%",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        SOURCE: {sourceLabel}
        {hasPhoto ? `  •  PHOTO: ${sourceLabel}` : ""}
      </div>
    </div>
  );
};
