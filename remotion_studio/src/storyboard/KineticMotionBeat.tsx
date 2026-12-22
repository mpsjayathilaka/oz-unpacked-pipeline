import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  OffthreadVideo,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  buildIndexedCaptionChunks,
  getActiveWordIndex,
  normalizeSceneWordTimings,
} from "./wordSync";
import {
  CtaPoll,
  getScenePalette,
  MotionStyle,
  StoryboardScene,
  STYLE_GUIDE,
} from "./types";

interface ParsedStat {
  raw: string;
  prefix: string;
  target: number;
  decimals: number;
  suffix: string;
  label: string;
}

function parseNumericStat(raw: string, label: string): ParsedStat | null {
  const clean = String(raw || "").trim();
  if (!clean) return null;
  const match = clean.match(/^([^0-9-]*)(-?\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!match) return null;
  const numStr = match[2].replace(/,/g, "");
  const target = Number(numStr);
  if (!Number.isFinite(target)) return null;
  const decimals = numStr.includes(".") ? Math.min(2, numStr.split(".")[1].length) : 0;
  return {
    raw: clean,
    prefix: match[1] || "",
    target,
    decimals,
    suffix: match[3] || "",
    label,
  };
}

function extractBeatStat(scene: StoryboardScene): ParsedStat | null {
  const osd = scene.on_screen_data || ({} as StoryboardScene["on_screen_data"]);
  if (osd.primary_stat) {
    const parsed = parseNumericStat(osd.primary_stat, osd.headline || "KEY FIGURE");
    if (parsed) return parsed;
  }
  const narration = String(scene.narration_text || scene.voiceover_text || "");
  const m = narration.match(/(\$?\d[\d,]*(?:\.\d+)?\s*(?:%|°C|C|M|B|K)?)/);
  if (m && m[1] && /\d/.test(m[1])) {
    const raw = m[1].trim();
    if (raw.length <= 12) {
      return parseNumericStat(raw, osd.headline || "LIVE METRIC");
    }
  }
  return null;
}

function normalizeMotionStyle(raw?: string, idx = 0): MotionStyle {
  const clean = String(raw || "").trim().toLowerCase();
  if (
    clean === "kinetic_zoom" ||
    clean === "parallax_pan" ||
    clean === "stat_counter_pop" ||
    clean === "split_reveal" ||
    clean === "headline_wipe"
  ) {
    return clean;
  }
  const cycle: MotionStyle[] = [
    "kinetic_zoom",
    "parallax_pan",
    "stat_counter_pop",
    "split_reveal",
    "headline_wipe",
  ];
  return cycle[idx % cycle.length];
}

function wordMatchesHighlights(word: string, highlights: string[]): boolean {
  const cleanW = word.toLowerCase().replace(/[^a-z0-9$%°]/g, "");
  if (!cleanW) return false;
  if (/\d/.test(cleanW)) return true;
  for (const h of highlights) {
    const hTokens = h
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.replace(/[^a-z0-9$%°]/g, ""))
      .filter((t) => t.length >= 2);
    if (hTokens.some((ht) => cleanW === ht || (ht.length >= 4 && cleanW.startsWith(ht.slice(0, 4))))) {
      return true;
    }
  }
  return false;
}

/**
 * Full-bleed 1080x1920 camera & depth backdrop:
 * - Plays beat-matched 9:16 B-roll (`OffthreadVideo`, ZERO 10s Loop!) or Hook article photo
 * - Continuous parallax zoom/pan/push + split-reveal mask + animated gradient scrim + light film-grain & sweep
 * - When no media file exists, renders a continuously animated kinetic gradient mesh (zero dead static frames)
 */
const MotionBackdrop: React.FC<{
  brollFile?: string;
  newsPhotoFile?: string;
  isHook: boolean;
  motionStyle: MotionStyle;
  accent: string;
  sceneIdx: number;
}> = ({ brollFile, newsPhotoFile, isHook, motionStyle, accent, sceneIdx }) => {
  const frame = useCurrentFrame();
  const { durationInFrames, fps } = useVideoConfig();
  const p = frame / Math.max(1, durationInFrames - 1);
  const flip = sceneIdx % 2 === 1 ? -1 : 1;

  // Continuous camera transform per motion_style
  let mediaTransform = "scale(1.06)";
  if (motionStyle === "kinetic_zoom") {
    const sc = interpolate(p, [0, 1], [1.03, 1.18]);
    const rot = interpolate(p, [0, 1], [-0.55 * flip, 0.55 * flip]);
    mediaTransform = `scale(${sc.toFixed(4)}) rotate(${rot.toFixed(2)}deg)`;
  } else if (motionStyle === "parallax_pan") {
    const tx = interpolate(p, [0, 1], [-4.2 * flip, 4.2 * flip]);
    const ty = interpolate(p, [0, 1], [1.2, -1.2]);
    mediaTransform = `scale(1.14) translate3d(${tx.toFixed(2)}%, ${ty.toFixed(2)}%, 0)`;
  } else if (motionStyle === "stat_counter_pop") {
    const sc = interpolate(p, [0, 1], [1.05, 1.13]) + Math.sin(frame * 0.08) * 0.008;
    mediaTransform = `scale(${sc.toFixed(4)})`;
  } else if (motionStyle === "split_reveal") {
    const sc = interpolate(p, [0, 1], [1.12, 1.04]);
    const ty = interpolate(p, [0, 1], [2.4, -2.4]);
    mediaTransform = `scale(${sc.toFixed(4)}) translate3d(0, ${ty.toFixed(2)}%, 0)`;
  } else {
    // headline_wipe: smooth cinematic pull-back
    const sc = interpolate(p, [0, 1], [1.16, 1.03]);
    const tx = interpolate(p, [0, 1], [2.2 * flip, -2.2 * flip]);
    mediaTransform = `scale(${sc.toFixed(4)}) translate3d(${tx.toFixed(2)}%, 0, 0)`;
  }

  // Split-reveal animated diagonal clipPath entrance
  const splitProgress =
    motionStyle === "split_reveal"
      ? spring({ frame, fps, config: { damping: 16, stiffness: 150, mass: 0.7 } })
      : 1;
  const clipPoly =
    motionStyle === "split_reveal" && splitProgress < 0.995
      ? `polygon(0 0, ${(splitProgress * 125).toFixed(1)}% 0, ${(Math.max(0, splitProgress * 125 - 22)).toFixed(1)}% 100%, 0 100%)`
      : undefined;

  // Continuous kinetic mesh motion (used as base and when no stock video exists)
  const orb1X = 24 + Math.sin(frame * 0.035 + sceneIdx) * 18;
  const orb1Y = 26 + Math.cos(frame * 0.028 + sceneIdx) * 14;
  const orb2X = 76 + Math.cos(frame * 0.031 + sceneIdx * 2) * 16;
  const orb2Y = 72 + Math.sin(frame * 0.025 + sceneIdx) * 15;
  const sweepX = interpolate(frame % Math.max(60, Math.round(fps * 3.2)), [0, Math.round(fps * 3.2)], [-40, 140]);
  const grainOffsetX = ((frame * 37) % 120) - 60;
  const grainOffsetY = ((frame * 23) % 120) - 60;

  const hasBroll = Boolean(brollFile);
  const usePhoto = !hasBroll && isHook && Boolean(newsPhotoFile);

  return (
    <AbsoluteFill style={{ overflow: "hidden", backgroundColor: "#060B17" }}>
      {/* Continuously animated kinetic gradient mesh (always alive underneath) */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at ${orb1X.toFixed(1)}% ${orb1Y.toFixed(1)}%, ${accent}52 0%, transparent 54%), radial-gradient(circle at ${orb2X.toFixed(1)}% ${orb2Y.toFixed(1)}%, #38BDF840 0%, transparent 56%), linear-gradient(155deg, #0B132B 0%, #050914 100%)`,
        }}
      />

      {/* Full-Bleed Beat-Matched 9:16 B-Roll Video (ZERO 10s Loop) or Hook Photo */}
      {(hasBroll || usePhoto) && (
        <AbsoluteFill style={{ clipPath: clipPoly }}>
          {hasBroll ? (
            <OffthreadVideo
              src={staticFile(brollFile!)}
              muted
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                objectPosition: "center",
                transform: mediaTransform,
              }}
            />
          ) : (
            <Img
              src={staticFile(newsPhotoFile!)}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                objectPosition: "center",
                transform: mediaTransform,
              }}
            />
          )}
        </AbsoluteFill>
      )}

      {/* Parallax depth light-ribbons (foreground depth layer moving faster than backdrop) */}
      <AbsoluteFill style={{ pointerEvents: "none", overflow: "hidden" }}>
        <div
          style={{
            position: "absolute",
            top: "-15%",
            left: `${sweepX.toFixed(1)}%`,
            width: "28%",
            height: "140%",
            background: `linear-gradient(90deg, transparent 0%, ${accent}22 50%, transparent 100%)`,
            transform: "skewX(-18deg)",
            opacity: hasBroll || usePhoto ? 0.55 : 0.85,
          }}
        />
        {/* Kinetic parallax accent lines for motion depth */}
        <svg
          width="1080"
          height="1920"
          viewBox="0 0 1080 1920"
          style={{ position: "absolute", inset: 0, opacity: hasBroll || usePhoto ? 0.24 : 0.42 }}
        >
          <line
            x1={-120 + (frame * 3.2 * flip) % 1300}
            y1="260"
            x2={240 + (frame * 3.2 * flip) % 1300}
            y2="260"
            stroke={accent}
            strokeWidth="3"
          />
          <line
            x1={1180 - ((frame * 2.6) % 1300)}
            y1="1580"
            x2={860 - ((frame * 2.6) % 1300)}
            y2="1580"
            stroke="#FFFFFF"
            strokeWidth="2.5"
            strokeOpacity="0.65"
          />
        </svg>
      </AbsoluteFill>

      {/* Animated readability vignette + gradient scrim */}
      <AbsoluteFill
        style={{
          background:
            motionStyle === "stat_counter_pop"
              ? "radial-gradient(circle at 50% 44%, rgba(6,11,23,0.48) 0%, rgba(6,11,23,0.82) 72%, rgba(4,8,18,0.94) 100%)"
              : "linear-gradient(180deg, rgba(6,11,23,0.72) 0%, rgba(6,11,23,0.22) 26%, rgba(6,11,23,0.26) 56%, rgba(6,11,23,0.86) 82%, rgba(4,8,18,0.96) 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Subtle animated film-grain texture overlay */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "radial-gradient(rgba(255,255,255,0.09) 1px, transparent 0), radial-gradient(rgba(255,255,255,0.06) 1px, transparent 0)",
          backgroundSize: "24px 24px",
          backgroundPosition: `${grainOffsetX}px ${grainOffsetY}px, ${grainOffsetX + 12}px ${grainOffsetY + 12}px`,
          opacity: 0.25,
          pointerEvents: "none",
        }}
      />
    </AbsoluteFill>
  );
};

/**
 * Oversized animated counter + SVG progress arc (NO static bordered infographic box!).
 * Enters with spring overshoot and glides out smoothly before the beat ends.
 */
const AnimatedStatCallout: React.FC<{
  stat: ParsedStat;
  accent: string;
}> = ({ stat, accent }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const enter = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 11, stiffness: 185, mass: 0.6 },
  });
  const countProgress = spring({
    frame: Math.max(0, frame - 6),
    fps,
    config: { damping: 16, stiffness: 95, mass: 0.8 },
  });
  const exitOpacity = interpolate(
    frame,
    [Math.max(12, durationInFrames - 14), Math.max(13, durationInFrames - 2)],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );
  const floatY = Math.sin(frame * 0.09) * 6;

  const currentVal = stat.target * Math.min(1, countProgress);
  const formatted = `${stat.prefix}${currentVal.toLocaleString("en-AU", {
    minimumFractionDigits: stat.decimals,
    maximumFractionDigits: stat.decimals,
  })}${stat.suffix}`;

  const radius = 166;
  const circumference = 2 * Math.PI * radius;
  const arcFill = Math.min(0.84, Math.max(0.18, countProgress * 0.78));
  const dashOffset = circumference * (1 - arcFill);

  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: 520,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        opacity: Math.min(1, enter) * exitOpacity,
        transform: `translate3d(0, ${((1 - enter) * 44 + floatY).toFixed(1)}px, 0) scale(${(0.82 + enter * 0.18).toFixed(4)})`,
        zIndex: 28,
        pointerEvents: "none",
      }}
    >
      <div style={{ position: "relative", width: 380, height: 380, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg width="380" height="380" viewBox="0 0 380 380" style={{ position: "absolute", inset: 0 }}>
          <circle
            cx="190"
            cy="190"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="10"
          />
          <circle
            cx="190"
            cy="190"
            r={radius}
            fill="none"
            stroke={accent}
            strokeWidth="12"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            transform={`rotate(${(-90 + frame * 0.6).toFixed(1)} 190 190)`}
            style={{ filter: `drop-shadow(0 0 18px ${accent})` }}
          />
        </svg>

        <div
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 900,
            fontSize: formatted.length > 6 ? 78 : 104,
            letterSpacing: "-0.03em",
            color: "#FFFFFF",
            textShadow: `0 10px 34px rgba(0,0,0,0.75), 0 0 28px ${accent}66`,
            lineHeight: 1,
          }}
        >
          {formatted}
        </div>
      </div>

      {/* Sleek floating kinetic ribbon label (no card border) */}
      <div
        style={{
          marginTop: 14,
          display: "inline-flex",
          alignItems: "center",
          gap: 12,
          padding: "8px 26px",
          borderRadius: 999,
          background: `linear-gradient(90deg, ${accent}EE 0%, ${accent}CC 100%)`,
          color: "#070D1B",
          fontFamily: STYLE_GUIDE.fontHeading,
          fontWeight: 800,
          fontSize: 24,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          boxShadow: `0 10px 28px ${accent}55`,
        }}
      >
        {stat.label}
      </div>
    </div>
  );
};

/**
 * Frameless masked kinetic headline wipe (replaces boxy top slide cards).
 */
const KineticHeadlineWipe: React.FC<{
  headline: string;
  beatRole: string;
  accent: string;
  motionStyle: MotionStyle;
}> = ({ headline, beatRole, accent, motionStyle }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const reveal = spring({
    frame: Math.max(0, frame - 2),
    fps,
    config: { damping: 14, stiffness: 210, mass: 0.55 },
  });
  const barSweep = spring({
    frame: Math.max(0, frame - 5),
    fps,
    config: { damping: 16, stiffness: 130 },
  });
  const fadeOut = interpolate(
    frame,
    [Math.max(15, durationInFrames - 12), Math.max(16, durationInFrames - 2)],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const slideX = motionStyle === "headline_wipe" ? (1 - reveal) * -72 : 0;
  const slideY = motionStyle === "headline_wipe" ? 0 : (1 - reveal) * 58;

  return (
    <div
      style={{
        position: "absolute",
        top: 196,
        left: 56,
        right: 112,
        zIndex: 26,
        opacity: fadeOut,
        pointerEvents: "none",
      }}
    >
      <div style={{ overflow: "hidden", marginBottom: 10 }}>
        <div
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 22,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            color: accent,
            textShadow: "0 4px 16px rgba(0,0,0,0.85)",
            transform: `translate3d(0, ${((1 - reveal) * 32).toFixed(1)}px, 0)`,
          }}
        >
          {beatRole}
        </div>
      </div>

      <div style={{ overflow: "hidden" }}>
        <div
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 900,
            fontSize: 64,
            lineHeight: 1.04,
            letterSpacing: "-0.025em",
            color: "#FFFFFF",
            textShadow: "0 10px 30px rgba(0,0,0,0.82), 0 2px 6px rgba(0,0,0,0.9)",
            transform: `translate3d(${slideX.toFixed(1)}px, ${slideY.toFixed(1)}px, 0)`,
          }}
        >
          {headline}
        </div>
      </div>

      {/* Animated accent wipe underline */}
      <div
        style={{
          marginTop: 18,
          height: 7,
          width: `${Math.round(Math.min(1, barSweep) * 260)}px`,
          borderRadius: 999,
          background: accent,
          boxShadow: `0 0 18px ${accent}`,
        }}
      />
    </div>
  );
};

/**
 * Frameless, TTS-synced word-by-word kinetic captions (ZERO bordered caption box!).
 * Active spoken word pops with spring scale; `highlight_words` & numbers glow in accent color.
 */
const KineticWordCaptions: React.FC<{
  scene: StoryboardScene;
  accent: string;
  accentFg: string;
}> = ({ scene, accent, accentFg }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentMs = (frame / fps) * 1000;
  const highlights = scene.highlight_words || [];

  const { words, chunks } = useMemo(() => {
    const normWords = normalizeSceneWordTimings(scene, fps);
    return {
      words: normWords,
      chunks: buildIndexedCaptionChunks(normWords, 4, 22),
    };
  }, [scene, fps]);

  const activeWordIdx = getActiveWordIndex(words, currentMs);
  if (activeWordIdx < 0 || chunks.length === 0) return null;

  const activeChunkIdx = chunks.findIndex((c) =>
    c.words.some((w) => w.globalIndex === activeWordIdx)
  );
  if (activeChunkIdx < 0) return null;

  const chunk = chunks[activeChunkIdx];
  const chunkStartFrame = Math.floor((chunk.start_ms / 1000) * fps);
  const chunkReveal = spring({
    frame: Math.max(0, frame - chunkStartFrame),
    fps,
    config: { damping: 14, stiffness: 260, mass: 0.45 },
  });

  return (
    <div
      style={{
        position: "absolute",
        left: 52,
        right: 116,
        top: 1290,
        minHeight: 170,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 42,
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          display: "inline-flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "center",
          gap: "8px 14px",
          transform: `translate3d(0, ${((1 - chunkReveal) * 26).toFixed(1)}px, 0) scale(${(0.92 + chunkReveal * 0.08).toFixed(4)})`,
          maxWidth: 910,
        }}
      >
        {chunk.words.map((w) => {
          const isSpoken = w.globalIndex === activeWordIdx;
          const isHighlight = wordMatchesHighlights(w.word, highlights);
          const wordPop = isSpoken
            ? spring({
                frame: Math.max(0, frame - w.startFrame),
                fps,
                config: { damping: 11, stiffness: 300, mass: 0.42 },
              })
            : 0;

          const scaleVal = isSpoken ? 1.0 + wordPop * 0.14 : 1.0;

          return (
            <span
              key={`kcap-${activeChunkIdx}-${w.globalIndex}`}
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 900,
                fontSize: isSpoken ? 54 : 48,
                lineHeight: 1.1,
                letterSpacing: "-0.02em",
                padding: isSpoken ? "4px 16px" : "4px 4px",
                borderRadius: 12,
                background: isSpoken ? accent : "transparent",
                color: isSpoken ? accentFg : isHighlight ? accent : "#FFFFFF",
                textShadow: isSpoken
                  ? "none"
                  : isHighlight
                  ? `0 6px 22px rgba(0,0,0,0.92), 0 0 18px ${accent}88`
                  : "0 6px 22px rgba(0,0,0,0.95), 0 2px 6px rgba(0,0,0,0.95)",
                display: "inline-block",
                transform: `scale(${scaleVal.toFixed(3)})`,
              }}
            >
              {w.word}
            </span>
          );
        })}
      </div>
    </div>
  );
};

/**
 * Kinetic Motion Finale (completely replaces static StampOutro card/box!).
 */
const KineticPayoffOutro: React.FC<{
  ctaQuestion: string;
  ctaPoll?: CtaPoll | null;
  accent: string;
  accentFg: string;
}> = ({ ctaQuestion, ctaPoll, accent, accentFg }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const titleReveal = spring({
    frame: Math.max(0, frame - 2),
    fps,
    config: { damping: 13, stiffness: 190, mass: 0.6 },
  });
  const pillA = spring({
    frame: Math.max(0, frame - 10),
    fps,
    config: { damping: 12, stiffness: 210, mass: 0.55 },
  });
  const pillB = spring({
    frame: Math.max(0, frame - 16),
    fps,
    config: { damping: 12, stiffness: 210, mass: 0.55 },
  });
  const pulse = (frame % 42) / 42;
  const floatA = Math.sin(frame * 0.1) * 5;
  const floatB = Math.cos(frame * 0.1) * 5;

  const questionText = ctaPoll?.question || ctaQuestion || "What do you make of this?";
  const optA = ctaPoll?.option_a || "Fair call";
  const optB = ctaPoll?.option_b || "Too far";

  return (
    <AbsoluteFill
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "0 64px",
        zIndex: 30,
        pointerEvents: "none",
      }}
    >
      {/* Expanding concentric kinetic pulse ring */}
      <div
        style={{
          position: "absolute",
          width: 460,
          height: 460,
          borderRadius: "50%",
          border: `3px solid ${accent}`,
          transform: `scale(${(0.75 + pulse * 0.85).toFixed(3)})`,
          opacity: Math.max(0, (1 - pulse) * 0.42),
        }}
      />

      <div style={{ overflow: "hidden", marginBottom: 22 }}>
        <div
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 900,
            fontSize: 28,
            letterSpacing: "0.18em",
            color: accent,
            textTransform: "uppercase",
            textShadow: `0 0 22px ${accent}88`,
            transform: `translate3d(0, ${((1 - titleReveal) * 40).toFixed(1)}px, 0)`,
          }}
        >
          OZ UNPACKED • YOUR TAKE
        </div>
      </div>

      <div style={{ overflow: "hidden", maxWidth: 880, textAlign: "center" }}>
        <div
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 900,
            fontSize: 74,
            lineHeight: 1.06,
            letterSpacing: "-0.025em",
            color: "#FFFFFF",
            textShadow: "0 12px 34px rgba(0,0,0,0.85)",
            transform: `translate3d(0, ${((1 - titleReveal) * 64).toFixed(1)}px, 0)`,
          }}
        >
          {questionText}
        </div>
      </div>

      {/* Animated floating kinetic debate pills (no static card container) */}
      <div
        style={{
          marginTop: 48,
          display: "flex",
          gap: 24,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            padding: "20px 40px",
            borderRadius: 999,
            background: accent,
            color: accentFg,
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 900,
            fontSize: 34,
            boxShadow: `0 14px 36px ${accent}66`,
            transform: `translate3d(0, ${((1 - pillA) * 40 + floatA).toFixed(1)}px, 0) scale(${(0.85 + pillA * 0.15).toFixed(3)})`,
            opacity: Math.min(1, pillA),
          }}
        >
          {optA}
        </div>
        <div
          style={{
            padding: "20px 40px",
            borderRadius: 999,
            background: "rgba(255,255,255,0.16)",
            backdropFilter: "blur(8px)",
            color: "#FFFFFF",
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 900,
            fontSize: 34,
            boxShadow: "0 14px 36px rgba(0,0,0,0.45)",
            transform: `translate3d(0, ${((1 - pillB) * 40 + floatB).toFixed(1)}px, 0) scale(${(0.85 + pillB * 0.15).toFixed(3)})`,
            opacity: Math.min(1, pillB),
          }}
        >
          {optB}
        </div>
      </div>
    </AbsoluteFill>
  );
};

export interface KineticMotionBeatProps {
  scene: StoryboardScene;
  sceneIdx: number;
  totalScenes: number;
  newsPhotoFile?: string;
  brollFile?: string;
  ctaQuestionFallback: string;
  ctaPollFallback?: CtaPoll | null;
}

/**
 * Full-bleed 1080x1920 Kinetic Motion Graphics Beat:
 * Replaces ALL static infographic cards, bordered fact boxes, and StampOutro templates.
 */
export const KineticMotionBeat: React.FC<KineticMotionBeatProps> = ({
  scene,
  sceneIdx,
  totalScenes,
  newsPhotoFile,
  brollFile,
  ctaQuestionFallback,
  ctaPollFallback,
}) => {
  const palette = getScenePalette(scene.bg_theme, scene.accent_color);
  const motionStyle = normalizeMotionStyle(scene.motion_style, sceneIdx);
  const isHook = sceneIdx === 0;
  const isPayoff =
    sceneIdx === totalScenes - 1 ||
    scene.visual_module === "StampOutro" ||
    String(scene.beat_role || "").toLowerCase().includes("payoff");

  const beatBroll = scene.brollFile || brollFile || "";
  const beatStat = useMemo(() => (isPayoff ? null : extractBeatStat(scene)), [scene, isPayoff]);
  const headline = String(scene.on_screen_data?.headline || "").trim();
  const beatRole = String(scene.beat_role || (isHook ? "BREAKING" : isPayoff ? "YOUR TAKE" : `FACT ${sceneIdx}`)).toUpperCase();

  return (
    <AbsoluteFill style={{ overflow: "hidden", backgroundColor: "#060B17" }}>
      <MotionBackdrop
        brollFile={beatBroll}
        newsPhotoFile={newsPhotoFile}
        isHook={isHook}
        motionStyle={motionStyle}
        accent={palette.accent}
        sceneIdx={sceneIdx}
      />

      {isPayoff ? (
        <KineticPayoffOutro
          ctaQuestion={scene.on_screen_data?.cta_question || ctaQuestionFallback}
          ctaPoll={scene.on_screen_data?.cta_poll || ctaPollFallback}
          accent={palette.accent}
          accentFg={palette.accentFg}
        />
      ) : (
        <>
          {headline && (
            <KineticHeadlineWipe
              headline={headline}
              beatRole={beatRole}
              accent={palette.accent}
              motionStyle={motionStyle}
            />
          )}
          {beatStat && (
            <AnimatedStatCallout stat={beatStat} accent={palette.accent} />
          )}
        </>
      )}

      {/* Frameless word-by-word kinetic captions synced tightly to TTS word_timings */}
      <KineticWordCaptions
        scene={scene}
        accent={palette.accent}
        accentFg={palette.accentFg}
      />
    </AbsoluteFill>
  );
};
