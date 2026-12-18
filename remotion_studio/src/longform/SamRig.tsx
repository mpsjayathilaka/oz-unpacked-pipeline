import React, { useMemo } from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ScenePalette, STYLE_GUIDE } from "../storyboard/types";
import { NormalizedWord, RawWordTimingLike } from "../storyboard/wordSync";

export type ArticulatedSamPose =
  | "walking_in"
  | "pointing_at_graph"
  | "surprised_jump"
  | "thinking_tilt"
  | "celebrating";

export type SamMouthShape = "rest" | "open_sm" | "open_wide" | "round" | "smile";

export type SamSceneTone =
  | "breaking_urgent"
  | "finance_serious"
  | "tip_excited"
  | "visa_explainer";

export function mapToArticulatedPose(rawPose?: string): ArticulatedSamPose {
  const key = String(rawPose || "").trim().toLowerCase();
  if (key === "walking_in" || key === "idle") return "walking_in";
  if (key === "pointing_at_graph" || key === "pointing") return "pointing_at_graph";
  if (key === "surprised_jump" || key === "surprised" || key === "shocked") return "surprised_jump";
  if (key === "thinking_tilt" || key === "idea" || key === "thinking") return "thinking_tilt";
  if (key === "celebrating" || key === "happy") return "celebrating";
  return "pointing_at_graph";
}

export function resolveSamTone(
  explicitTone?: SamSceneTone | string,
  category?: string,
  accentColor?: string,
  activePose?: ArticulatedSamPose
): SamSceneTone {
  const cleanTone = String(explicitTone || "").trim().toLowerCase();
  if (
    cleanTone === "breaking_urgent" ||
    cleanTone === "finance_serious" ||
    cleanTone === "tip_excited" ||
    cleanTone === "visa_explainer"
  ) {
    return cleanTone;
  }

  const cat = String(category || "").trim().toUpperCase();
  if (cat.includes("BREAKING") || cat.includes("WEATHER") || cat.includes("ALERT")) {
    return "breaking_urgent";
  }
  if (
    cat.includes("FINANCE") ||
    cat.includes("COST") ||
    cat.includes("TAX") ||
    cat.includes("SUPER") ||
    cat.includes("HOUS") ||
    cat.includes("SCAM")
  ) {
    return "finance_serious";
  }
  if (activePose === "celebrating") {
    return "tip_excited";
  }
  if (cat.includes("VISA") || cat.includes("LAW") || cat.includes("MIGR")) {
    return "visa_explainer";
  }
  if (accentColor === STYLE_GUIDE.coral || activePose === "surprised_jump") {
    return "breaking_urgent";
  }
  if (accentColor === STYLE_GUIDE.amber) {
    return "tip_excited";
  }
  return "visa_explainer";
}

interface LightweightWordSpan {
  word: string;
  start_ms: number;
  end_ms: number;
}

function coerceWordSpans(
  raw?: Array<NormalizedWord | RawWordTimingLike>
): LightweightWordSpan[] {
  if (!raw || raw.length === 0) return [];
  const spans: LightweightWordSpan[] = [];
  for (const item of raw) {
    if (!item) continue;
    const w = String(item.word ?? (item as RawWordTimingLike).text ?? "").trim();
    if (!w) continue;
    const start_ms =
      typeof item.start_ms === "number"
        ? item.start_ms
        : Math.round((Number((item as RawWordTimingLike).start) || 0) * 1000);
    const end_ms =
      typeof item.end_ms === "number"
        ? item.end_ms
        : Math.round((Number((item as RawWordTimingLike).end) || start_ms / 1000 + 0.1) * 1000);
    spans.push({
      word: w,
      start_ms: Math.max(0, start_ms),
      end_ms: Math.max(start_ms + 70, end_ms),
    });
  }
  return spans;
}

/**
 * Lightweight phonetic + envelope mouth-shape selector synced to `word_timings`
 * (`rest`, `open_sm`, `open_wide`, `round`, `smile`), falling back smoothly to
 * natural rhythmic speech cycling when speaking without word timestamps.
 */
export function selectLipSyncMouthShape(
  spans: LightweightWordSpan[],
  currentMs: number,
  frame: number,
  isSpeaking: boolean,
  activePose: ArticulatedSamPose,
  tone: SamSceneTone
): SamMouthShape {
  if (spans.length > 0) {
    let activeWord: LightweightWordSpan | null = null;
    for (let i = 0; i < spans.length; i++) {
      const s = spans[i];
      if (currentMs >= s.start_ms - 18 && currentMs <= s.end_ms + 28) {
        activeWord = s;
        break;
      }
      if (s.start_ms > currentMs + 30) break;
    }

    if (!activeWord) {
      if (activePose === "surprised_jump") return "round";
      if (activePose === "celebrating" || tone === "tip_excited") return "smile";
      return "rest";
    }

    const durMs = Math.max(80, activeWord.end_ms - activeWord.start_ms);
    const rawU = Math.max(0, Math.min(1, (currentMs - activeWord.start_ms) / durMs));
    const clean = activeWord.word.toLowerCase().replace(/[^a-z0-9]/g, "");

    // Multi-syllable envelope pulsing so longer words articulate cleanly
    const syllables = clean.length >= 9 ? 3 : clean.length >= 6 ? 2 : 1;
    const sylProgress = (rawU * syllables) % 1;
    const sylIdx = Math.min(syllables - 1, Math.floor(rawU * syllables));

    // Onset/release consonant closure
    if (sylProgress < 0.16 || sylProgress > 0.86) {
      return "open_sm";
    }

    // Check dominant vowel shape for the active syllable slice
    const sliceStart = Math.floor((sylIdx / syllables) * clean.length);
    const sliceEnd = Math.max(sliceStart + 1, Math.ceil(((sylIdx + 1) / syllables) * clean.length));
    const seg = clean.slice(sliceStart, sliceEnd) || clean;

    if (/(oo|ou|ow|o|u|w|0|2|4)/.test(seg)) {
      return "round";
    }
    if (/(ai|ar|au|ah|a|i|5|9)/.test(seg)) {
      return "open_wide";
    }
    if (/(ee|ea|ey|ie|y|e|3|6)/.test(seg)) {
      return tone === "tip_excited" || activePose === "celebrating" ? "smile" : "open_sm";
    }
    return sylIdx % 2 === 0 ? "open_wide" : "open_sm";
  }

  // Gentle rhythmic fallback when `word_timings` are unavailable
  if (isSpeaking) {
    const cycle: SamMouthShape[] =
      tone === "tip_excited" || activePose === "celebrating"
        ? ["open_sm", "open_wide", "smile", "round", "open_sm", "open_wide"]
        : ["open_sm", "open_wide", "round", "open_sm", "open_wide", "open_sm"];
    return cycle[Math.floor(frame / 4) % cycle.length];
  }

  if (activePose === "surprised_jump") return "round";
  if (activePose === "celebrating" || tone === "tip_excited") return "smile";
  return "rest";
}

interface ToneExpressionProfile {
  leftBrowAngle: number;
  rightBrowAngle: number;
  browDyOffset: number;
  eyeScaleY: number;
  eyeRadius: number;
  eyelidTopOffset: number;
  blinkPeriod: number;
  blinkFrames: number;
  headTiltOffset: number;
  speakNodAmp: number;
  speakNodFreq: number;
  showAlertRing: boolean;
}

function getToneProfile(tone: SamSceneTone): ToneExpressionProfile {
  switch (tone) {
    case "breaking_urgent":
      return {
        leftBrowAngle: 13,
        rightBrowAngle: -13,
        browDyOffset: 1.5,
        eyeScaleY: 1.08,
        eyeRadius: 7.4,
        eyelidTopOffset: 0,
        blinkPeriod: 74,
        blinkFrames: 2,
        headTiltOffset: -2.2,
        speakNodAmp: 2.2,
        speakNodFreq: 0.48,
        showAlertRing: true,
      };
    case "finance_serious":
      return {
        leftBrowAngle: 6,
        rightBrowAngle: -9,
        browDyOffset: 0.8,
        eyeScaleY: 0.84,
        eyeRadius: 6.3,
        eyelidTopOffset: 2.6,
        blinkPeriod: 126,
        blinkFrames: 3,
        headTiltOffset: 1.6,
        speakNodAmp: 1.2,
        speakNodFreq: 0.30,
        showAlertRing: false,
      };
    case "tip_excited":
      return {
        leftBrowAngle: -10,
        rightBrowAngle: 10,
        browDyOffset: -3.2,
        eyeScaleY: 1.06,
        eyeRadius: 7.1,
        eyelidTopOffset: 0,
        blinkPeriod: 88,
        blinkFrames: 3,
        headTiltOffset: 3.4,
        speakNodAmp: 2.5,
        speakNodFreq: 0.42,
        showAlertRing: false,
      };
    case "visa_explainer":
    default:
      return {
        leftBrowAngle: -4,
        rightBrowAngle: 4,
        browDyOffset: -1.4,
        eyeScaleY: 1.0,
        eyeRadius: 6.5,
        eyelidTopOffset: 0,
        blinkPeriod: 108,
        blinkFrames: 3,
        headTiltOffset: -1.4,
        speakNodAmp: 1.6,
        speakNodFreq: 0.35,
        showAlertRing: false,
      };
  }
}

interface SamRigProps {
  pose?: string;
  isSpeaking: boolean;
  palette: ScenePalette;
  height?: number;
  note?: string;
  flipX?: boolean;
  compactBubble?: boolean;
  /** Optional scene `word_timings` for exact phoneme/word-boundary lip-sync. */
  wordTimings?: Array<NormalizedWord | RawWordTimingLike>;
  /** Optional explicit mood/tone (`breaking_urgent`, `finance_serious`, `tip_excited`, `visa_explainer`). */
  tone?: SamSceneTone | string;
  /** Optional scene/article category used to infer mood when `tone` is omitted. */
  category?: string;
}

/**
 * Articulated Full-Body SVG Character Rig for Sam:
 * - Independent animated joints: torso (breathing), head (tone-driven tilt/nod), blinking eyes,
 *   tone-driven eyebrows & eye openness, word-synced 5-shape SVG lip-sync (`rest`, `open_sm`,
 *   `open_wide`, `round`, `smile`), left/right arms, legs, and dynamic props.
 * - Zero layout shift across both `16:9` and `9:16` responsive compositions.
 */
export const SamRig: React.FC<SamRigProps> = ({
  pose,
  isSpeaking,
  palette,
  height = 350,
  note,
  flipX = false,
  compactBubble = false,
  wordTimings,
  tone,
  category,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const activePose = mapToArticulatedPose(pose);
  const activeTone = resolveSamTone(tone, category, palette.accent, activePose);
  const expr = getToneProfile(activeTone);

  const wordSpans = useMemo(() => coerceWordSpans(wordTimings), [wordTimings]);
  const currentMs = (frame / fps) * 1000;
  const mouthShape = selectLipSyncMouthShape(
    wordSpans,
    currentMs,
    frame,
    isSpeaking,
    activePose,
    activeTone
  );

  const enter = spring({
    frame,
    fps,
    config: { damping: 12, stiffness: 150, mass: 0.75 },
  });

  // Continuous natural breathing + tone-calibrated eye blink cadence
  const breatheY = Math.sin(frame / 14) * 2.4;
  const blinkCycle = frame % expr.blinkPeriod;
  const blinkStart = Math.floor(expr.blinkPeriod * 0.57);
  const isBlinking =
    activePose !== "surprised_jump" &&
    blinkCycle >= blinkStart &&
    blinkCycle < blinkStart + expr.blinkFrames;

  const speakNod =
    mouthShape !== "rest"
      ? Math.sin(frame * expr.speakNodFreq) * expr.speakNodAmp
      : 0;

  // Pose-specific joint kinematics + subtle tone head tilt
  let bodyX = 0;
  let bodyY = breatheY;
  let headRot = expr.headTiltOffset + Math.sin(frame / 18) * 2.2 + speakNod;
  let leftArmRot = 12 + Math.sin(frame / 16) * 4;
  let rightArmRot = -12 - Math.sin(frame / 16) * 4;
  let leftLegRot = 0;
  let rightLegRot = 0;
  let leftBrowDy = expr.browDyOffset;
  let rightBrowDy = expr.browDyOffset;
  let leftBrowAngle = expr.leftBrowAngle;
  let rightBrowAngle = expr.rightBrowAngle;

  if (activePose === "walking_in") {
    const walkProgress = Math.min(1, frame / 34);
    const stride = walkProgress < 1 ? Math.sin(frame * 0.42) * 24 : Math.sin(frame / 20) * 2;
    bodyX = interpolate(walkProgress, [0, 1], [-120, 0]);
    bodyY = (walkProgress < 1 ? -Math.abs(Math.sin(frame * 0.42)) * 9 : 0) + breatheY;
    leftLegRot = stride;
    rightLegRot = -stride;
    leftArmRot = -stride * 0.8 + 8;
    rightArmRot = stride * 0.6 - 10;
  } else if (activePose === "pointing_at_graph") {
    headRot = -3.5 + expr.headTiltOffset * 0.6 + Math.sin(frame / 16) * 2.1 + speakNod;
    leftArmRot = 18 + Math.sin(frame / 14) * 4;
    rightArmRot = -112 + Math.sin(frame / 9) * 6;
    leftBrowDy += -1.5;
  } else if (activePose === "surprised_jump") {
    const jumpSpring = spring({
      frame: Math.max(0, frame - 6),
      fps,
      config: { damping: 7, stiffness: 210, mass: 0.65 },
    });
    const jumpArc = Math.sin(Math.min(1, Math.max(0, (frame - 6) / 22)) * Math.PI);
    bodyY = -jumpArc * 34 + (1 - jumpSpring) * 14 + breatheY;
    headRot = -7 * jumpArc + expr.headTiltOffset * 0.5 + Math.sin(frame / 7) * 2;
    leftArmRot = 128 + jumpArc * 22;
    rightArmRot = -128 - jumpArc * 22;
    leftLegRot = -14 * jumpArc;
    rightLegRot = 14 * jumpArc;
    leftBrowDy = -6;
    rightBrowDy = -6;
    leftBrowAngle = -8;
    rightBrowAngle = 8;
  } else if (activePose === "thinking_tilt") {
    headRot = 8.5 + expr.headTiltOffset * 0.45 + Math.sin(frame / 22) * 1.8 + speakNod * 0.6;
    leftArmRot = 16;
    rightArmRot = -146 + Math.sin(frame / 18) * 3;
    leftBrowDy = -3.5;
    rightBrowDy = 1.5;
    leftBrowAngle = -8;
    rightBrowAngle = -6;
  } else if (activePose === "celebrating") {
    const bounce = Math.abs(Math.sin(frame / 8)) * 12;
    bodyY = -bounce + breatheY;
    headRot = expr.headTiltOffset * 0.5 + Math.sin(frame / 8) * 4.5;
    leftArmRot = 148 + Math.sin(frame / 6) * 12;
    rightArmRot = -148 - Math.sin(frame / 6) * 12;
    leftLegRot = -8 * Math.sin(frame / 8);
    rightLegRot = 8 * Math.sin(frame / 8);
    leftBrowDy = -4.2;
    rightBrowDy = -4.2;
    leftBrowAngle = -10;
    rightBrowAngle = 10;
  }

  const width = Math.round(height * 0.72);
  const bubblePop = spring({
    frame: Math.max(0, frame - 10),
    fps,
    config: { damping: 13, stiffness: 200 },
  });

  const renderMouth = () => {
    const isSurprised = activePose === "surprised_jump";
    switch (mouthShape) {
      case "open_wide":
        return (
          <g>
            <path
              d="M114 104 Q130 126 146 104 Q130 101 114 104 Z"
              fill="#0F172A"
            />
            <path d="M119 105 Q130 108 141 105" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" />
            <ellipse cx="130" cy="115" rx="6.5" ry="3.2" fill="#E11D48" fillOpacity="0.85" />
          </g>
        );
      case "open_sm":
        return (
          <g>
            <ellipse cx="130" cy="110" rx="10.5" ry="5.2" fill="#0F172A" />
            <line x1="123" y1="107.2" x2="137" y2="107.2" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
          </g>
        );
      case "round":
        return (
          <g>
            <ellipse
              cx="130"
              cy="111"
              rx={isSurprised ? 10.5 : 8.2}
              ry={isSurprised ? 11.5 : 9.2}
              fill="#0F172A"
            />
            <ellipse
              cx="130"
              cy={isSurprised ? 115 : 114}
              rx={isSurprised ? 5.2 : 4.0}
              ry="2.6"
              fill="#E11D48"
              fillOpacity="0.7"
            />
          </g>
        );
      case "smile":
        return (
          <g>
            <path
              d="M113 105 Q130 121 147 105"
              stroke="#0F172A"
              strokeWidth="4.4"
              strokeLinecap="round"
              fill={activePose === "celebrating" || activeTone === "tip_excited" ? "#FFFFFF" : "none"}
            />
          </g>
        );
      case "rest":
      default: {
        const restCurve =
          activeTone === "finance_serious" || activeTone === "breaking_urgent"
            ? "M119 110 Q130 109 141 110"
            : "M117 109 Q130 115 143 109";
        return (
          <path
            d={restCurve}
            stroke="#0F172A"
            strokeWidth="4"
            strokeLinecap="round"
          />
        );
      }
    }
  };

  const showWideWhiteEye = activePose === "surprised_jump" || expr.showAlertRing;
  const eyeRy = Math.max(4.4, expr.eyeRadius * expr.eyeScaleY);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        position: "relative",
        transform: `translateX(${bodyX.toFixed(1)}px) scale(${0.90 + enter * 0.10})`,
        opacity: Math.min(1, 0.82 + enter * 0.18),
      }}
    >
      {/* Speech Bubble Callout above Sam */}
      {note && (
        <div
          style={{
            marginBottom: compactBubble ? 4 : 8,
            padding: compactBubble ? "7px 14px" : "11px 22px",
            borderRadius: compactBubble ? 14 : 18,
            background: palette.cardBg,
            border: `2px solid ${palette.accent}`,
            boxShadow: palette.cardShadow,
            maxWidth: compactBubble ? 230 : 320,
            textAlign: "center",
            position: "relative",
            transform: `scale(${0.84 + bubblePop * 0.16}) translateY(${(1 - bubblePop) * 12}px)`,
            opacity: bubblePop,
          }}
        >
          <span
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: compactBubble ? 16 : 20,
              lineHeight: 1.2,
              color: palette.textPrimary,
            }}
          >
            {note}
          </span>
        </div>
      )}

      {/* Full-Body Articulated SVG Rig (Fixed 260x360 viewBox -> zero layout shift across 16:9 & 9:16) */}
      <svg
        width={width}
        height={height}
        viewBox="0 0 260 360"
        fill="none"
        style={{
          overflow: "visible",
          transform: flipX ? "scaleX(-1)" : undefined,
        }}
      >
        {/* Ground Contact Shadow */}
        <ellipse
          cx="130"
          cy="340"
          rx={Math.max(36, 62 + bodyY * 0.5)}
          ry={11}
          fill={palette.isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(0, 0, 0, 0.42)"}
        />

        {/* Celebrating Confetti Burst */}
        {activePose === "celebrating" &&
          [
            { dx: -75, dy: -28, c: STYLE_GUIDE.amber, r: 6 },
            { dx: 82, dy: -36, c: STYLE_GUIDE.mint, r: 7 },
            { dx: -52, dy: -66, c: STYLE_GUIDE.coral, r: 5 },
            { dx: 58, dy: -70, c: STYLE_GUIDE.amber, r: 6 },
            { dx: 0, dy: -82, c: STYLE_GUIDE.mint, r: 5 },
          ].map((cf, i) => {
            const burst = spring({
              frame: Math.max(0, (frame + i * 3) % 45),
              fps,
              config: { damping: 14, stiffness: 120 },
            });
            return (
              <circle
                key={i}
                cx={130 + cf.dx * burst}
                cy={95 + cf.dy * burst + burst * burst * 28}
                r={cf.r}
                fill={cf.c}
                opacity={1 - burst * 0.65}
              />
            );
          })}

        {/* Thinking Floating Lightbulb */}
        {activePose === "thinking_tilt" && (
          <g transform={`translate(198, ${34 + Math.sin(frame / 10) * 6})`}>
            <circle cx="0" cy="0" r="24" fill={STYLE_GUIDE.amber} fillOpacity="0.22" />
            <circle cx="0" cy="-2" r="14" fill={STYLE_GUIDE.amber} />
            <rect x="-5" y="11" width="10" height="6" rx="2" fill="#94A3B8" />
            <path
              d="M0 -24 V-30 M18 -14 L23 -18 M-18 -14 L-23 -18"
              stroke={STYLE_GUIDE.amber}
              strokeWidth="3"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* Surprised Shock Marks */}
        {activePose === "surprised_jump" && (
          <g transform={`translate(204, ${46 + bodyY * 0.5})`}>
            <circle cx="0" cy="0" r="20" fill={STYLE_GUIDE.coral} />
            <rect x="-3" y="-11" width="6" height="13" rx="3" fill="#FFFFFF" />
            <circle cx="0" cy="8" r="3.4" fill="#FFFFFF" />
          </g>
        )}

        {/* MAIN ARTICULATED BODY GROUP */}
        <g transform={`translate(0, ${bodyY.toFixed(2)})`}>
          {/* LEFT LEG */}
          <g transform={`rotate(${leftLegRot.toFixed(1)} 110 236)`}>
            <rect x="97" y="232" width="24" height="86" rx="12" fill="#1E293B" />
            <path d="M95 314 H128 C134 314 136 324 128 326 H95 Z" fill="#F8FAFC" />
            <rect x="95" y="322" width="35" height="5" rx="2.5" fill={palette.accent} />
          </g>

          {/* RIGHT LEG */}
          <g transform={`rotate(${rightLegRot.toFixed(1)} 150 236)`}>
            <rect x="139" y="232" width="24" height="86" rx="12" fill="#0F172A" />
            <path d="M137 314 H172 C178 314 180 324 172 326 H137 Z" fill="#F8FAFC" />
            <rect x="137" y="322" width="36" height="5" rx="2.5" fill={palette.accent} />
          </g>

          {/* LEFT ARM */}
          <g transform={`rotate(${leftArmRot.toFixed(1)} 88 154)`}>
            <rect x="66" y="146" width="22" height="72" rx="11" fill="#0D9488" />
            <circle cx="77" cy="222" r="11" fill="#FDBA74" />
            {activePose === "walking_in" && (
              <g transform="translate(46, 224)">
                <rect x="0" y="6" width="56" height="40" rx="8" fill="#B45309" stroke="#F59E0B" strokeWidth="2.5" />
                <path d="M18 6 V0 H38 V6" stroke="#F59E0B" strokeWidth="3.5" fill="none" />
                <rect x="23" y="22" width="10" height="8" rx="2" fill="#FDE68A" />
              </g>
            )}
          </g>

          {/* TORSO */}
          <rect x="84" y="140" width="92" height="104" rx="28" fill="#10B981" />
          <path d="M112 140 L130 166 L148 140 Z" fill="#0F172A" />
          <rect x="108" y="182" width="44" height="10" rx="5" fill="#0F172A" fillOpacity="0.28" />
          <circle cx="155" cy="172" r="7" fill={STYLE_GUIDE.amber} />

          {/* RIGHT ARM */}
          <g transform={`rotate(${rightArmRot.toFixed(1)} 172 154)`}>
            <rect x="172" y="146" width="22" height="74" rx="11" fill="#059669" />
            <circle cx="183" cy="224" r="11" fill="#FDBA74" />
            {activePose === "pointing_at_graph" && (
              <g>
                <line x1="183" y1="230" x2="183" y2="278" stroke={palette.accent} strokeWidth="5" strokeLinecap="round" />
                <circle cx="183" cy="280" r="7" fill={STYLE_GUIDE.amber} />
              </g>
            )}
          </g>

          {/* HEAD GROUP (Independent tone-driven tilt, eyebrows, eyes & lip-sync mouth) */}
          <g transform={`rotate(${headRot.toFixed(1)} 130 128)`}>
            {/* Neck */}
            <rect x="119" y="122" width="22" height="24" rx="8" fill="#F5A962" />
            {/* Ears */}
            <circle cx="84" cy="84" r="11" fill="#FDBA74" />
            <circle cx="176" cy="84" r="11" fill="#FDBA74" />
            {/* Head */}
            <rect x="86" y="34" width="88" height="96" rx="42" fill="#FDBA74" />
            {/* Hair */}
            <path
              d="M84 72 C84 30 106 18 134 20 C162 22 178 40 176 72 C164 52 146 46 128 48 C108 50 96 58 84 72 Z"
              fill="#0F172A"
            />
            <path
              d="M102 32 C116 14 152 16 164 34"
              stroke="#1E293B"
              strokeWidth="6"
              strokeLinecap="round"
            />

            {/* Tone-Driven Expressive Eyebrows (Angle + Vertical Lift) */}
            <g transform={`rotate(${leftBrowAngle.toFixed(1)} 112 ${(66 + leftBrowDy).toFixed(1)})`}>
              <path
                d={`M101 ${(68 + leftBrowDy).toFixed(1)} Q112 ${(63 + leftBrowDy).toFixed(1)} 123 ${(68 + leftBrowDy).toFixed(1)}`}
                stroke="#0F172A"
                strokeWidth="4.6"
                strokeLinecap="round"
              />
            </g>
            <g transform={`rotate(${rightBrowAngle.toFixed(1)} 148 ${(66 + rightBrowDy).toFixed(1)})`}>
              <path
                d={`M137 ${(68 + rightBrowDy).toFixed(1)} Q148 ${(63 + rightBrowDy).toFixed(1)} 159 ${(68 + rightBrowDy).toFixed(1)}`}
                stroke="#0F172A"
                strokeWidth="4.6"
                strokeLinecap="round"
              />
            </g>

            {/* Eyes (Tone-driven openness + blink rate + happy/surprised expressions) */}
            {activePose === "celebrating" ? (
              <>
                <path d="M104 84 Q112 75 120 84" stroke="#0F172A" strokeWidth="4.5" strokeLinecap="round" />
                <path d="M140 84 Q148 75 156 84" stroke="#0F172A" strokeWidth="4.5" strokeLinecap="round" />
              </>
            ) : isBlinking ? (
              <>
                <line x1="104" y1="84" x2="120" y2="84" stroke="#0F172A" strokeWidth="4" strokeLinecap="round" />
                <line x1="140" y1="84" x2="156" y2="84" stroke="#0F172A" strokeWidth="4" strokeLinecap="round" />
              </>
            ) : (
              <>
                <ellipse
                  cx="112"
                  cy="84"
                  rx={activePose === "surprised_jump" ? 9.5 : expr.eyeRadius}
                  ry={activePose === "surprised_jump" ? 9.5 : eyeRy}
                  fill={showWideWhiteEye ? "#FFFFFF" : "#0F172A"}
                  stroke="#0F172A"
                  strokeWidth={showWideWhiteEye ? 2.4 : 0}
                />
                <ellipse
                  cx="148"
                  cy="84"
                  rx={activePose === "surprised_jump" ? 9.5 : expr.eyeRadius}
                  ry={activePose === "surprised_jump" ? 9.5 : eyeRy}
                  fill={showWideWhiteEye ? "#FFFFFF" : "#0F172A"}
                  stroke="#0F172A"
                  strokeWidth={showWideWhiteEye ? 2.4 : 0}
                />
                {showWideWhiteEye ? (
                  <>
                    <circle cx="112" cy="84" r={activePose === "surprised_jump" ? 4.2 : 3.8} fill="#0F172A" />
                    <circle cx="148" cy="84" r={activePose === "surprised_jump" ? 4.2 : 3.8} fill="#0F172A" />
                    <circle cx="113.5" cy="82.5" r="1.4" fill="#FFFFFF" />
                    <circle cx="149.5" cy="82.5" r="1.4" fill="#FFFFFF" />
                  </>
                ) : (
                  <>
                    <circle cx="114.5" cy="81.5" r={activeTone === "tip_excited" ? 2.5 : 2.1} fill="#FFFFFF" />
                    <circle cx="150.5" cy="81.5" r={activeTone === "tip_excited" ? 2.5 : 2.1} fill="#FFFFFF" />
                  </>
                )}
                {/* Subtle focused upper eyelid for `finance_serious` */}
                {expr.eyelidTopOffset > 0 && (
                  <>
                    <rect x="103" y={75} width="18" height={expr.eyelidTopOffset + 1.5} rx="2" fill="#FDBA74" />
                    <rect x="139" y={75} width="18" height={expr.eyelidTopOffset + 1.5} rx="2" fill="#FDBA74" />
                  </>
                )}
              </>
            )}

            {/* Nose */}
            <path d="M130 88 L127 97 H133" stroke="#D97706" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

            {/* Word-Boundary Lip-Sync Mouth (`rest`, `open_sm`, `open_wide`, `round`, `smile`) */}
            {renderMouth()}
          </g>
        </g>
      </svg>
    </div>
  );
};
