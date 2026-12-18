import React from "react";
import {
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  CtaPoll,
  ScenePalette,
  SfxFileMap,
  StoryboardDataItem,
  StoryboardScene,
  STYLE_GUIDE,
} from "../storyboard/types";
import { SfxTrigger } from "../storyboard/SfxTriggers";
import {
  findKeywordBeatFrame,
  NormalizedWord,
  normalizeSceneWordTimings,
  resolveItemBeatFrames,
} from "../storyboard/wordSync";
import { SamRig, SamSceneTone } from "./SamRig";

export interface AdvancedModuleProps {
  scene: StoryboardScene;
  palette: ScenePalette;
  isSpeaking: boolean;
  topicTitle: string;
  ctaQuestionFallback: string;
  sfxFiles?: SfxFileMap;
  category?: string;
}

const STAGE_16X9: React.CSSProperties = {
  position: "absolute",
  top: 112,
  left: 78,
  right: 78,
  bottom: 126,
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
};

/**
 * CPU-fast 2.5D optical glassmorphism surface style (crisp translucent glass gradient,
 * top specular rim, and soft multi-layer elevation shadows; zero heavy WebGL/blur shaders).
 */
export function getGlassCardSurface(
  palette: ScenePalette,
  highlighted = false
): Pick<React.CSSProperties, "background" | "border" | "boxShadow"> {
  if (highlighted) {
    return {
      background: `linear-gradient(148deg, rgba(255, 255, 255, 0.20) 0%, rgba(255, 255, 255, 0.04) 44%, rgba(15, 23, 42, 0.12) 100%), ${palette.accent}`,
      border: `2px solid rgba(255, 255, 255, 0.34)`,
      boxShadow: palette.isLight
        ? "0 24px 48px rgba(15, 23, 42, 0.22), 0 8px 18px rgba(15, 23, 42, 0.10), inset 0 1.5px 0 rgba(255, 255, 255, 0.48)"
        : "0 26px 56px rgba(2, 6, 23, 0.62), 0 8px 22px rgba(2, 6, 23, 0.38), inset 0 1.5px 0 rgba(255, 255, 255, 0.44)",
    };
  }
  if (palette.isLight) {
    return {
      background:
        "linear-gradient(155deg, rgba(255, 255, 255, 0.96) 0%, rgba(248, 250, 252, 0.89) 100%)",
      border: "2px solid rgba(15, 23, 42, 0.13)",
      boxShadow:
        "0 24px 52px rgba(15, 23, 42, 0.12), 0 6px 16px rgba(15, 23, 42, 0.06), inset 0 1.5px 0 rgba(255, 255, 255, 0.96)",
    };
  }
  return {
    background:
      "linear-gradient(155deg, rgba(30, 41, 59, 0.90) 0%, rgba(15, 23, 42, 0.84) 100%)",
    border: "2px solid rgba(248, 250, 252, 0.16)",
    boxShadow:
      "0 28px 62px rgba(2, 6, 23, 0.58), 0 8px 22px rgba(2, 6, 23, 0.36), inset 0 1.5px 0 rgba(248, 250, 252, 0.18)",
  };
}

/** Crisp top glass highlight rail + subtle diagonal specular shimmer sweep (pure CSS, fast on CPU). */
export const GlassSpecularSweep: React.FC<{
  frame: number;
  isLight: boolean;
  highlighted?: boolean;
  delayFrames?: number;
  period?: number;
  travelPx?: number;
}> = ({
  frame,
  isLight,
  highlighted = false,
  delayFrames = 0,
  period = 135,
  travelPx = 1180,
}) => {
  const phase = ((frame - delayFrames) % period + period) % period;
  const sweepX = interpolate(phase, [0, period], [-280, travelPx]);
  const bandTint = highlighted
    ? "rgba(255, 255, 255, 0.28)"
    : isLight
    ? "rgba(255, 255, 255, 0.58)"
    : "rgba(248, 250, 252, 0.11)";
  const rimTint = highlighted
    ? "rgba(255, 255, 255, 0.55)"
    : isLight
    ? "rgba(255, 255, 255, 0.92)"
    : "rgba(248, 250, 252, 0.26)";

  return (
    <>
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 22,
          right: 22,
          height: 1.5,
          background: `linear-gradient(90deg, transparent, ${rimTint}, transparent)`,
          pointerEvents: "none",
          zIndex: 4,
        }}
      />
      <div
        style={{
          position: "absolute",
          top: -60,
          bottom: -60,
          left: sweepX,
          width: 160,
          background: `linear-gradient(90deg, transparent 0%, ${bandTint} 46%, rgba(255, 255, 255, 0.05) 68%, transparent 100%)`,
          transform: "skewX(-22deg)",
          pointerEvents: "none",
          zIndex: 4,
        }}
      />
    </>
  );
};

/** Safe vertical 9:16 stage: below top header (146px), clear of right 124px, StatPopChip dock (1264px), and captions (1340px). */
const STAGE_9X16: React.CSSProperties = {
  position: "absolute",
  top: 146,
  left: 44,
  right: 124,
  bottom: 666,
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  gap: 18,
};

export type StatSentiment = "positive" | "risk" | "highlight";

export interface ParsedStatCallout {
  prefix: string;
  target: number;
  decimals: number;
  suffix: string;
  rawText: string;
  label: string;
  sentiment: StatSentiment;
  accentHex: string;
  accentFg: string;
}

const STAT_TOKEN_REGEX =
  /([+\-]?\$\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:[KMBkmb]|pts?|points?|days?|yrs?|years?))?|[+\-]?\d[\d,]*(?:\.\d+)?\s?(?:%|[KMBkmb]\b|pts?\b|points?\b|days?\b|yrs?\b|years?\b))/;

function normalizeStatUnit(rawSuffix: string): string {
  const s = String(rawSuffix || "").trim();
  if (!s) return "";
  const low = s.toLowerCase();
  if (low === "%") return "%";
  if (low === "k") return "K";
  if (low === "m") return "M";
  if (low === "b") return "B";
  if (low === "pt" || low === "pts" || low === "point" || low === "points") return " pts";
  if (low === "day" || low === "days") return " days";
  if (low === "yr" || low === "yrs" || low === "year" || low === "years") return " yrs";
  return s.startsWith("%") ? s : ` ${s}`;
}

function parseFormattedStatToken(
  raw: string
): { prefix: string; target: number; decimals: number; suffix: string; rawText: string } | null {
  const match = String(raw || "").match(STAT_TOKEN_REGEX);
  if (!match) return null;
  const token = match[1].trim();
  const parts = token.match(/^([+\-]?\s?\$?)\s?(\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!parts) return null;

  const prefix = parts[1].replace(/\s+/g, "");
  const numClean = parts[2].replace(/,/g, "");
  const target = Number(numClean);
  if (!Number.isFinite(target)) return null;

  const suffix = normalizeStatUnit(parts[3] || "");
  // Skip bare 4-digit calendar years (e.g. 2025, 2026) when there is no $ or unit suffix
  if (!prefix && !suffix && target >= 1900 && target <= 2100 && Number.isInteger(target)) {
    return null;
  }
  const decimals = numClean.includes(".") ? Math.min(2, numClean.split(".")[1].length) : 0;
  return { prefix, target, decimals, suffix, rawText: token };
}

function classifyStatSentiment(
  contextText: string,
  prefix: string,
  sceneAccent?: string
): { sentiment: StatSentiment; accentHex: string; accentFg: string } {
  const txt = String(contextText || "").toLowerCase();
  const isRisk =
    prefix.startsWith("-") ||
    /\b(fine|fines|penalty|penalties|drop|drops|dropping|fall|falls|cut|cuts|loss|losses|risk|scam|ban|spike|surge|cost|bill|debt|shock|crash|warning|trap|cutoff|suspend|alert|down|slash)\b/.test(
      txt
    );
  const isPositive =
    prefix.startsWith("+") ||
    /\b(save|saving|savings|gain|gains|boost|boosts|bonus|grant|granted|free|grow|growth|extra|higher|win|relief|refund|credit|invite|invites|peak|peaks|up|rise)\b/.test(
      txt
    );

  if (isRisk && !isPositive) {
    return { sentiment: "risk", accentHex: STYLE_GUIDE.coral, accentFg: "#FFFFFF" };
  }
  if (isPositive) {
    return { sentiment: "positive", accentHex: STYLE_GUIDE.mint, accentFg: "#FFFFFF" };
  }
  if (sceneAccent === "coral") {
    return { sentiment: "risk", accentHex: STYLE_GUIDE.coral, accentFg: "#FFFFFF" };
  }
  if (sceneAccent === "mint") {
    return { sentiment: "positive", accentHex: STYLE_GUIDE.mint, accentFg: "#FFFFFF" };
  }
  return { sentiment: "highlight", accentHex: STYLE_GUIDE.amber, accentFg: STYLE_GUIDE.navy };
}

/**
 * Auto-detect up to 1 prominent numeric callout from a scene's `on_screen_data`
 * (primary_stat -> highlighted item -> first numeric item -> secondary_stat -> headline/subtitle)
 * and map its color strictly to the Oz Unpacked brand palette (#10B981 / #F43F5E / #F59E0B).
 */
export function extractSceneStatCallout(
  scene: StoryboardScene | undefined
): ParsedStatCallout | null {
  if (!scene || scene.visual_module === "StampOutro") return null;
  const osd = scene.on_screen_data;
  if (!osd) return null;

  const candidates: Array<{ raw: string; label: string }> = [];
  if (osd.primary_stat) {
    candidates.push({
      raw: osd.primary_stat,
      label: scene.chapter_label || "KEY STAT",
    });
  }
  for (const it of osd.items || []) {
    if (it.highlight && it.value) {
      candidates.push({ raw: it.value, label: it.label || "HIGHLIGHT" });
    }
  }
  for (const it of osd.items || []) {
    if (!it.highlight && it.value) {
      candidates.push({ raw: it.value, label: it.label || "KEY FIGURE" });
    }
  }
  if (osd.secondary_stat) {
    candidates.push({
      raw: osd.secondary_stat,
      label: scene.chapter_label || "THRESHOLD",
    });
  }
  if (osd.headline) {
    candidates.push({ raw: osd.headline, label: scene.chapter_label || "KEY NUMBER" });
  }
  if (osd.subtitle) {
    candidates.push({ raw: osd.subtitle, label: scene.chapter_label || "KEY FIGURE" });
  }

  for (const cand of candidates) {
    const parsed = parseFormattedStatToken(cand.raw);
    if (!parsed) continue;
    const context = `${cand.label} ${osd.headline || ""} ${osd.subtitle || ""}`;
    const tone = classifyStatSentiment(context, parsed.prefix, scene.accent_color);
    const cleanLabel = String(cand.label || "KEY STAT")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 22)
      .toUpperCase();
    return {
      ...parsed,
      label: cleanLabel || "KEY STAT",
      ...tone,
    };
  }
  return null;
}

export interface StatPopChipProps {
  callout: ParsedStatCallout;
  isLight: boolean;
  triggerFrame?: number;
}

/**
 * Reusable Animated Stat Pop Chip:
 * - Animates numeric value smoothly from 0 -> target (supporting $, %, K, M, pts, days)
 * - Snappy elastic spring overshoot entrance + subtle radial glow pulse
 * - Strictly aligned to Oz Unpacked brand colors (#10B981, #F43F5E, #F59E0B)
 */
export const StatPopChip: React.FC<StatPopChipProps> = ({
  callout,
  isLight,
  triggerFrame = 10,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const localF = Math.max(0, frame - triggerFrame);
  const popSpring = spring({
    frame: localF,
    fps,
    config: { damping: 9.5, stiffness: 215, mass: 0.65 },
  });
  const countProgress = Math.max(
    0,
    Math.min(
      1,
      spring({
        frame: Math.max(0, localF - 2),
        fps,
        config: { damping: 16, stiffness: 90, mass: 0.9 },
      })
    )
  );

  const currentVal = callout.target * countProgress;
  const formattedNumber = `${callout.prefix}${currentVal.toLocaleString("en-AU", {
    minimumFractionDigits: callout.decimals,
    maximumFractionDigits: callout.decimals,
  })}${callout.suffix}`;

  const glowPulse = 0.24 + 0.22 * (0.5 + 0.5 * Math.sin(frame / 7));
  const scale = 0.72 + popSpring * 0.28;
  const translateY = (1 - Math.min(1.15, popSpring)) * 22;
  const opacity = Math.min(1, Math.max(0, popSpring * 1.4));

  return (
    <div
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        transform: `translateY(${translateY.toFixed(1)}px) scale(${scale.toFixed(4)})`,
        opacity,
      }}
    >
      {/* Subtle Radial Glow Pulse Behind Chip */}
      <div
        style={{
          position: "absolute",
          inset: -14,
          borderRadius: 999,
          background: `radial-gradient(ellipse at 50% 50%, ${callout.accentHex} 0%, transparent 72%)`,
          opacity: glowPulse,
          pointerEvents: "none",
        }}
      />

      {/* Crisp Glassmorphic Stat Chip Pill */}
      <div
        style={{
          position: "relative",
          display: "inline-flex",
          alignItems: "center",
          gap: 14,
          padding: "10px 22px 10px 14px",
          borderRadius: 999,
          background: isLight
            ? "linear-gradient(150deg, rgba(255,255,255,0.97) 0%, rgba(248,250,252,0.92) 100%)"
            : "linear-gradient(150deg, rgba(15,23,42,0.95) 0%, rgba(7,13,27,0.92) 100%)",
          border: `2.5px solid ${callout.accentHex}`,
          boxShadow: isLight
            ? "0 14px 32px rgba(15, 23, 42, 0.14), inset 0 1.5px 0 rgba(255,255,255,0.95)"
            : "0 16px 36px rgba(2, 6, 23, 0.58), inset 0 1.5px 0 rgba(248,250,252,0.18)",
        }}
      >
        {/* Sentiment Micro-Badge Icon */}
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: "50%",
            background: callout.accentHex,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            boxShadow: `0 0 14px ${callout.accentHex}`,
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            {callout.sentiment === "positive" ? (
              <path
                d="M7 17L17 7M17 7H9M17 7V15"
                stroke={callout.accentFg}
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : callout.sentiment === "risk" ? (
              <path
                d="M7 7L17 17M17 17H9M17 17V9"
                stroke={callout.accentFg}
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : (
              <path
                d="M12 3L14.8 9.2L21 12L14.8 14.8L12 21L9.2 14.8L3 12L9.2 9.2L12 3Z"
                fill={callout.accentFg}
              />
            )}
          </svg>
        </div>

        {/* Rolling Animated Metric Value */}
        <span
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 30,
            lineHeight: 1.0,
            letterSpacing: "-0.01em",
            color: callout.accentHex,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {formattedNumber}
        </span>

        {/* Divider + Concise Context Label */}
        <div
          style={{
            width: 1.5,
            height: 22,
            background: isLight ? "rgba(15,23,42,0.16)" : "rgba(248,250,252,0.20)",
          }}
        />
        <span
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 16,
            letterSpacing: "0.08em",
            color: isLight ? STYLE_GUIDE.navy : "#E2E8F0",
            textTransform: "uppercase",
            whiteSpace: "nowrap",
          }}
        >
          {callout.label}
        </span>
      </div>
    </div>
  );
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
      gap: 9,
      padding: "6px 16px",
      borderRadius: 999,
      background: palette.accentSoft,
      border: `1.5px solid ${palette.accent}`,
      marginBottom: 12,
    }}
  >
    <div style={{ width: 8, height: 8, borderRadius: "50%", background: palette.accent }} />
    <span
      style={{
        fontFamily: STYLE_GUIDE.fontHeading,
        fontWeight: 800,
        fontSize: 16,
        letterSpacing: "0.1em",
        color: palette.accent,
        textTransform: "uppercase",
      }}
    >
      {text}
    </span>
  </div>
);

/** Compact stacked vertical header for 9:16 Reels pairing crisp headline + full-body articulated SamRig. */
const VerticalHeroHeader: React.FC<{
  kicker: string;
  headline: string;
  subtitle?: string;
  samPose: string;
  samNote?: string;
  isSpeaking: boolean;
  palette: ScenePalette;
  samHeight?: number;
  wordTimings?: NormalizedWord[];
  category?: string;
  tone?: SamSceneTone;
}> = ({
  kicker,
  headline,
  subtitle,
  samPose,
  samNote,
  isSpeaking,
  palette,
  samHeight = 192,
  wordTimings,
  category,
  tone,
}) => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 16,
      flexShrink: 0,
    }}
  >
    <div style={{ flex: 1, minWidth: 0 }}>
      <KickerBadge text={kicker} palette={palette} />
      <div
        style={{
          fontFamily: STYLE_GUIDE.fontHeading,
          fontWeight: 800,
          fontSize: 44,
          lineHeight: 1.06,
          letterSpacing: "-0.02em",
          color: palette.textPrimary,
        }}
      >
        {headline}
      </div>
      {subtitle && (
        <div
          style={{
            marginTop: 10,
            fontFamily: STYLE_GUIDE.fontBody,
            fontWeight: 500,
            fontSize: 22,
            lineHeight: 1.32,
            color: palette.textSecondary,
          }}
        >
          {subtitle}
        </div>
      )}
    </div>
    <div style={{ flexShrink: 0 }}>
      <SamRig
        pose={samPose}
        isSpeaking={isSpeaking}
        palette={palette}
        height={samHeight}
        note={samNote}
        flipX
        compactBubble
        wordTimings={wordTimings}
        category={category}
        tone={tone}
      />
    </div>
  </div>
);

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
// 1. PhysicsCoinGate (Responsive 16:9 & 9:16)
// ============================================================================
export const PhysicsCoinGate: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
  sfxFiles,
  category,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const isVertical = height > width;
  const osd = scene.on_screen_data;

  const words = React.useMemo(() => normalizeSceneWordTimings(scene, fps), [scene, fps]);
  const baseStat = osd.secondary_stat || "65 pts";
  const targetStat = osd.primary_stat || "90 pts";
  const maxSyncF = Math.max(48, Math.floor(durationInFrames * 0.58));

  // Word-synced beat triggers: gate opens on entry threshold mention; coins + roll-up fire on bonus/target mention
  const gateStartFrame = findKeywordBeatFrame(
    words,
    [baseStat, "gate", "minimum", "threshold", "opens", "unlock"],
    isVertical ? 10 : 18,
    { minFrame: 4, maxFrame: Math.min(60, maxSyncF) }
  );
  const counterStartFrame = findKeywordBeatFrame(
    words,
    [targetStat, "bonus", "stack", "invite", "invitations", "points", "ninety", "eighty"],
    Math.max(gateStartFrame + 6, isVertical ? 16 : 26),
    { minFrame: Math.max(8, gateStartFrame + 2), maxFrame: maxSyncF }
  );
  const chipBeatFrames = resolveItemBeatFrames(
    words,
    (osd.items || []).slice(0, 3),
    Math.max(18, counterStartFrame),
    7,
    Math.max(60, durationInFrames - 24)
  );

  const gateOpen = spring({
    frame: Math.max(0, frame - gateStartFrame),
    fps,
    config: { damping: 14, stiffness: isVertical ? 115 : 90, mass: 1.0 },
  });
  const counterSpring = spring({
    frame: Math.max(0, frame - counterStartFrame),
    fps,
    config: { damping: 14, stiffness: isVertical ? 95 : 75, mass: 1.0 },
  });

  const parsedBase = parseNum(baseStat);
  const parsedTarget = parseNum(targetStat);

  const liveScore =
    parsedBase && parsedTarget
      ? `${parsedTarget.prefix}${Math.round(
          parsedBase.target + (parsedTarget.target - parsedBase.target) * counterSpring
        ).toLocaleString("en-AU")}${parsedTarget.suffix}`
      : formatRollup(targetStat, counterSpring);

  const gateBarY = interpolate(gateOpen, [0, 1], [235, 76]);

  const startBase = Math.max(6, counterStartFrame - 2);
  const coinLaunches = [
    { startFrame: startBase, p0: [145, 376] as [number, number], ctrl: [345, 52] as [number, number], p2: [558, 276] as [number, number], label: "+5" },
    { startFrame: startBase + 10, p0: [155, 382] as [number, number], ctrl: [365, 80] as [number, number], p2: [558, 276] as [number, number], label: "+10" },
    { startFrame: startBase + 20, p0: [135, 372] as [number, number], ctrl: [350, 32] as [number, number], p2: [558, 276] as [number, number], label: "+5" },
    { startFrame: startBase + 30, p0: [160, 380] as [number, number], ctrl: [375, 66] as [number, number], p2: [558, 276] as [number, number], label: "+5" },
  ];

  const meterRatio =
    parsedBase && parsedTarget && parsedTarget.target > 0
      ? Math.min(0.96, Math.max(0.25, (parsedBase.target + (parsedTarget.target - parsedBase.target) * counterSpring) / (parsedTarget.target * 1.08)))
      : 0.3 + 0.62 * counterSpring;

  const physicsVaultCard = (
    <div
      style={{
        flex: 1,
        height: isVertical ? undefined : 760,
        borderRadius: 30,
        background: palette.cardBg,
        border: `2.5px solid ${palette.accent}`,
        boxShadow: palette.cardShadow,
        position: "relative",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: isVertical ? "22px 24px" : "32px 36px",
      }}
    >
      <svg
        width="920"
        height="540"
        viewBox="0 0 920 540"
        style={{ width: "100%", height: isVertical ? 495 : 530, overflow: "visible", margin: isVertical ? "auto 0" : undefined }}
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

        <line x1="40" y1="478" x2="880" y2="478" stroke={palette.cardBorder} strokeWidth="4" strokeLinecap="round" />

        {/* Entry Pad */}
        <g transform="translate(56, 392)">
          <rect x="0" y="0" width="178" height="84" rx="18" fill={palette.bgSubtle} stroke={palette.cardBorder} strokeWidth="2" />
          <text x="89" y="32" textAnchor="middle" fill={palette.textSecondary} fontSize="15" fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading}>
            ENTRY GATE
          </text>
          <text x="89" y="66" textAnchor="middle" fill={palette.textPrimary} fontSize="28" fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading}>
            {baseStat}
          </text>
        </g>

        {/* Hydraulic Pillars + Moving Gate */}
        <rect x="292" y="34" width="28" height="444" rx="10" fill="url(#metal-piston)" />
        <rect x="466" y="34" width="28" height="444" rx="10" fill="url(#metal-piston)" />
        <rect x="278" y="20" width="230" height="28" rx="10" fill="#1E293B" stroke={palette.accent} strokeWidth="2.5" />
        <rect x="386" y="44" width="14" height={Math.max(24, gateBarY - 38)} fill="#CBD5E1" />

        <g transform={`translate(306, ${gateBarY.toFixed(1)})`}>
          <rect x="0" y="0" width="174" height="62" rx="12" fill="url(#hazard-stripe)" stroke={STYLE_GUIDE.coral} strokeWidth="3" />
          <rect x="18" y="12" width="138" height="38" rx="8" fill="rgba(15, 23, 42, 0.92)" />
          <text x="87" y="38" textAnchor="middle" fill="#FFFFFF" fontSize="21" fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading}>
            {gateOpen > 0.65 ? "GATE OPEN" : "LOCKED"}
          </text>
        </g>

        <path d="M145 380 Q355 56 558 276" stroke={STYLE_GUIDE.amber} strokeWidth="3" strokeDasharray="10 10" strokeOpacity="0.35" fill="none" />

        {/* Score Vault Target */}
        <g transform="translate(556, 152)">
          <rect x="-8" y="-8" width="326" height="268" rx="32" fill="none" stroke={palette.accent} strokeWidth="3" strokeOpacity={0.35 + 0.35 * Math.sin(frame / 7)} />
          <rect x="0" y="0" width="310" height="252" rx="26" fill={palette.bgSubtle} stroke={palette.accent} strokeWidth="3" />
          <text x="155" y="54" textAnchor="middle" fill={palette.accent} fontSize="19" fontWeight="800" letterSpacing="2" fontFamily={STYLE_GUIDE.fontHeading}>
            COMPETITIVE SCORE
          </text>
          <text x="155" y="148" textAnchor="middle" fill={palette.textPrimary} fontSize={liveScore.length > 7 ? "60" : "76"} fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading}>
            {liveScore}
          </text>
          <rect x="42" y="182" width="226" height="40" rx="20" fill={palette.accentSoft} />
          <text x="155" y="208" textAnchor="middle" fill={palette.accent} fontSize="18" fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading}>
            REAL INVITATION BAND
          </text>
        </g>

        {/* Parabolic Coins + Impact Spark Bursts */}
        {coinLaunches.map((coin, idx) => {
          const localF = frame - coin.startFrame;
          const flightDur = 24;
          if (localF < 0) return null;

          if (localF <= flightDur) {
            const t = localF / flightDur;
            const [cx, cy] = quadBezier(t, coin.p0, coin.ctrl, coin.p2);
            const spinX = Math.max(0.28, Math.abs(Math.cos(localF * 0.35)));
            return (
              <g key={`coin-${idx}`} transform={`translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`}>
                <ellipse cx="0" cy="0" rx={26 * spinX} ry="26" fill="url(#gold-coin)" stroke="#FEF3C7" strokeWidth="3" />
                <text x="0" y="7" textAnchor="middle" fill="#0F172A" fontSize="18" fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading} transform={`scale(${spinX.toFixed(3)}, 1)`}>
                  {coin.label}
                </text>
              </g>
            );
          }

          const burstF = localF - flightDur;
          if (burstF <= 20) {
            const bt = burstF / 20;
            const [ix, iy] = coin.p2;
            return (
              <g key={`burst-${idx}`} transform={`translate(${ix}, ${iy})`} opacity={1 - bt}>
                <circle cx="0" cy="0" r={18 + bt * 64} stroke={STYLE_GUIDE.amber} strokeWidth={4 * (1 - bt) + 1} fill="none" />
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

      {isVertical && (
        <div
          style={{
            marginBottom: 16,
            padding: "16px 20px",
            borderRadius: 18,
            background: palette.bgSubtle,
            border: `1.5px solid ${palette.cardBorder}`,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <span style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 16, letterSpacing: "0.08em", color: palette.textSecondary, textTransform: "uppercase" }}>
              INVITATION MOMENTUM
            </span>
            <span style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 20, color: palette.accent }}>
              {baseStat} → {liveScore}
            </span>
          </div>
          <div style={{ height: 18, borderRadius: 999, background: palette.isLight ? "rgba(15,23,42,0.10)" : "rgba(248,250,252,0.10)", overflow: "hidden", position: "relative" }}>
            <div
              style={{
                width: `${(meterRatio * 100).toFixed(1)}%`,
                height: "100%",
                borderRadius: 999,
                background: `linear-gradient(90deg, ${STYLE_GUIDE.amber}, ${palette.accent})`,
              }}
            />
          </div>
        </div>
      )}

      {osd.items && osd.items.length > 0 && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${Math.min(3, osd.items.length)}, 1fr)`,
            gap: 14,
            paddingTop: 16,
            borderTop: `1.5px solid ${palette.cardBorder}`,
          }}
        >
          {osd.items.slice(0, 3).map((item, i) => {
            const pop = spring({ frame: Math.max(0, frame - (chipBeatFrames[i] ?? 18 + i * 7)), fps, config: { damping: 14, stiffness: 190 } });
            return (
              <div
                key={i}
                style={{
                  padding: isVertical ? "12px 14px" : "14px 18px",
                  borderRadius: 16,
                  background: item.highlight ? palette.accentSoft : palette.bgSubtle,
                  border: `1.5px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
                  transform: `translateY(${(1 - pop) * 14}px)`,
                  opacity: pop,
                }}
              >
                <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: isVertical ? 23 : 26, color: item.highlight ? palette.accent : palette.textPrimary }}>
                  {item.value}
                </div>
                <div style={{ fontFamily: STYLE_GUIDE.fontBody, fontWeight: 600, fontSize: isVertical ? 16 : 18, color: palette.textSecondary }}>
                  {item.label}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const coinSfxLayer = sfxFiles ? (
    <>
      <SfxTrigger from={gateStartFrame} cue="data_tick" sfxFiles={sfxFiles} volume={0.11} durationInFrames={8} />
      {coinLaunches.map((coin, idx) => (
        <SfxTrigger
          key={`coin-sfx-${idx}`}
          from={coin.startFrame + 24}
          cue="coin_chime"
          sfxFiles={sfxFiles}
          volume={0.11}
          durationInFrames={18}
        />
      ))}
    </>
  ) : null;

  if (isVertical) {
    return (
      <>
        {coinSfxLayer}
        <div style={STAGE_9X16}>
          <VerticalHeroHeader
            kicker={scene.chapter_label || "THRESHOLD GATE"}
            headline={osd.headline}
            subtitle={osd.subtitle}
            samPose={scene.sam_pose || "surprised_jump"}
            samNote={osd.sam_note}
            isSpeaking={isSpeaking}
            palette={palette}
            samHeight={196}
            wordTimings={words}
            category={category}
          />
          {physicsVaultCard}
        </div>
      </>
    );
  }

  return (
    <>
      {coinSfxLayer}
      <div style={STAGE_16X9}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 38, height: "100%" }}>
          <div style={{ flex: "0 0 41%", display: "flex", flexDirection: "column", justifyContent: "space-between", height: "100%", paddingTop: 10 }}>
            <div>
              <KickerBadge text={scene.chapter_label || "THRESHOLD GATE"} palette={palette} />
              <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 56, lineHeight: 1.05, letterSpacing: "-0.02em", color: palette.textPrimary }}>
                {osd.headline}
              </div>
              {osd.subtitle && (
                <div style={{ marginTop: 14, fontFamily: STYLE_GUIDE.fontBody, fontWeight: 500, fontSize: 24, lineHeight: 1.35, color: palette.textSecondary }}>
                  {osd.subtitle}
                </div>
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-start", paddingLeft: 18 }}>
              <SamRig pose={scene.sam_pose || "surprised_jump"} isSpeaking={isSpeaking} palette={palette} height={340} note={osd.sam_note} wordTimings={words} category={category} />
            </div>
          </div>
          {physicsVaultCard}
        </div>
      </div>
    </>
  );
};

// ============================================================================
// 2. InteractiveAusMap (Responsive 16:9 & 9:16)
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
  sfxFiles,
  category,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const isVertical = height > width;
  const osd = scene.on_screen_data;

  const rawCities =
    osd.map_cities && osd.map_cities.length > 0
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

  const words = React.useMemo(() => normalizeSceneWordTimings(scene, fps), [scene, fps]);
  const maxPinF = Math.max(52, Math.floor(durationInFrames * 0.62));
  const pinBeatFrames = resolveItemBeatFrames(
    words,
    activeCities.map((c) => `${c.label} ${c.state}`),
    8,
    7,
    maxPinF
  );
  const routeStartFrame = findKeywordBeatFrame(
    words,
    ["regional", "state", "pathway", "pathways", "route", "routes", "extra", "points"],
    isVertical ? 12 : 20,
    { minFrame: 6, maxFrame: maxPinF }
  );

  const p = frame / Math.max(1, durationInFrames - 1);
  const mapZoom = interpolate(p, [0, 0.35, 0.78, 1], [0.96, 1.12, 1.18, 1.06]);
  const mapPanX = interpolate(p, [0, 0.4, 0.8, 1], [14, -32, -52, -18]);
  const mapPanY = interpolate(p, [0, 0.4, 0.8, 1], [8, -20, -28, -10]);

  const routeProgress = spring({
    frame: Math.max(0, frame - routeStartFrame),
    fps,
    config: { damping: 16, stiffness: isVertical ? 70 : 55, mass: 1.0 },
  });

  const mapViewport = (
    <div
      style={{
        flex: isVertical ? 1 : "0 0 58%",
        height: isVertical ? undefined : 760,
        borderRadius: 30,
        background: palette.cardBg,
        border: `2.5px solid ${palette.cardBorder}`,
        boxShadow: palette.cardShadow,
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 20,
          left: 22,
          zIndex: 20,
          display: "flex",
          alignItems: "center",
          gap: 9,
          padding: "8px 16px",
          borderRadius: 999,
          background: "rgba(15, 23, 42, 0.90)",
          border: `1.5px solid ${palette.accent}`,
        }}
      >
        <div
          style={{
            width: 9,
            height: 9,
            borderRadius: "50%",
            background: palette.accent,
            opacity: 0.45 + 0.55 * Math.sin(frame / 6),
          }}
        />
        <span style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 15, letterSpacing: "0.1em", color: "#FFFFFF" }}>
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
          transformOrigin: "54% 52%",
        }}
      >
        {[160, 320, 480].map((y) => (
          <line key={`lat-${y}`} x1="40" y1={y} x2="840" y2={y} stroke={palette.gridLine} strokeWidth="1.5" strokeDasharray="6 6" />
        ))}
        {[220, 440, 660].map((x) => (
          <line key={`lon-${x}`} x1={x} y1="40" x2={x} y2="600" stroke={palette.gridLine} strokeWidth="1.5" strokeDasharray="6 6" />
        ))}

        {/* Australia Mainland + Tasmania */}
        <path
          d="M158 262 L212 204 L286 168 L344 134 L418 92 L478 96 L516 146 L546 156 L588 86 L618 112 L652 178 L718 242 L764 316 L750 398 L714 452 L658 494 L594 486 L552 454 L518 430 L476 410 L424 388 L352 384 L284 414 L198 424 L152 386 L132 326 Z"
          fill="#1E293B"
          stroke={palette.accent}
          strokeWidth="4"
          strokeLinejoin="round"
        />
        <path d="M618 534 L672 534 L664 576 L632 580 Z" fill="#1E293B" stroke={palette.accent} strokeWidth="3.5" strokeLinejoin="round" />

        {/* State Borders */}
        <path
          d="M374 148 L374 386 M374 282 L552 282 M552 158 L552 336 M552 336 L748 336 M584 336 L584 472 M584 432 L704 452"
          stroke="rgba(248, 250, 252, 0.24)"
          strokeWidth="2"
          strokeDasharray="6 5"
          fill="none"
        />

        {[
          { x: 256, y: 298, t: "WA" },
          { x: 454, y: 208, t: "NT" },
          { x: 472, y: 356, t: "SA" },
          { x: 644, y: 254, t: "QLD" },
          { x: 652, y: 392, t: "NSW" },
          { x: 616, y: 458, t: "VIC" },
        ].map((st) => (
          <text key={st.t} x={st.x} y={st.y} textAnchor="middle" fill="rgba(248, 250, 252, 0.22)" fontSize="24" fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading}>
            {st.t}
          </text>
        ))}

        {/* Dashed Flight Arcs */}
        {activeCities.slice(1).map((dest, idx) => {
          const origin = activeCities[0];
          const mx = (origin.x + dest.x) / 2;
          const my = Math.min(origin.y, dest.y) - 65 - idx * 14;
          return (
            <path
              key={`arc-${idx}`}
              d={`M${origin.x} ${origin.y} Q${mx} ${my} ${dest.x} ${dest.y}`}
              stroke={idx % 2 === 0 ? STYLE_GUIDE.amber : palette.accent}
              strokeWidth="3.5"
              strokeDasharray="10 8"
              strokeDashoffset={(1 - routeProgress) * 520 - frame * 1.1}
              fill="none"
              opacity={routeProgress}
            />
          );
        })}

        {/* Bouncing Radar Pins + Ripple Rings (anchored to spoken city timestamps) */}
        {activeCities.map((city, idx) => {
          const pinFrame = pinBeatFrames[idx] ?? 8 + idx * 7;
          const drop = spring({ frame: Math.max(0, frame - pinFrame), fps, config: { damping: 9, stiffness: 210, mass: 0.7 } });
          const ripplePhase = ((frame + idx * 14) % 42) / 42;
          const pinCol = idx === 0 ? STYLE_GUIDE.coral : STYLE_GUIDE.amber;
          return (
            <g key={city.label} opacity={drop}>
              <circle cx={city.x} cy={city.y} r={10 + ripplePhase * 42} stroke={pinCol} strokeWidth="2.5" fill="none" opacity={(1 - ripplePhase) * 0.8} />
              <g transform={`translate(${city.x}, ${(city.y - (1 - drop) * 48).toFixed(1)})`}>
                <circle cx="0" cy="0" r={idx === 0 ? 11 : 8.5} fill={pinCol} stroke="#FFFFFF" strokeWidth="3" />
                <rect x={city.ldx} y={city.ldy} width="104" height="30" rx="15" fill="rgba(15, 23, 42, 0.94)" stroke={pinCol} strokeWidth="1.8" />
                <text x={city.ldx + 52} y={city.ldy + 20} textAnchor="middle" fill="#FFFFFF" fontSize="15" fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading}>
                  {city.label}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );

  const mapSfxLayer = sfxFiles ? (
    <>
      {activeCities.slice(0, 4).map((_, idx) => (
        <SfxTrigger key={`pin-sfx-${idx}`} from={pinBeatFrames[idx] ?? 8 + idx * 7} cue="pop" sfxFiles={sfxFiles} volume={0.10} durationInFrames={10} />
      ))}
      <SfxTrigger from={routeStartFrame + 16} cue="ding" sfxFiles={sfxFiles} volume={0.11} durationInFrames={18} />
    </>
  ) : null;

  if (isVertical) {
    return (
      <>
        {mapSfxLayer}
        <div style={STAGE_9X16}>
          <VerticalHeroHeader
            kicker={scene.chapter_label || "AUSTRALIA MAP"}
            headline={osd.headline}
            subtitle={osd.subtitle}
            samPose={scene.sam_pose || "pointing_at_graph"}
            samNote={osd.sam_note}
            isSpeaking={isSpeaking}
            palette={palette}
            samHeight={190}
            wordTimings={words}
            category={category}
          />
        {mapViewport}
        {osd.items && osd.items.length > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(3, osd.items.length)}, 1fr)`, gap: 14, flexShrink: 0 }}>
            {osd.items.slice(0, 3).map((item, idx) => {
              const pop = spring({ frame: Math.max(0, frame - 14 - idx * 7), fps, config: { damping: 13, stiffness: 195 } });
              return (
                <div
                  key={idx}
                  style={{
                    padding: "16px 18px",
                    borderRadius: 18,
                    background: item.highlight ? palette.accentSoft : palette.cardBg,
                    border: `2px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
                    transform: `translateY(${(1 - pop) * 16}px)`,
                    opacity: pop,
                  }}
                >
                  <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 25, color: item.highlight ? palette.accent : palette.textPrimary }}>
                    {item.value}
                  </div>
                  <div style={{ fontFamily: STYLE_GUIDE.fontBody, fontWeight: 600, fontSize: 17, color: palette.textSecondary, marginTop: 2 }}>
                    {item.label}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </div>
      </>
    );
  }

  return (
    <>
      {mapSfxLayer}
      <div style={STAGE_16X9}>
        <div style={{ display: "flex", alignItems: "center", gap: 44, height: "100%" }}>
          {mapViewport}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", height: 760 }}>
            <div>
              <KickerBadge text={scene.chapter_label || "REGIONAL MAP"} palette={palette} />
              <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 52, lineHeight: 1.06, letterSpacing: "-0.02em", color: palette.textPrimary }}>
                {osd.headline}
              </div>
              {osd.subtitle && (
                <div style={{ marginTop: 12, fontFamily: STYLE_GUIDE.fontBody, fontWeight: 500, fontSize: 23, lineHeight: 1.35, color: palette.textSecondary }}>
                  {osd.subtitle}
                </div>
              )}
              {osd.items && osd.items.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 22 }}>
                  {osd.items.slice(0, 3).map((item, idx) => {
                    const pop = spring({ frame: Math.max(0, frame - 16 - idx * 8), fps, config: { damping: 13, stiffness: 190 } });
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
                        <span style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 23, color: palette.textPrimary }}>
                          {item.label}
                        </span>
                        <span style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 24, color: item.highlight ? palette.accent : palette.textSecondary }}>
                          {item.value}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", paddingRight: 10 }}>
              <SamRig pose={scene.sam_pose || "pointing_at_graph"} isSpeaking={isSpeaking} palette={palette} height={265} note={osd.sam_note} flipX wordTimings={words} category={category} />
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

// ============================================================================
// 3. LiveLineChart (Responsive 16:9 & 9:16)
// ============================================================================
export const LiveLineChart: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
  sfxFiles,
  category,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const isVertical = height > width;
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

  const words = React.useMemo(() => normalizeSceneWordTimings(scene, fps), [scene, fps]);
  const maxChartF = Math.max(60, Math.floor(durationInFrames * 0.78));
  const milestoneFrames = resolveItemBeatFrames(
    words,
    rawItems,
    6,
    isVertical ? 10 : 14,
    maxChartF
  );
  const peakIdx = Math.max(
    1,
    rawItems.findIndex((r) => r.highlight)
  );
  const peakItem = rawItems[peakIdx];
  const peakBeatFrame = findKeywordBeatFrame(
    words,
    ["peak", "peaks", "highest", "maximum", peakItem?.label || "", peakItem?.value || ""],
    milestoneFrames[peakIdx] ?? 24,
    { minFrame: 10, maxFrame: maxChartF }
  );

  const chartW = 860;
  const chartH = isVertical ? 540 : 440;
  const padL = 70;
  const padR = 45;
  const padT = isVertical ? 76 : 58;
  const padB = 64;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const maxY = Math.max(10, ...rawItems.map((it) => Number(it.numeric) || 0)) * 1.15;
  const pts = rawItems.map((it, i) => {
    const x = padL + (i / Math.max(1, rawItems.length - 1)) * plotW;
    const y = padT + plotH - (Math.max(0, Number(it.numeric) || 0) / maxY) * plotH;
    return { x, y, item: it };
  });

  let linePath = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = (p0.x + p1.x) / 2;
    linePath += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  // Smooth word-synced draw progression anchored to the spoken peak + final milestone frames
  const drawStartF = Math.max(4, Math.min(milestoneFrames[0] ?? 6, Math.max(4, peakBeatFrame - 12)));
  const drawEndF = Math.max(peakBeatFrame + 16, milestoneFrames[milestoneFrames.length - 1] ?? 54);
  const peakRatio = peakIdx / Math.max(1, rawItems.length - 1);
  const rawLinearProg =
    frame <= drawStartF
      ? 0
      : frame <= peakBeatFrame
      ? interpolate(frame, [drawStartF, Math.max(drawStartF + 1, peakBeatFrame)], [0, peakRatio], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : interpolate(frame, [peakBeatFrame, Math.max(peakBeatFrame + 1, drawEndF)], [peakRatio, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
  const springEase = spring({
    frame: Math.max(0, frame - drawStartF),
    fps,
    config: { damping: 20, stiffness: isVertical ? 60 : 45, mass: 1.0 },
  });
  const drawProg = Math.max(0, Math.min(1, rawLinearProg * 0.72 + springEase * 0.28));
  const pathApproxLen = 1400;

  const segFloat = drawProg * (pts.length - 1);
  const segIdx = Math.min(pts.length - 2, Math.floor(segFloat));
  const segT = segFloat - segIdx;
  const dotX = interpolate(segT, [0, 1], [pts[segIdx].x, pts[segIdx + 1].x]);
  const dotY = interpolate(segT, [0, 1], [pts[segIdx].y, pts[segIdx + 1].y]);
  const dotNum = interpolate(segT, [0, 1], [pts[segIdx].item.numeric, pts[segIdx + 1].item.numeric]);

  const sampleParsed = parseNum(rawItems.find((r) => r.highlight)?.value || rawItems[0].value);
  const liveDotLabel = sampleParsed
    ? `${sampleParsed.prefix}${Math.round(dotNum).toLocaleString("en-AU")}${sampleParsed.suffix}`
    : `${Math.round(dotNum)}`;

  const chartGlass = getGlassCardSurface(palette, false);
  const chartCard = (
    <div
      style={{
        flex: 1,
        height: isVertical ? undefined : 760,
        borderRadius: 30,
        ...chartGlass,
        padding: isVertical ? "28px 28px" : "36px 40px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <GlassSpecularSweep frame={frame} isLight={palette.isLight} period={150} travelPx={1260} />
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          paddingBottom: 14,
          borderBottom: `1.5px solid ${palette.cardBorder}`,
          position: "relative",
          zIndex: 6,
        }}
      >
        <span style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 19, letterSpacing: "0.08em", color: palette.textSecondary, textTransform: "uppercase" }}>
          LIVE CURVE TRACKER
        </span>
        <div
          style={{
            padding: "8px 20px",
            borderRadius: 999,
            background: palette.accent,
            color: palette.accentFg,
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 24,
            boxShadow: "0 8px 20px rgba(15, 23, 42, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.35)",
          }}
        >
          {osd.primary_stat || liveDotLabel}
        </div>
      </div>

      <svg
        width={chartW}
        height={chartH}
        viewBox={`0 0 ${chartW} ${chartH}`}
        style={{ width: "100%", height: isVertical ? 545 : 510, overflow: "visible", margin: isVertical ? "auto 0" : undefined, position: "relative", zIndex: 6 }}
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

        {[0, 0.25, 0.5, 0.75, 1].map((g, i) => {
          const gy = padT + plotH * (1 - g);
          return (
            <g key={i}>
              <line x1={padL} y1={gy} x2={padL + plotW} y2={gy} stroke={palette.gridLine} strokeWidth="1.5" strokeDasharray="6 6" />
              <text x={padL - 14} y={gy + 5} textAnchor="end" fill={palette.textSecondary} fontSize="15" fontWeight="600" fontFamily={STYLE_GUIDE.fontBody}>
                {Math.round(maxY * g)}
              </text>
            </g>
          );
        })}

        <path d={areaPath} fill="url(#area-glow)" clipPath="url(#area-reveal-clip)" />
        {/* Soft 2.5D Outer Curve Glow Halo */}
        <path
          d={linePath}
          stroke={palette.accent}
          strokeWidth="15"
          strokeOpacity="0.18"
          strokeLinecap="round"
          fill="none"
          strokeDasharray={pathApproxLen}
          strokeDashoffset={pathApproxLen * (1 - drawProg)}
        />
        <path
          d={linePath}
          stroke={palette.accent}
          strokeWidth="6.5"
          strokeLinecap="round"
          fill="none"
          strokeDasharray={pathApproxLen}
          strokeDashoffset={pathApproxLen * (1 - drawProg)}
        />

        {pts.map((pt, i) => {
          const reached = drawProg >= i / Math.max(1, pts.length - 1) - 0.04;
          return (
            <g key={i}>
              <circle cx={pt.x} cy={pt.y} r={pt.item.highlight ? 10 : 6.5} fill={pt.item.highlight ? STYLE_GUIDE.amber : palette.accent} stroke={palette.bg} strokeWidth="3" opacity={reached ? 1 : 0.2} />
              <text x={pt.x} y={padT + plotH + 34} textAnchor="middle" fill={pt.item.highlight ? palette.accent : palette.textSecondary} fontSize="18" fontWeight="700" fontFamily={STYLE_GUIDE.fontHeading}>
                {pt.item.label}
              </text>
              {pt.item.highlight && reached && (
                <g transform={`translate(${pt.x}, ${pt.y - 26})`}>
                  <rect x="-72" y="-32" width="144" height="34" rx="17" fill={STYLE_GUIDE.amber} />
                  <text x="0" y="-10" textAnchor="middle" fill={STYLE_GUIDE.navy} fontSize="17" fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading}>
                    PEAK {pt.item.value}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        <g transform={`translate(${dotX.toFixed(1)}, ${dotY.toFixed(1)})`}>
          <circle cx="0" cy="0" r="22" fill={palette.accent} fillOpacity="0.28" />
          <circle cx="0" cy="0" r="10" fill="#FFFFFF" stroke={palette.accent} strokeWidth="4" />
          <g transform="translate(0, -48)">
            <rect x="-54" y="-16" width="108" height="36" rx="12" fill={STYLE_GUIDE.navy} stroke={palette.accent} strokeWidth="2" />
            <text x="0" y="8" textAnchor="middle" fill="#FFFFFF" fontSize="19" fontWeight="800" fontFamily={STYLE_GUIDE.fontHeading}>
              {liveDotLabel}
            </text>
          </g>
        </g>
      </svg>

      {isVertical && rawItems.length >= 3 && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: 12,
            paddingTop: 14,
            borderTop: `1.5px solid ${palette.cardBorder}`,
          }}
        >
          {[
            rawItems[0],
            rawItems.find((r) => r.highlight) || rawItems[Math.floor(rawItems.length / 2)],
            rawItems[rawItems.length - 1],
          ].map((it, idx) => (
            <div
              key={idx}
              style={{
                padding: "12px 14px",
                borderRadius: 16,
                background: it.highlight ? palette.accentSoft : palette.bgSubtle,
                border: `1.5px solid ${it.highlight ? palette.accent : palette.cardBorder}`,
              }}
            >
              <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 22, color: it.highlight ? palette.accent : palette.textPrimary }}>
                {it.value}
              </div>
              <div style={{ fontFamily: STYLE_GUIDE.fontBody, fontWeight: 600, fontSize: 16, color: palette.textSecondary }}>
                {it.label}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const chartSfxLayer = sfxFiles ? (
    <>
      {milestoneFrames.slice(0, 3).map((fTick, idx) => (
        <SfxTrigger key={`tick-sfx-${idx}`} from={fTick} cue="data_tick" sfxFiles={sfxFiles} volume={0.09} durationInFrames={6} />
      ))}
      <SfxTrigger from={peakBeatFrame} cue="ding" sfxFiles={sfxFiles} volume={0.13} durationInFrames={18} />
    </>
  ) : null;

  if (isVertical) {
    return (
      <>
        {chartSfxLayer}
        <div style={STAGE_9X16}>
          <VerticalHeroHeader
            kicker={scene.chapter_label || "LIVE TREND CURVE"}
            headline={osd.headline}
            subtitle={osd.subtitle}
            samPose={scene.sam_pose || "thinking_tilt"}
            samNote={osd.sam_note}
            isSpeaking={isSpeaking}
            palette={palette}
            samHeight={192}
            wordTimings={words}
            category={category}
          />
          {chartCard}
        </div>
      </>
    );
  }

  return (
    <>
      {chartSfxLayer}
      <div style={STAGE_16X9}>
        <div style={{ display: "flex", alignItems: "center", gap: 44, height: "100%" }}>
          <div style={{ flex: "0 0 38%", display: "flex", flexDirection: "column", justifyContent: "space-between", height: 760 }}>
            <div>
              <KickerBadge text={scene.chapter_label || "LIVE TREND CURVE"} palette={palette} />
              <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 54, lineHeight: 1.05, letterSpacing: "-0.02em", color: palette.textPrimary }}>
                {osd.headline}
              </div>
              {osd.subtitle && (
                <div style={{ marginTop: 14, fontFamily: STYLE_GUIDE.fontBody, fontWeight: 500, fontSize: 23, lineHeight: 1.36, color: palette.textSecondary }}>
                  {osd.subtitle}
                </div>
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-start", paddingLeft: 12 }}>
              <SamRig pose={scene.sam_pose || "thinking_tilt"} isSpeaking={isSpeaking} palette={palette} height={325} note={osd.sam_note} wordTimings={words} category={category} />
            </div>
          </div>
          {chartCard}
        </div>
      </div>
    </>
  );
};

// ============================================================================
// 4. AnimatedBarRace (Responsive 16:9 & 9:16)
// ============================================================================
export const AnimatedBarRace: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
  sfxFiles,
  category,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const isVertical = height > width;
  const osd = scene.on_screen_data;
  const items = (osd.items || []).slice(0, 4);
  const maxVal = Math.max(1, ...items.map((it) => Number(it.numeric) || 0));
  const shimmerX = interpolate((frame * 9) % 1100, [0, 1100], [-220, 960]);

  const words = React.useMemo(() => normalizeSceneWordTimings(scene, fps), [scene, fps]);
  const barBeatFrames = resolveItemBeatFrames(
    words,
    items,
    6,
    8,
    Math.max(54, Math.floor(durationInFrames * 0.72))
  );

  const barsGlass = getGlassCardSurface(palette, false);
  const barsCard = (
    <div
      style={{
        flex: 1,
        height: isVertical ? undefined : 760,
        borderRadius: 30,
        ...barsGlass,
        padding: isVertical ? "32px 28px" : "42px 44px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        gap: items.length <= 3 ? 38 : 26,
        position: "relative",
        overflow: "hidden",
      }}
    >
      <GlassSpecularSweep frame={frame} isLight={palette.isLight} period={145} travelPx={1260} />
      {items.map((item, idx) => {
        const barStartF = barBeatFrames[idx] ?? 6 + idx * 8;
        const barElastic = spring({
          frame: Math.max(0, frame - barStartF),
          fps,
          config: { damping: 8.5, stiffness: 135, mass: 0.8 },
        });
        const rollupProg = spring({
          frame: Math.max(0, frame - barStartF),
          fps,
          config: { damping: 18, stiffness: 90 },
        });
        const ratio = item.numeric > 0 ? item.numeric / maxVal : Math.max(0.3, 0.95 - idx * 0.2);
        const widthPct = Math.min(100, Math.max(12, ratio * 100 * barElastic));
        const liveText = formatRollup(item.value || `${item.numeric}`, rollupProg);
        const barBg = item.highlight ? palette.accent : palette.isLight ? "#334155" : "#475569";

        return (
          <div key={idx}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 11,
                    background: item.highlight ? palette.accent : palette.accentSoft,
                    color: item.highlight ? palette.accentFg : palette.accent,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 19,
                  }}
                >
                  #{idx + 1}
                </span>
                <span style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: isVertical ? 25 : 28, color: palette.textPrimary }}>
                  {item.label}
                </span>
              </div>
              <span style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: isVertical ? 32 : 36, color: item.highlight ? palette.accent : palette.textPrimary }}>
                {liveText}
              </span>
            </div>

            <div
              style={{
                height: items.length <= 3 ? 48 : 38,
                borderRadius: 14,
                background: palette.isLight ? "rgba(15,23,42,0.08)" : "rgba(248,250,252,0.09)",
                border: palette.isLight ? "1px solid rgba(15,23,42,0.08)" : "1px solid rgba(248,250,252,0.10)",
                boxShadow: "inset 0 2px 5px rgba(2, 6, 23, 0.20)",
                overflow: "hidden",
                position: "relative",
              }}
            >
              <div
                style={{
                  width: `${widthPct}%`,
                  height: "100%",
                  borderRadius: 14,
                  background: item.highlight
                    ? `linear-gradient(180deg, rgba(255,255,255,0.22) 0%, transparent 55%), ${barBg}`
                    : `linear-gradient(180deg, rgba(255,255,255,0.12) 0%, transparent 60%), ${barBg}`,
                  boxShadow: item.highlight
                    ? "0 6px 18px rgba(15, 23, 42, 0.30), inset 0 1.5px 0 rgba(255,255,255,0.42)"
                    : "inset 0 1px 0 rgba(255,255,255,0.20)",
                  position: "relative",
                  overflow: "hidden",
                }}
              >
                {item.highlight && (
                  <div
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      left: shimmerX,
                      width: 150,
                      background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.48), transparent)",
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
  );

  const winnerIdx = Math.max(
    0,
    items.findIndex((it) => it.highlight)
  );
  const barSfxLayer = sfxFiles ? (
    <>
      {items.map((_, idx) => (
        <SfxTrigger key={`bar-sfx-${idx}`} from={barBeatFrames[idx] ?? 6 + idx * 8} cue="data_tick" sfxFiles={sfxFiles} volume={0.10} durationInFrames={6} />
      ))}
      <SfxTrigger from={(barBeatFrames[winnerIdx] ?? 20 + winnerIdx * 8) + 12} cue="ding" sfxFiles={sfxFiles} volume={0.12} durationInFrames={18} />
    </>
  ) : null;

  if (isVertical) {
    return (
      <>
        {barSfxLayer}
        <div style={STAGE_9X16}>
          <VerticalHeroHeader
            kicker={scene.chapter_label || "LEADERBOARD RACE"}
            headline={osd.headline}
            subtitle={osd.subtitle}
            samPose={scene.sam_pose || "pointing_at_graph"}
            samNote={osd.sam_note}
            isSpeaking={isSpeaking}
            palette={palette}
            samHeight={190}
            wordTimings={words}
            category={category}
          />
          {barsCard}
        </div>
      </>
    );
  }

  return (
    <>
      {barSfxLayer}
      <div style={STAGE_16X9}>
        <div style={{ display: "flex", alignItems: "center", gap: 44, height: "100%" }}>
          <div style={{ flex: "0 0 36%", display: "flex", flexDirection: "column", justifyContent: "space-between", height: 760 }}>
            <div>
              <KickerBadge text={scene.chapter_label || "LEADERBOARD RACE"} palette={palette} />
              <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 54, lineHeight: 1.05, color: palette.textPrimary }}>
                {osd.headline}
              </div>
              {osd.subtitle && (
                <div style={{ marginTop: 14, fontFamily: STYLE_GUIDE.fontBody, fontWeight: 500, fontSize: 23, lineHeight: 1.36, color: palette.textSecondary }}>
                  {osd.subtitle}
                </div>
              )}
            </div>
            <SamRig pose={scene.sam_pose || "pointing_at_graph"} isSpeaking={isSpeaking} palette={palette} height={325} note={osd.sam_note} wordTimings={words} category={category} />
          </div>
          {barsCard}
        </div>
      </div>
    </>
  );
};

// ============================================================================
// 5. CardFanDeck (Responsive 16:9 Side-by-Side & 9:16 Stacked 3D Shimmer Deck)
// ============================================================================
export const CardFanDeck: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
  sfxFiles,
  category,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const isVertical = height > width;
  const osd = scene.on_screen_data;
  const cards = (osd.items || []).slice(0, 3);

  const words = React.useMemo(() => normalizeSceneWordTimings(scene, fps), [scene, fps]);
  const cardBeatFrames = resolveItemBeatFrames(
    words,
    cards,
    6,
    9,
    Math.max(54, Math.floor(durationInFrames * 0.7))
  );

  const deckBody = (
    <div
      style={{
        flex: 1,
        display: isVertical ? "flex" : "grid",
        flexDirection: isVertical ? "column" : undefined,
        justifyContent: isVertical ? "center" : undefined,
        gridTemplateColumns: isVertical ? undefined : `repeat(${Math.max(2, cards.length)}, 1fr)`,
        gap: isVertical ? 20 : 32,
        perspective: 1600,
        alignItems: "stretch",
      }}
    >
      {cards.map((card, idx) => {
        const flip = spring({
          frame: Math.max(0, frame - (cardBeatFrames[idx] ?? 6 + idx * 9)),
          fps,
          config: { damping: 12, stiffness: 145, mass: 0.75 },
        });
        const rotY = interpolate(flip, [0, 1], [-80, 0]);
        const fanZ = (idx - 1) * (isVertical ? 0.8 : 1.8) * flip;
        const cardGlass = getGlassCardSurface(palette, Boolean(card.highlight));

        return (
          <div
            key={idx}
            style={{
              borderRadius: 26,
              ...cardGlass,
              padding: isVertical ? "26px 28px" : "36px 34px",
              display: "flex",
              flexDirection: isVertical ? "row" : "column",
              alignItems: isVertical ? "center" : undefined,
              justifyContent: "space-between",
              gap: isVertical ? 20 : 0,
              position: "relative",
              overflow: "hidden",
              transform: `rotateY(${rotY.toFixed(1)}deg) rotate(${fanZ.toFixed(2)}deg) scale(${0.9 + flip * 0.1})`,
              opacity: flip,
            }}
          >
            <GlassSpecularSweep
              frame={frame}
              isLight={palette.isLight}
              highlighted={Boolean(card.highlight)}
              delayFrames={idx * 18}
              period={130}
              travelPx={900}
            />

            <div style={{ flex: 1 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: isVertical ? 8 : 22 }}>
                <span
                  style={{
                    width: isVertical ? 50 : 60,
                    height: isVertical ? 50 : 60,
                    borderRadius: 16,
                    background: card.highlight ? "rgba(15,23,42,0.22)" : palette.accentSoft,
                    border: `2px solid ${card.highlight ? "rgba(255,255,255,0.45)" : palette.accent}`,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: isVertical ? 22 : 26,
                    color: card.highlight ? palette.accentFg : palette.accent,
                    flexShrink: 0,
                  }}
                >
                  0{idx + 1}
                </span>
                {isVertical && (
                  <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 30, lineHeight: 1.1, color: card.highlight ? palette.accentFg : palette.textPrimary }}>
                    {card.label}
                  </div>
                )}
              </div>

              {!isVertical && (
                <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 38, lineHeight: 1.08, color: card.highlight ? palette.accentFg : palette.textPrimary, marginBottom: 14 }}>
                  {card.label}
                </div>
              )}
              {card.subtext && (
                <div style={{ fontFamily: STYLE_GUIDE.fontBody, fontWeight: 500, fontSize: isVertical ? 21 : 23, lineHeight: 1.35, color: card.highlight ? palette.accentFg : palette.textSecondary }}>
                  {card.subtext}
                </div>
              )}
            </div>

            {card.value && (
              <div
                style={{
                  marginTop: isVertical ? 0 : 24,
                  padding: isVertical ? "14px 20px" : "16px 22px",
                  borderRadius: 16,
                  background: card.highlight ? "rgba(15,23,42,0.20)" : palette.accentSoft,
                  border: `1.5px solid ${card.highlight ? "rgba(255,255,255,0.35)" : palette.accent}`,
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: isVertical ? 24 : 30,
                  color: card.highlight ? palette.accentFg : palette.accent,
                  textAlign: "center",
                  flexShrink: 0,
                }}
              >
                {card.value}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const deckSfxLayer = sfxFiles ? (
    <>
      {cards.map((card, idx) => (
        <SfxTrigger
          key={`deck-sfx-${idx}`}
          from={cardBeatFrames[idx] ?? 6 + idx * 9}
          cue={card.highlight ? "coin_chime" : "pop"}
          sfxFiles={sfxFiles}
          volume={card.highlight ? 0.12 : 0.10}
          durationInFrames={16}
        />
      ))}
    </>
  ) : null;

  if (isVertical) {
    return (
      <>
        {deckSfxLayer}
        <div style={STAGE_9X16}>
          <VerticalHeroHeader
            kicker={scene.chapter_label || "3D CARD DECK"}
            headline={osd.headline}
            subtitle={osd.subtitle}
            samPose={scene.sam_pose || "pointing_at_graph"}
            samNote={osd.sam_note}
            isSpeaking={isSpeaking}
            palette={palette}
            samHeight={186}
            wordTimings={words}
            category={category}
          />
          {deckBody}
        </div>
      </>
    );
  }

  return (
    <>
      {deckSfxLayer}
      <div style={STAGE_16X9}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 28 }}>
          <div>
            <KickerBadge text={scene.chapter_label || "3D CARD DECK"} palette={palette} />
            <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 56, lineHeight: 1.05, color: palette.textPrimary }}>
              {osd.headline}
            </div>
          </div>
          <SamRig pose={scene.sam_pose || "pointing_at_graph"} isSpeaking={isSpeaking} palette={palette} height={215} note={osd.sam_note} flipX wordTimings={words} category={category} />
        </div>
        {deckBody}
      </div>
    </>
  );
};

// ============================================================================
// 6. FloatingPropCollage (Responsive 16:9 & 9:16)
// ============================================================================
export const FloatingPropCollage: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
  sfxFiles,
  category,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const isVertical = height > width;
  const osd = scene.on_screen_data;
  const propFocus = String(osd.prop_focus || "passport_stamp").toLowerCase();

  const words = React.useMemo(() => normalizeSceneWordTimings(scene, fps), [scene, fps]);
  const maxPropF = Math.max(54, Math.floor(durationInFrames * 0.65));
  const propKeywords =
    propFocus === "gavel"
      ? ["law", "fine", "fines", "court", "ban", "rule", "rules", "penalty", "ruling"]
      : propFocus === "spinning_coin"
      ? ["dollar", "dollars", "save", "savings", "cost", "rate", "money", "super", "tax", "bonus"]
      : propFocus === "ticking_clock"
      ? ["time", "deadline", "month", "months", "year", "years", "wait", "waiting", "fast"]
      : ["grant", "granted", "approved", "visa", "passport", "pr", "residency", "permanent", "boost", "extra"];
  const stampBeatFrame = findKeywordBeatFrame(
    words,
    propKeywords,
    propFocus === "gavel" ? 14 : isVertical ? 14 : 24,
    { minFrame: 6, maxFrame: maxPropF }
  );
  const boosterBeatFrames = resolveItemBeatFrames(
    words,
    (osd.items || []).slice(0, 3),
    8,
    8,
    Math.max(58, Math.floor(durationInFrames * 0.72))
  );

  const stampSlam = spring({ frame: Math.max(0, frame - stampBeatFrame), fps, config: { damping: 9, stiffness: 260, mass: 0.7 } });
  const inkRing = Math.max(0, Math.min(1, (frame - (stampBeatFrame + 4)) / 22));
  const coinSpinX = Math.max(0.24, Math.abs(Math.cos(frame * 0.14)));
  const planeT = Math.min(1, frame / (isVertical ? 65 : 90));
  const [px, py] = quadBezier(planeT, [36, 158], [290, 12], [540, 86]);
  const minuteAngle = frame * 3.8;
  const hourAngle = frame * 0.45;
  const gavelSwing = -35 + spring({ frame: Math.max(0, frame - stampBeatFrame), fps, config: { damping: 8, stiffness: 240 } }) * 42;

  const propTheater = (
    <div
      style={{
        flex: isVertical ? undefined : "0 0 48%",
        height: isVertical ? 450 : 760,
        borderRadius: 30,
        background: palette.cardBg,
        border: `2.5px solid ${palette.accent}`,
        boxShadow: palette.cardShadow,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <svg width="580" height="520" viewBox="0 0 580 520" style={{ width: isVertical ? 430 : 580, height: isVertical ? 390 : 520, overflow: "visible" }}>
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
          <g>
            <g transform={`translate(142, ${142 + Math.sin(frame / 14) * 6})`}>
              <rect x="0" y="0" width="296" height="346" rx="22" fill="#0F172A" stroke={STYLE_GUIDE.amber} strokeWidth="4" />
              <rect x="18" y="18" width="260" height="310" rx="14" fill="none" stroke={STYLE_GUIDE.amber} strokeWidth="1.5" strokeOpacity="0.45" />
              <text x="148" y="84" textAnchor="middle" fill={STYLE_GUIDE.amber} fontSize="22" fontWeight="800" letterSpacing="4" fontFamily={STYLE_GUIDE.fontHeading}>
                AUSTRALIA
              </text>
              <circle cx="148" cy="174" r="52" fill="none" stroke={STYLE_GUIDE.amber} strokeWidth="2.5" strokeDasharray="6 6" />
              <circle cx="148" cy="144" r="6" fill={STYLE_GUIDE.amber} />
              <circle cx="148" cy="204" r="7" fill={STYLE_GUIDE.amber} />
              <circle cx="122" cy="172" r="5.5" fill={STYLE_GUIDE.amber} />
              <circle cx="174" cy="168" r="5.5" fill={STYLE_GUIDE.amber} />
              <text x="148" y="280" textAnchor="middle" fill="#F8FAFC" fontSize="20" fontWeight="700" letterSpacing="5" fontFamily={STYLE_GUIDE.fontHeading}>
                PASSPORT
              </text>
              {frame >= stampBeatFrame + 4 && (
                <circle cx="152" cy="202" r={24 + inkRing * 120} stroke={STYLE_GUIDE.mint} strokeWidth={6 * (1 - inkRing) + 1} fill="none" opacity={1 - inkRing} />
              )}
              <g transform={`translate(152, 202) rotate(-14) scale(${interpolate(stampSlam, [0, 1], [2.2, 1.0]).toFixed(3)})`} opacity={stampSlam}>
                <rect x="-112" y="-36" width="224" height="72" rx="14" fill="rgba(16, 185, 129, 0.22)" stroke={STYLE_GUIDE.mint} strokeWidth="6" />
                <text x="0" y="12" textAnchor="middle" fill={STYLE_GUIDE.mint} fontSize="34" fontWeight="800" letterSpacing="4" fontFamily={STYLE_GUIDE.fontHeading}>
                  GRANTED
                </text>
              </g>
            </g>
            <path d="M36 158 Q290 12 540 86" stroke={STYLE_GUIDE.amber} strokeWidth="3" strokeDasharray="10 8" fill="none" opacity="0.65" />
            <g transform={`translate(${px.toFixed(1)}, ${py.toFixed(1)}) rotate(-10)`}>
              <path d="M-24 0 L18 -8 L26 0 L18 8 Z M-6 -4 L-18 -20 L-6 -18 L6 -4 Z M-6 4 L-18 20 L-6 18 L6 4 Z" fill={STYLE_GUIDE.amber} stroke="#FFFFFF" strokeWidth="1.5" />
            </g>
          </g>
        )}
      </svg>
    </div>
  );

  const boosterList = (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {(osd.items || []).slice(0, 3).map((item, idx) => {
        const snap = spring({ frame: Math.max(0, frame - (boosterBeatFrames[idx] ?? 8 + idx * 8)), fps, config: { damping: 12, stiffness: 210 } });
        return (
          <div
            key={idx}
            style={{
              padding: isVertical ? "16px 20px" : "16px 22px",
              borderRadius: 20,
              background: palette.cardBg,
              border: `2px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              transform: `translateX(${(1 - snap) * 32}px)`,
              opacity: snap,
            }}
          >
            <div>
              <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: isVertical ? 24 : 25, color: palette.textPrimary }}>
                {item.label}
              </div>
              {item.subtext && (
                <div style={{ fontFamily: STYLE_GUIDE.fontBody, fontWeight: 500, fontSize: 18, color: palette.textSecondary }}>
                  {item.subtext}
                </div>
              )}
            </div>
            <div style={{ padding: "8px 18px", borderRadius: 14, background: item.highlight ? palette.accent : palette.accentSoft, color: item.highlight ? palette.accentFg : palette.accent, fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 23, flexShrink: 0 }}>
              {item.value}
            </div>
          </div>
        );
      })}
    </div>
  );

  const propCue =
    propFocus === "spinning_coin"
      ? "coin_chime"
      : propFocus === "ticking_clock"
      ? "data_tick"
      : "stamp_thud";
  const propSfxLayer = sfxFiles ? (
    <>
      <SfxTrigger from={stampBeatFrame} cue={propCue} sfxFiles={sfxFiles} volume={propCue === "stamp_thud" ? 0.20 : 0.13} durationInFrames={20} />
      {(osd.items || []).slice(0, 3).map((_, idx) => (
        <SfxTrigger key={`boost-sfx-${idx}`} from={boosterBeatFrames[idx] ?? 8 + idx * 8} cue="pop" sfxFiles={sfxFiles} volume={0.09} durationInFrames={10} />
      ))}
    </>
  ) : null;

  if (isVertical) {
    return (
      <>
        {propSfxLayer}
        <div style={STAGE_9X16}>
          <VerticalHeroHeader
            kicker={scene.chapter_label || "KEY BOOSTERS"}
            headline={osd.headline}
            subtitle={osd.subtitle}
            samPose={scene.sam_pose || "celebrating"}
            samNote={osd.sam_note}
            isSpeaking={isSpeaking}
            palette={palette}
            samHeight={184}
            wordTimings={words}
            category={category}
          />
          {propTheater}
          {boosterList}
        </div>
      </>
    );
  }

  return (
    <>
      {propSfxLayer}
      <div style={STAGE_16X9}>
        <div style={{ display: "flex", alignItems: "center", gap: 46, height: "100%" }}>
          {propTheater}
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
              <div style={{ marginTop: 24 }}>{boosterList}</div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <SamRig pose={scene.sam_pose || "celebrating"} isSpeaking={isSpeaking} palette={palette} height={240} note={osd.sam_note} flipX wordTimings={words} category={category} />
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

// ============================================================================
// 7. SplitTimeline (Responsive 16:9 Horizontal Rail & 9:16 Vertical Rail)
// ============================================================================
export const SplitTimeline: React.FC<AdvancedModuleProps> = ({
  scene,
  palette,
  isSpeaking,
  sfxFiles,
  category,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const isVertical = height > width;
  const osd = scene.on_screen_data;
  const nodes = (osd.items || []).slice(0, 4);

  const words = React.useMemo(() => normalizeSceneWordTimings(scene, fps), [scene, fps]);
  const nodeBeatFrames = resolveItemBeatFrames(
    words,
    nodes,
    isVertical ? 10 : 12,
    isVertical ? 10 : 14,
    Math.max(60, Math.floor(durationInFrames * 0.76))
  );
  const railStartF = Math.max(4, (nodeBeatFrames[0] ?? 8) - 4);
  const railEndF = Math.max(railStartF + 24, nodeBeatFrames[nodeBeatFrames.length - 1] ?? 52);
  const railLinear = interpolate(frame, [railStartF, railEndF], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const railSpring = spring({
    frame: Math.max(0, frame - railStartF),
    fps,
    config: { damping: 18, stiffness: isVertical ? 65 : 50, mass: 1.0 },
  });
  const railProg = Math.max(0, Math.min(1, railLinear * 0.65 + railSpring * 0.35));

  const timelineSfxLayer = sfxFiles ? (
    <>
      <SfxTrigger from={railStartF} cue="data_tick" sfxFiles={sfxFiles} volume={0.10} durationInFrames={6} />
      {nodes.map((node, idx) => (
        <SfxTrigger
          key={`tl-sfx-${idx}`}
          from={nodeBeatFrames[idx] ?? (isVertical ? 10 : 12) + idx * (isVertical ? 10 : 14)}
          cue={node.highlight ? "ding" : "pop"}
          sfxFiles={sfxFiles}
          volume={node.highlight ? 0.12 : 0.09}
          durationInFrames={14}
        />
      ))}
    </>
  ) : null;

  if (isVertical) {
    return (
      <>
        {timelineSfxLayer}
        <div style={STAGE_9X16}>
        <VerticalHeroHeader
          kicker={scene.chapter_label || "TIMELINE"}
          headline={osd.headline}
          subtitle={osd.subtitle}
          samPose={scene.sam_pose || "walking_in"}
          samNote={osd.sam_note}
          isSpeaking={isSpeaking}
          palette={palette}
          samHeight={184}
          wordTimings={words}
          category={category}
        />

        <div
          style={{
            flex: 1,
            borderRadius: 30,
            background: palette.cardBg,
            border: `2.5px solid ${palette.cardBorder}`,
            boxShadow: palette.cardShadow,
            padding: "32px 28px 32px 86px",
            position: "relative",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-around",
          }}
        >
          {/* Vertical Glowing Timeline Rail Drawing Downward */}
          <svg
            width="64"
            height="760"
            viewBox="0 0 64 760"
            style={{ position: "absolute", left: 16, top: 32, bottom: 32, height: "calc(100% - 64px)" }}
          >
            <line x1="32" y1="20" x2="32" y2="740" stroke={palette.cardBorder} strokeWidth="7" strokeLinecap="round" />
            <line
              x1="32"
              y1="20"
              x2="32"
              y2="740"
              stroke={palette.accent}
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray="720"
              strokeDashoffset={720 * (1 - railProg)}
            />
            <circle cx="32" cy={20 + 720 * railProg} r="13" fill={STYLE_GUIDE.amber} stroke="#FFFFFF" strokeWidth="3" />
          </svg>

          {nodes.map((node, idx) => {
            const pop = spring({ frame: Math.max(0, frame - (nodeBeatFrames[idx] ?? 10 + idx * 10)), fps, config: { damping: 12, stiffness: 200 } });
            return (
              <div
                key={idx}
                style={{
                  position: "relative",
                  padding: "20px 24px",
                  borderRadius: 20,
                  background: node.highlight ? palette.accentSoft : palette.bgSubtle,
                  border: `2px solid ${node.highlight ? palette.accent : palette.cardBorder}`,
                  transform: `translateX(${(1 - pop) * 28}px)`,
                  opacity: pop,
                }}
              >
                <div
                  style={{
                    position: "absolute",
                    left: -60,
                    top: "50%",
                    transform: `translateY(-50%) scale(${pop})`,
                    width: 42,
                    height: 42,
                    borderRadius: "50%",
                    background: node.highlight ? palette.accent : STYLE_GUIDE.navy,
                    border: `3.5px solid ${palette.accent}`,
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
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
                  <span style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 24, color: palette.textPrimary }}>
                    {node.label}
                  </span>
                  <span style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 23, color: palette.accent }}>
                    {node.value}
                  </span>
                </div>
                {node.subtext && (
                  <div style={{ marginTop: 6, fontFamily: STYLE_GUIDE.fontBody, fontWeight: 500, fontSize: 19, color: palette.textSecondary }}>
                    {node.subtext}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        </div>
      </>
    );
  }

  return (
    <>
      {timelineSfxLayer}
      <div style={STAGE_16X9}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 22 }}>
        <div>
          <KickerBadge text={scene.chapter_label || "STEP-BY-STEP TIMELINE"} palette={palette} />
          <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 54, lineHeight: 1.05, color: palette.textPrimary }}>
            {osd.headline}
          </div>
        </div>
        <SamRig pose={scene.sam_pose || "walking_in"} isSpeaking={isSpeaking} palette={palette} height={210} note={osd.sam_note} flipX wordTimings={words} category={category} />
      </div>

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
          <circle cx={40 + 1580 * railProg} cy="25" r="14" fill={STYLE_GUIDE.amber} stroke="#FFFFFF" strokeWidth="3.5" />
        </svg>

        <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(2, nodes.length)}, 1fr)`, gap: 28, height: "100%", position: "relative", zIndex: 8 }}>
          {nodes.map((node, idx) => {
            const pop = spring({ frame: Math.max(0, frame - (nodeBeatFrames[idx] ?? 12 + idx * 14)), fps, config: { damping: 11, stiffness: 195 } });
            const isTop = idx % 2 === 0;
            return (
              <div key={idx} style={{ display: "flex", flexDirection: "column", justifyContent: isTop ? "flex-start" : "flex-end", alignItems: "center", position: "relative" }}>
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
                  <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 24, color: palette.accent, marginBottom: 6 }}>
                    {node.value}
                  </div>
                  <div style={{ fontFamily: STYLE_GUIDE.fontHeading, fontWeight: 800, fontSize: 25, color: palette.textPrimary, marginBottom: 6 }}>
                    {node.label}
                  </div>
                  {node.subtext && (
                    <div style={{ fontFamily: STYLE_GUIDE.fontBody, fontWeight: 500, fontSize: 19, lineHeight: 1.3, color: palette.textSecondary }}>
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
    </>
  );
};

// ============================================================================
// 8. DebatePollCtaCard (9:16 Interactive-Style Story Poll Outro Card)
// ============================================================================
export function resolveCtaPoll(
  scenePoll?: CtaPoll | null,
  fallbackPoll?: CtaPoll | null,
  ctaQuestionFallback?: string,
  category?: string
): CtaPoll {
  const cat = String(category || "AUSTRALIA").toUpperCase();
  const defaults: CtaPoll = cat.includes("BREAKING")
    ? { question: "Right call or overreaction?", option_a: "Right call", option_b: "Overreaction" }
    : cat.includes("FINANCE") || cat.includes("COST") || cat.includes("TAX")
    ? { question: "Enough relief or too little?", option_a: "Helps budgets", option_b: "Too little" }
    : cat.includes("VISA") || cat.includes("LAW")
    ? { question: "Fair rule or too strict?", option_a: "Fair rule", option_b: "Too strict" }
    : cat.includes("WEATHER")
    ? { question: "Are locals prepared enough?", option_a: "Prepared", option_b: "Need more" }
    : { question: "Good move or wrong call?", option_a: "Good move", option_b: "Wrong call" };

  const picked = scenePoll || fallbackPoll;
  const question =
    String(picked?.question || ctaQuestionFallback || defaults.question).trim() ||
    defaults.question;
  const option_a = String(picked?.option_a || defaults.option_a).trim() || defaults.option_a;
  const option_b = String(picked?.option_b || defaults.option_b).trim() || defaults.option_b;
  return { question, option_a, option_b };
}

export interface DebatePollCtaCardProps {
  scene: StoryboardScene;
  palette: ScenePalette;
  isSpeaking: boolean;
  ctaQuestionFallback: string;
  ctaPollFallback?: CtaPoll | null;
  category?: string;
  sfxFiles?: SfxFileMap;
}

/**
 * 9:16 Reel Interactive-Style Debate / Poll CTA End Card:
 * - Articulated celebrating SamRig + slamming `OZ UNPACKED` stamp
 * - Glassmorphic poll container with story-specific question + two animated A / B voting pills
 * - Subtle pulsing `COMMENT A OR B` engagement nudge + compact `OZ UNPACKED` follow badge
 */
export const DebatePollCtaCard: React.FC<DebatePollCtaCardProps> = ({
  scene,
  palette,
  isSpeaking,
  ctaQuestionFallback,
  ctaPollFallback,
  category,
  sfxFiles,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;

  const words = React.useMemo(() => normalizeSceneWordTimings(scene, fps), [scene, fps]);
  const poll = resolveCtaPoll(
    osd.cta_poll,
    ctaPollFallback,
    osd.cta_question || ctaQuestionFallback,
    category
  );

  const stampSlam = spring({
    frame: Math.max(0, frame - 3),
    fps,
    config: { damping: 10, stiffness: 260, mass: 0.7 },
  });
  const cardEnter = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 13, stiffness: 175, mass: 0.75 },
  });
  const pillAPop = spring({
    frame: Math.max(0, frame - 13),
    fps,
    config: { damping: 10.5, stiffness: 200, mass: 0.65 },
  });
  const pillBPop = spring({
    frame: Math.max(0, frame - 20),
    fps,
    config: { damping: 10.5, stiffness: 200, mass: 0.65 },
  });
  const followPop = spring({
    frame: Math.max(0, frame - 26),
    fps,
    config: { damping: 14, stiffness: 185 },
  });

  const nudgePulse = 1 + 0.045 * Math.sin(frame / 6.5);
  const nudgeGlow = 0.45 + 0.45 * (0.5 + 0.5 * Math.sin(frame / 6.5));
  const pollCardGlass = getGlassCardSurface(palette, false);

  const pollOptionGlass = (accentHex: string): React.CSSProperties => ({
    position: "relative",
    overflow: "hidden",
    borderRadius: 22,
    padding: "20px 22px",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    background: palette.isLight
      ? "linear-gradient(155deg, rgba(255,255,255,0.97) 0%, rgba(248,250,252,0.90) 100%)"
      : "linear-gradient(155deg, rgba(30,41,59,0.94) 0%, rgba(15,23,42,0.88) 100%)",
    border: `2.5px solid ${accentHex}`,
    boxShadow: palette.isLight
      ? `0 12px 28px rgba(15,23,42,0.10), inset 0 1.5px 0 rgba(255,255,255,0.95)`
      : `0 14px 32px rgba(2,6,23,0.48), inset 0 1.5px 0 rgba(248,250,252,0.18)`,
  });

  return (
    <>
      {sfxFiles && (
        <>
          <SfxTrigger from={3} cue="stamp_thud" sfxFiles={sfxFiles} volume={0.18} durationInFrames={18} />
          <SfxTrigger from={13} cue="pop" sfxFiles={sfxFiles} volume={0.11} durationInFrames={10} />
          <SfxTrigger from={20} cue="pop" sfxFiles={sfxFiles} volume={0.11} durationInFrames={10} />
        </>
      )}

      <div
        style={{
          position: "absolute",
          top: 146,
          left: 44,
          right: 124,
          bottom: 604, // Ends at y=1316 cleanly above captions (top: 1340)
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
        }}
      >
        {/* Top Row: Compact Articulated Celebrating Sam + Slamming OZ UNPACKED Stamp */}
        <div
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 24,
            flexShrink: 0,
          }}
        >
          <SamRig
            pose={scene.sam_pose || "celebrating"}
            isSpeaking={isSpeaking}
            palette={palette}
            height={196}
            wordTimings={words}
            tone="tip_excited"
          />

          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }}>
            <div
              style={{
                display: "inline-block",
                padding: "12px 26px",
                borderRadius: 14,
                border: `4.5px solid ${palette.accent}`,
                background: palette.accentSoft,
                transform: `rotate(-3.5deg) scale(${interpolate(stampSlam, [0, 1], [1.65, 1.0]).toFixed(3)})`,
                opacity: Math.min(1, 0.85 + stampSlam * 0.15),
                boxShadow: `0 12px 28px ${palette.accentSoft}`,
              }}
            >
              <span
                style={{
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: 30,
                  letterSpacing: "0.13em",
                  color: palette.accent,
                }}
              >
                OZ UNPACKED
              </span>
            </div>
            <span
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 17,
                letterSpacing: "0.12em",
                color: palette.textSecondary,
                textTransform: "uppercase",
                paddingLeft: 4,
              }}
            >
              YOUR VERDICT
            </span>
          </div>
        </div>

        {/* Main Glassmorphic Interactive-Style Debate / Poll Card */}
        <div
          style={{
            width: "100%",
            flex: 1,
            borderRadius: 30,
            ...pollCardGlass,
            padding: "30px 28px",
            position: "relative",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: 20,
            transform: `translateY(${(1 - cardEnter) * 20}px) scale(${(0.95 + cardEnter * 0.05).toFixed(4)})`,
            opacity: Math.min(1, 0.85 + cardEnter * 0.15),
          }}
        >
          <GlassSpecularSweep frame={frame} isLight={palette.isLight} period={130} travelPx={1040} />

          {/* Debate Poll Question */}
          <div style={{ position: "relative", zIndex: 6, textAlign: "center" }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "6px 16px",
                borderRadius: 999,
                background: palette.accentSoft,
                border: `1.5px solid ${palette.accent}`,
                marginBottom: 14,
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: palette.accent,
                  display: "inline-block",
                }}
              />
              <span
                style={{
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: 15,
                  letterSpacing: "0.11em",
                  color: palette.accent,
                  textTransform: "uppercase",
                }}
              >
                QUICK POLL
              </span>
            </div>

            <div
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: poll.question.length > 26 ? 40 : 46,
                lineHeight: 1.08,
                letterSpacing: "-0.02em",
                color: palette.textPrimary,
              }}
            >
              {poll.question}
            </div>
          </div>

          {/* Two Crisp Glassmorphic Voting Pills (Option A & Option B) */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 16,
              position: "relative",
              zIndex: 6,
            }}
          >
            {/* Option A Pill (Emerald Mint #10B981) */}
            <div
              style={{
                ...pollOptionGlass(STYLE_GUIDE.mint),
                transform: `translateX(${((1 - pillAPop) * -36).toFixed(1)}px) scale(${(0.92 + pillAPop * 0.08).toFixed(4)})`,
                opacity: pillAPop,
              }}
            >
              <GlassSpecularSweep
                frame={frame}
                isLight={palette.isLight}
                delayFrames={10}
                period={120}
                travelPx={860}
              />
              <div style={{ display: "flex", alignItems: "center", gap: 18, position: "relative", zIndex: 5 }}>
                <div
                  style={{
                    width: 54,
                    height: 54,
                    borderRadius: 16,
                    background: STYLE_GUIDE.mint,
                    color: "#FFFFFF",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 28,
                    boxShadow: "0 6px 16px rgba(16, 185, 129, 0.36)",
                    flexShrink: 0,
                  }}
                >
                  A
                </div>
                <span
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 32,
                    color: palette.textPrimary,
                    lineHeight: 1.1,
                  }}
                >
                  {poll.option_a}
                </span>
              </div>
              <div
                style={{
                  padding: "8px 14px",
                  borderRadius: 999,
                  background: "rgba(16, 185, 129, 0.16)",
                  border: "1.5px solid #10B981",
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: 16,
                  letterSpacing: "0.08em",
                  color: STYLE_GUIDE.mint,
                  position: "relative",
                  zIndex: 5,
                }}
              >
                VOTE A
              </div>
            </div>

            {/* Option B Pill (Coral Red #F43F5E) */}
            <div
              style={{
                ...pollOptionGlass(STYLE_GUIDE.coral),
                transform: `translateX(${((1 - pillBPop) * 36).toFixed(1)}px) scale(${(0.92 + pillBPop * 0.08).toFixed(4)})`,
                opacity: pillBPop,
              }}
            >
              <GlassSpecularSweep
                frame={frame}
                isLight={palette.isLight}
                delayFrames={28}
                period={120}
                travelPx={860}
              />
              <div style={{ display: "flex", alignItems: "center", gap: 18, position: "relative", zIndex: 5 }}>
                <div
                  style={{
                    width: 54,
                    height: 54,
                    borderRadius: 16,
                    background: STYLE_GUIDE.coral,
                    color: "#FFFFFF",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 28,
                    boxShadow: "0 6px 16px rgba(244, 63, 94, 0.36)",
                    flexShrink: 0,
                  }}
                >
                  B
                </div>
                <span
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 32,
                    color: palette.textPrimary,
                    lineHeight: 1.1,
                  }}
                >
                  {poll.option_b}
                </span>
              </div>
              <div
                style={{
                  padding: "8px 14px",
                  borderRadius: 999,
                  background: "rgba(244, 63, 94, 0.16)",
                  border: "1.5px solid #F43F5E",
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: 16,
                  letterSpacing: "0.08em",
                  color: STYLE_GUIDE.coral,
                  position: "relative",
                  zIndex: 5,
                }}
              >
                VOTE B
              </div>
            </div>
          </div>

          {/* Subtle Pulsing "COMMENT A OR B" Nudge */}
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              position: "relative",
              zIndex: 6,
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 10,
                padding: "10px 24px",
                borderRadius: 999,
                background: "rgba(245, 158, 11, 0.16)",
                border: "2px solid #F59E0B",
                boxShadow: `0 0 20px rgba(245, 158, 11, ${(nudgeGlow * 0.45).toFixed(2)})`,
                transform: `scale(${nudgePulse.toFixed(4)})`,
              }}
            >
              <span
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: "50%",
                  background: STYLE_GUIDE.amber,
                  opacity: nudgeGlow,
                  display: "inline-block",
                }}
              />
              <span
                style={{
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: 20,
                  letterSpacing: "0.10em",
                  color: palette.isLight ? STYLE_GUIDE.navy : STYLE_GUIDE.amber,
                }}
              >
                COMMENT A OR B
              </span>
            </div>
          </div>
        </div>

        {/* Compact OZ UNPACKED Follow Badge */}
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 12,
            padding: "14px 30px",
            borderRadius: 999,
            background: palette.accent,
            color: palette.accentFg,
            boxShadow: `0 12px 30px ${palette.accentSoft}, inset 0 1.5px 0 rgba(255,255,255,0.38)`,
            transform: `translateY(${((1 - followPop) * 14).toFixed(1)}px) scale(${(0.94 + followPop * 0.06).toFixed(4)})`,
            opacity: followPop,
            flexShrink: 0,
          }}
        >
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: "50%",
              background: palette.accentFg,
              display: "inline-block",
            }}
          />
          <span
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 22,
              letterSpacing: "0.05em",
            }}
          >
            Follow @OzUnpacked • Daily Aus Updates
          </span>
        </div>
      </div>
    </>
  );
};
