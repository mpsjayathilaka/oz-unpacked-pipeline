import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  interpolate,
  Loop,
  OffthreadVideo,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { resolveTransitionPresentation } from "../longform/CustomTransitions";
import { CameraMotion, VisualMode, WordTiming } from "../types";
import { SceneTransitionSfxLayer } from "./SfxTriggers";
import {
  CtaPoll,
  SfxFileMap,
  STORYBOARD_TRANSITION_FRAMES,
  StoryboardDataItem,
  StoryboardScene,
} from "./types";
import {
  extractSearchTokens,
  NormalizedWord,
  normalizeSceneWordTimings,
} from "./wordSync";

export interface SequenceEditorialProps {
  scenes: StoryboardScene[];
  category: string;
  ctaQuestion: string;
  ctaPoll?: CtaPoll | null;
  keyTakeaway?: string;
  newsPhotoFile?: string;
  brollFile?: string;
  visualMode?: VisualMode;
  cameraMotion: CameraMotion;
  bgmFile?: string;
  bgmPreDucked?: boolean;
  sfxFiles?: SfxFileMap;
  fallbackAudioFile?: string;
  fallbackWordTimings?: WordTiming[];
}

const CREAM_BG = "#F4F0E8";
const CREAM_EDGE = "#E7E0D2";
const DARK_BG = "#050507";
const INK = "#121214";
const RED = "#E31C24";
const NEON_RED = "#FF242C";
const FB_BLUE = "#1877F2";
const FONT_DISPLAY = '"Plus Jakarta Sans", "Montserrat", "Inter", Arial, sans-serif';
const FONT_MONO = '"Space Grotesk", "Inter", Arial, sans-serif';

type CutoutAssetId =
  | "aussie_home"
  | "briefcase_aud"
  | "gavel_dossier"
  | "camera_passport"
  | "sydney"
  | "reef"
  | "whitsundays"
  | "apostles"
  | "uluru"
  | "quokka"
  | "compass"
  | "lightbulb";

type EditorialArchetype =
  | "hero_left_cutout"
  | "halftone_hook"
  | "taped_polaroid"
  | "dark_wireframe_stage"
  | "pinned_checklist"
  | "neon_kinetic_radar"
  | "curved_path_stat"
  | "oz_channel_card"
  | "coral_circle_wipe"
  | "dark_trifecta_stack"
  | "rose_flash_manifesto"
  | "taped_bottom_prop"
  | "dark_subscribe_outro";

const POWER_RED_WORDS = new Set([
  "australia", "australian", "australians", "aussie", "aussies",
  "sydney", "melbourne", "brisbane", "perth", "adelaide", "tasmania",
  "queensland", "victoria", "canberra", "darwin", "hobart", "outback",
  "uluru", "whitsundays", "bondi", "daintree", "ningaloo", "rottnest",
  "mistake", "huge", "massive", "stuck", "basic", "crisis", "surge",
  "surging", "soar", "soaring", "jump", "record", "warning", "urgent",
  "banned", "ban", "cut", "cuts", "hike", "hikes", "millions", "million",
  "billions", "billion", "thousands", "secret", "strategy", "bold",
  "explorers", "oz", "unpacked", "packing", "shock", "alert", "free",
  "double", "tripled", "penalty", "fine", "fines", "crash", "boom",
  "breaking", "immediately", "forever", "never", "worst", "best",
]);

const CLAUSE_BREAK_NEXT = new Set([
  "and", "but", "while", "because", "so", "meaning", "which", "where",
  "when", "then", "yet", "or", "as", "after", "before", "until", "if",
]);

const NON_HIGHLIGHT_STOP = new Set([
  "the", "a", "an", "to", "of", "in", "on", "at", "for", "with", "by",
  "from", "is", "are", "was", "were", "be", "been", "it", "its", "this",
  "that", "these", "those", "and", "or", "but", "if", "as", "into", "your",
  "our", "their", "you", "we", "they", "has", "have", "had", "will", "can",
]);

interface WordTokenView {
  word: string;
  startFrame: number;
  isRed: boolean;
}

interface WordBeat {
  startMs: number;
  lines: WordTokenView[][];
}

/** Smartly assign non-repeating 3D cutouts across all scenes in the Reel based on story text & category. */
function assignSceneCutouts(
  scenes: StoryboardScene[],
  category: string
): CutoutAssetId[] {
  const cat = String(category || "AUSTRALIA").toUpperCase();
  const catFallbackPool: Record<string, CutoutAssetId[]> = {
    FINANCE: ["briefcase_aud", "aussie_home", "lightbulb", "sydney", "compass"],
    VISA_LAW: ["gavel_dossier", "camera_passport", "sydney", "lightbulb", "compass"],
    BREAKING: ["lightbulb", "sydney", "gavel_dossier", "briefcase_aud", "compass"],
    WEATHER: ["uluru", "apostles", "whitsundays", "reef", "sydney"],
    AUSTRALIA: ["compass", "sydney", "reef", "uluru", "apostles", "whitsundays", "quokka", "camera_passport"],
  };
  const pool = catFallbackPool[cat] || catFallbackPool.AUSTRALIA;
  const used = new Set<CutoutAssetId>();
  let poolCursor = 0;

  return scenes.map((sc) => {
    const text = `${sc.voiceover_text || ""} ${sc.on_screen_data?.headline || ""} ${sc.on_screen_data?.subtitle || ""} ${sc.on_screen_data?.prop_focus || ""}`.toLowerCase();
    const candidates: CutoutAssetId[] = [];

    if (/(house|home|rent|mortgage|property|suburb|housing|landlord|buyer|apartment)/.test(text)) {
      candidates.push("aussie_home");
    }
    if (/(rba|rate|cash|money|bank|tax|dollar|price|cost|inflation|budget|super|wage|pay|billion|million|coin)/.test(text)) {
      candidates.push("briefcase_aud");
    }
    if (/(visa|law|court|fine|penalt|police|rule|ban|judge|gavel|parliament|migrat|border)/.test(text)) {
      candidates.push("gavel_dossier");
    }
    if (/(passport|flight|airport|fly|travel|trip|pack|holiday|tourist|airline)/.test(text)) {
      candidates.push("camera_passport");
    }
    if (/(sydney|harbour|opera|bondi|nsw|new south wales)/.test(text)) {
      candidates.push("sydney");
    }
    if (/(reef|coral|turtle|cairns|tropical)/.test(text)) {
      candidates.push("reef");
    }
    if (/(whitsunday|silica|island|beach|sail)/.test(text)) {
      candidates.push("whitsundays");
    }
    if (/(ocean road|apostle|limestone|victoria|melbourne|coast)/.test(text)) {
      candidates.push("apostles");
    }
    if (/(uluru|outback|red centre|heat|desert|drought|northern territory|bushfire)/.test(text)) {
      candidates.push("uluru");
    }
    if (/(quokka|rottnest|perth|western australia|wildlife|animal)/.test(text)) {
      candidates.push("quokka");
    }
    if (/(plan|map|across australia|continent|guide|direction)/.test(text)) {
      candidates.push("compass");
    }
    if (/(idea|think|mistake|secret|know|shock|reveal)/.test(text)) {
      candidates.push("lightbulb");
    }

    for (const c of candidates) {
      if (!used.has(c)) {
        used.add(c);
        return c;
      }
    }
    for (let tries = 0; tries < pool.length; tries++) {
      const pick = pool[(poolCursor + tries) % pool.length];
      if (!used.has(pick)) {
        poolCursor += tries + 1;
        used.add(pick);
        return pick;
      }
    }
    const fallback = candidates[0] || pool[poolCursor++ % pool.length];
    return fallback;
  });
}

/** Assign non-repeating Sequence-02 visual archetypes across all scenes while alternating Cream <-> Dark. */
function assignSceneArchetypes(
  scenes: StoryboardScene[],
  hasRealMedia: boolean
): Array<{ archetype: EditorialArchetype; isDark: boolean; usesMedia: boolean }> {
  const total = scenes.length;
  const result: Array<{ archetype: EditorialArchetype; isDark: boolean; usesMedia: boolean }> = [];
  let mediaUsedCount = 0;
  let prevArch: EditorialArchetype | "" = "";

  // Strictly alternate Cream (false) -> Dark (true) -> Cream -> Dark, forcing final scene Dark for Neon Follow Outro
  for (let i = 0; i < total; i++) {
    const isLast = i === total - 1 || scenes[i].visual_module === "StampOutro";
    if (isLast) {
      result.push({ archetype: "dark_subscribe_outro", isDark: true, usesMedia: false });
      prevArch = "dark_subscribe_outro";
      continue;
    }

    // Scene 0: Cream Hero Left Cutout (like Sequence 02 0:00 lightbulb + butterfly!)
    if (i === 0) {
      result.push({ archetype: "hero_left_cutout", isDark: false, usesMedia: false });
      prevArch = "hero_left_cutout";
      continue;
    }

    // Scene 1: Pitch-Black Halftone Dotted Figure Hook (like Sequence 02 0:02!)
    if (i === 1) {
      result.push({ archetype: "halftone_hook", isDark: true, usesMedia: false });
      prevArch = "halftone_hook";
      continue;
    }

    const isDark = i % 2 === 1;
    const osd = scenes[i].on_screen_data || { headline: "" };
    const itemCount = (osd.items || []).length;
    const hasStat = Boolean(osd.primary_stat && osd.primary_stat.trim());
    const isPenultimateCream = !isDark && i >= total - 3;

    let pick: EditorialArchetype;
    let usesMedia = false;

    if (!isDark) {
      // CREAM ARCHETYPES
      if (hasRealMedia && mediaUsedCount === 0) {
        pick = "taped_polaroid";
        usesMedia = true;
        mediaUsedCount++;
      } else if (isPenultimateCream && prevArch !== "rose_flash_manifesto") {
        pick = i === total - 2 ? "taped_bottom_prop" : "rose_flash_manifesto";
      } else if (itemCount >= 2 && prevArch !== "pinned_checklist") {
        pick = "pinned_checklist";
      } else if (hasStat && prevArch !== "curved_path_stat") {
        pick = "curved_path_stat";
      } else {
        const creamCycle: EditorialArchetype[] = [
          "pinned_checklist",
          "coral_circle_wipe",
          "curved_path_stat",
          "taped_polaroid",
          "rose_flash_manifesto",
          "taped_bottom_prop",
        ];
        pick = creamCycle.find((c) => !result.some((r) => r.archetype === c)) || creamCycle[i % creamCycle.length];
      }
    } else {
      // DARK ARCHETYPES
      if (hasRealMedia && mediaUsedCount < 2 && !result.some((r) => r.archetype === "dark_wireframe_stage")) {
        pick = "dark_wireframe_stage";
        usesMedia = true;
        mediaUsedCount++;
      } else if (!result.some((r) => r.archetype === "neon_kinetic_radar")) {
        pick = "neon_kinetic_radar";
      } else if (!result.some((r) => r.archetype === "oz_channel_card") && i >= Math.floor(total * 0.5)) {
        pick = "oz_channel_card";
      } else if (itemCount >= 2 && !result.some((r) => r.archetype === "dark_trifecta_stack")) {
        pick = "dark_trifecta_stack";
      } else {
        const darkCycle: EditorialArchetype[] = [
          "dark_wireframe_stage",
          "neon_kinetic_radar",
          "oz_channel_card",
          "dark_trifecta_stack",
        ];
        pick = darkCycle.find((c) => !result.some((r) => r.archetype === c)) || darkCycle[i % darkCycle.length];
      }
    }

    result.push({ archetype: pick, isDark, usesMedia });
    prevArch = pick;
  }

  return result;
}

/** Split spoken scene words into 1-3 crisp visual beats of 2-3 balanced lines each, with smart crimson hero emphasis. */
function buildWordBeats(
  words: NormalizedWord[],
  scene: StoryboardScene,
  maxBeats = 3
): WordBeat[] {
  if (!words.length) return [];

  const osd = scene.on_screen_data || { headline: "" };
  const emphTokens = new Set<string>([
    ...extractSearchTokens(osd.primary_stat || ""),
    ...extractSearchTokens(osd.secondary_stat || ""),
    ...extractSearchTokens(osd.headline || "").slice(-2),
  ]);

  // Split words into beat groups (~5-9 words per beat) at natural punctuation / clause breaks
  const targetBeats = Math.min(
    maxBeats,
    words.length <= 8 ? 1 : words.length <= 16 ? 2 : 3
  );

  const beatSlices: NormalizedWord[][] = [];
  if (targetBeats === 1) {
    beatSlices.push(words);
  } else {
    let start = 0;
    for (let b = 1; b < targetBeats; b++) {
      const remainingWords = words.length - start;
      const remainingBeats = targetBeats - b + 1;
      const idealLen = Math.round(remainingWords / remainingBeats);
      const minSplit = start + Math.max(3, idealLen - 2);
      const maxSplit = Math.min(words.length - 3, start + idealLen + 2);

      let bestSplit = start + idealLen;
      let bestScore = -1;
      for (let k = minSplit; k <= maxSplit; k++) {
        const prevRaw = words[k - 1].word;
        const nextNorm = words[k].norm;
        let score = 0;
        if (/[.!?]$/.test(prevRaw)) score = 10;
        else if (/[,;:]$/.test(prevRaw)) score = 7;
        else if (CLAUSE_BREAK_NEXT.has(nextNorm)) score = 5;
        if (score > bestScore) {
          bestScore = score;
          bestSplit = k;
        }
      }
      beatSlices.push(words.slice(start, bestSplit));
      start = bestSplit;
    }
    if (start < words.length) {
      beatSlices.push(words.slice(start));
    }
  }

  return beatSlices.map((slice) => {
    // Decide which words in this beat pop in Editorial Crimson Red (max ~40% of beat)
    const flags = slice.map((w) => {
      const raw = w.word;
      const clean = w.norm;
      if (!clean) return false;
      if (/[\d$%+]/.test(raw)) return true;
      if (NON_HIGHLIGHT_STOP.has(clean)) return false;
      if (emphTokens.has(clean)) return true;
      if (POWER_RED_WORDS.has(clean)) return true;
      return false;
    });

    const maxRed = Math.max(1, Math.ceil(slice.length * 0.42));
    let redCount = flags.filter(Boolean).length;
    if (redCount === 0 && slice.length >= 2) {
      // Guarantee signature Sequence-02 red pop on the final content word!
      for (let i = slice.length - 1; i >= 0; i--) {
        if (!NON_HIGHLIGHT_STOP.has(slice[i].norm)) {
          flags[i] = true;
          break;
        }
      }
      if (!flags.some(Boolean)) flags[slice.length - 1] = true;
    } else if (redCount > maxRed) {
      // Keep the last `maxRed` highlighted punchwords so emphasis lands on the climax
      let seen = 0;
      for (let i = slice.length - 1; i >= 0; i--) {
        if (flags[i]) {
          seen++;
          if (seen > maxRed) flags[i] = false;
        }
      }
    }

    const tokens: WordTokenView[] = slice.map((w, idx) => ({
      word: w.word,
      startFrame: w.startFrame,
      isRed: flags[idx],
    }));

    // Pack tokens into 2-3 balanced visual lines (max ~17 chars or 3-4 words per line)
    const lines: WordTokenView[][] = [];
    let curLine: WordTokenView[] = [];
    let curChars = 0;
    const maxLines = tokens.length <= 3 ? 2 : 3;
    const targetCharsPerLine = Math.max(
      11,
      Math.ceil(tokens.reduce((a, t) => a + t.word.length + 1, 0) / maxLines)
    );

    for (let i = 0; i < tokens.length; i++) {
      const tk = tokens[i];
      const nextChars = curChars + tk.word.length + (curLine.length > 0 ? 1 : 0);
      if (
        curLine.length > 0 &&
        lines.length < maxLines - 1 &&
        (curLine.length >= 4 || nextChars > Math.max(15, targetCharsPerLine + 2))
      ) {
        lines.push(curLine);
        curLine = [tk];
        curChars = tk.word.length;
      } else {
        curLine.push(tk);
        curChars = nextChars;
      }
    }
    if (curLine.length > 0) lines.push(curLine);

    return {
      startMs: slice[0].start_ms,
      lines,
    };
  });
}

function getActiveBeat(beats: WordBeat[], currentMs: number): { beat: WordBeat; index: number } | null {
  if (!beats.length) return null;
  let idx = 0;
  for (let i = 1; i < beats.length; i++) {
    if (currentMs >= beats[i].startMs - 55) {
      idx = i;
    }
  }
  return { beat: beats[idx], index: idx };
}

// ============================================================================
// SHARED SEQUENCE-02 MICRO-GRAPHICS & KINETIC TYPOGRAPHY COMPONENTS
// ============================================================================

const EditorialCreamBackdrop: React.FC<{ showGrid?: boolean; dimAmount?: number }> = ({
  showGrid = true,
  dimAmount = 0,
}) => (
  <AbsoluteFill
    style={{
      background: `radial-gradient(circle at 50% 45%, #F8F5EE 0%, ${CREAM_BG} 56%, ${CREAM_EDGE} 100%)`,
    }}
  >
    {showGrid && (
      <svg width="1080" height="1920" style={{ position: "absolute", inset: 0, opacity: 0.65 }}>
        <defs>
          <pattern id="oz-ae-grid" width="76" height="76" patternUnits="userSpaceOnUse">
            <path d="M 76 0 L 0 0 0 76" fill="none" stroke="rgba(18,18,20,0.065)" strokeWidth="1" />
            <rect x="74.5" y="74.5" width="3" height="3" fill="rgba(18,18,20,0.16)" />
          </pattern>
        </defs>
        <rect x="92" y="164" width="896" height="1580" fill="url(#oz-ae-grid)" />
      </svg>
    )}
    {dimAmount > 0 && (
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 58% 45%, rgba(0,0,0,0) 12%, rgba(8,8,10,${dimAmount.toFixed(3)}) 100%)`,
        }}
      />
    )}
  </AbsoluteFill>
);

const PitchBlackNeonBackdrop: React.FC<{ glowY?: string; glowOpacity?: number }> = ({
  glowY = "48%",
  glowOpacity = 0.2,
}) => (
  <AbsoluteFill style={{ backgroundColor: DARK_BG }}>
    <AbsoluteFill
      style={{
        background: `radial-gradient(circle at 50% ${glowY}, rgba(227, 28, 36, ${glowOpacity}) 0%, rgba(150, 12, 18, ${(
          glowOpacity * 0.32
        ).toFixed(3)}) 42%, rgba(5,5,7,0) 74%)`,
      }}
    />
    <svg width="1080" height="1920" style={{ position: "absolute", inset: 0, opacity: 0.35 }}>
      <defs>
        <pattern id="oz-dark-dots" width="150" height="150" patternUnits="userSpaceOnUse">
          <rect x="73.5" y="73.5" width="3" height="3" fill="rgba(255,255,255,0.14)" />
        </pattern>
      </defs>
      <rect x="90" y="180" width="900" height="1540" fill="url(#oz-dark-dots)" />
    </svg>
  </AbsoluteFill>
);

const BarcodeStamp: React.FC<{ top: number; left: number; dark?: boolean }> = ({
  top,
  left,
  dark = false,
}) => {
  const bars = [3, 2, 1, 2, 4, 1, 2, 2, 1, 3, 1, 2, 4, 2, 1, 1, 3, 2, 1, 3, 2, 1, 4, 1, 2, 3];
  let x = 0;
  return (
    <svg
      width="190"
      height="66"
      viewBox="0 0 190 66"
      style={{ position: "absolute", top, left, pointerEvents: "none" }}
    >
      {bars.map((w, idx) => {
        const bx = x;
        x += w * 3.1 + 3.6;
        return (
          <rect
            key={idx}
            x={bx}
            y={0}
            width={w * 3.1}
            height={66}
            fill={dark ? "rgba(255,255,255,0.78)" : INK}
          />
        );
      })}
    </svg>
  );
};

const EditorialHDStamp: React.FC<{ top: number; label: string; dark?: boolean }> = ({
  top,
  label,
  dark = false,
}) => {
  const fg = dark ? "rgba(255,255,255,0.74)" : "rgba(18,18,20,0.74)";
  return (
    <div
      style={{
        position: "absolute",
        top,
        left: 0,
        right: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          width: 26,
          height: 26,
          borderRadius: "50%",
          border: `2px solid ${fg}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div style={{ width: 9, height: 9, borderRadius: "50%", background: fg }} />
      </div>
      <div
        style={{
          padding: "3px 10px",
          background: fg,
          color: dark ? DARK_BG : CREAM_BG,
          fontFamily: FONT_DISPLAY,
          fontWeight: 800,
          fontSize: 15,
          letterSpacing: "0.04em",
        }}
      >
        HD
      </div>
      <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.1 }}>
        <span
          style={{
            fontFamily: FONT_MONO,
            fontWeight: 700,
            fontSize: 13,
            letterSpacing: "0.08em",
            color: fg,
          }}
        >
          {label.toUpperCase()}
        </span>
        <span
          style={{
            fontFamily: FONT_MONO,
            fontWeight: 600,
            fontSize: 10,
            letterSpacing: "0.1em",
            color: fg,
            opacity: 0.85,
          }}
        >
          OZ UNPACKED • 9:16 ORIGINAL
        </span>
      </div>
      <div
        style={{
          width: 28,
          height: 28,
          borderRadius: "50%",
          border: `2px solid ${fg}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: FONT_DISPLAY,
          fontWeight: 800,
          fontSize: 10,
          color: fg,
        }}
      >
        OZ
      </div>
    </div>
  );
};

const AESelectionBox: React.FC<{
  left: number;
  top: number;
  width: number;
  height: number;
  dark?: boolean;
  accentRed?: boolean;
  perspective3D?: boolean;
}> = ({ left, top, width, height, dark = false, accentRed = false, perspective3D = false }) => {
  const stroke = accentRed
    ? "rgba(227, 28, 36, 0.58)"
    : dark
    ? "rgba(255,255,255,0.24)"
    : "rgba(18,18,20,0.22)";
  const handleBorder = accentRed
    ? RED
    : dark
    ? "rgba(255,255,255,0.8)"
    : "rgba(18,18,20,0.68)";
  const handleBg = dark ? DARK_BG : CREAM_BG;

  const handles = [
    [0, 0], [width / 2, 0], [width, 0],
    [0, height / 2], [width, height / 2],
    [0, height], [width / 2, height], [width, height],
  ];

  return (
    <svg
      width={width + 80}
      height={height + 80}
      style={{
        position: "absolute",
        left: left - 40,
        top: top - 40,
        overflow: "visible",
        pointerEvents: "none",
      }}
    >
      <g transform="translate(40, 40)">
        {perspective3D && (
          <g stroke={dark ? "rgba(255,255,255,0.14)" : "rgba(18,18,20,0.14)"} strokeWidth="1.5" fill="none">
            <rect x={34} y={-26} width={width} height={height} />
            <line x1={0} y1={0} x2={34} y2={-26} />
            <line x1={width} y1={0} x2={width + 34} y2={-26} />
            <line x1={0} y1={height} x2={34} y2={height - 26} />
            <line x1={width} y1={height} x2={width + 34} y2={height - 26} />
          </g>
        )}
        <rect x={0} y={0} width={width} height={height} fill="none" stroke={stroke} strokeWidth="1.8" />
        <line x1={width / 3} y1={0} x2={width / 3} y2={height} stroke={stroke} strokeOpacity={0.3} />
        <line x1={(width * 2) / 3} y1={0} x2={(width * 2) / 3} y2={height} stroke={stroke} strokeOpacity={0.3} />
        <line x1={0} y1={height / 2} x2={width} y2={height / 2} stroke={stroke} strokeOpacity={0.3} />

        {/* Center AE Anchor Crosshair */}
        <circle cx={width / 2} cy={height / 2} r={8} fill="none" stroke={handleBorder} strokeWidth="1.5" />
        <line x1={width / 2 - 14} y1={height / 2} x2={width / 2 + 14} y2={height / 2} stroke={handleBorder} strokeWidth="1.5" />
        <line x1={width / 2} y1={height / 2 - 14} x2={width / 2} y2={height / 2 + 14} stroke={handleBorder} strokeWidth="1.5" />

        {handles.map(([hx, hy], idx) => (
          <rect
            key={idx}
            x={hx - 5}
            y={hy - 5}
            width={10}
            height={10}
            fill={handleBg}
            stroke={handleBorder}
            strokeWidth="2"
          />
        ))}
      </g>
    </svg>
  );
};

const CurvedSPathRibbon: React.FC<{ progress?: number; flip?: boolean }> = ({
  progress = 1,
  flip = false,
}) => {
  const dash = 2800;
  const offset = dash * (1 - Math.max(0, Math.min(1, progress)));
  return (
    <svg
      width="1080"
      height="1920"
      style={{
        position: "absolute",
        inset: 0,
        transform: flip ? "scaleX(-1)" : undefined,
        pointerEvents: "none",
      }}
    >
      <path
        d="M 210 -60 C 180 520, 860 860, 560 1380 C 380 1690, 680 1840, 760 1990"
        fill="none"
        stroke="rgba(155, 152, 145, 0.52)"
        strokeWidth="46"
        strokeLinecap="round"
        strokeDasharray={dash}
        strokeDashoffset={offset}
      />
    </svg>
  );
};

const MaskingTapeStrip: React.FC<{
  left: number;
  top: number;
  width?: number;
  height?: number;
  angleDeg?: number;
}> = ({ left, top, width = 175, height = 46, angleDeg = -26 }) => (
  <div
    style={{
      position: "absolute",
      left,
      top,
      width,
      height,
      background: "linear-gradient(135deg, rgba(220,194,146,0.92), rgba(204,175,124,0.86))",
      border: "1px solid rgba(255,255,255,0.32)",
      boxShadow: "0 6px 14px rgba(0,0,0,0.16)",
      transform: `rotate(${angleDeg}deg)`,
      borderRadius: 3,
      pointerEvents: "none",
    }}
  />
);

const GlossyRedPushPin: React.FC = () => (
  <svg
    width="76"
    height="76"
    viewBox="-38 -38 76 76"
    style={{ position: "absolute", top: -28, left: "50%", marginLeft: -38, zIndex: 10 }}
  >
    <defs>
      <radialGradient id="pinBase" cx="35%" cy="35%" r="65%">
        <stop offset="0%" stopColor="#FF4D54" />
        <stop offset="100%" stopColor="#940910" />
      </radialGradient>
      <radialGradient id="pinHead" cx="32%" cy="28%" r="65%">
        <stop offset="0%" stopColor="#FF9498" />
        <stop offset="38%" stopColor="#E61922" />
        <stop offset="100%" stopColor="#85070D" />
      </radialGradient>
    </defs>
    <ellipse cx="12" cy="24" rx="21" ry="11" fill="rgba(0,0,0,0.28)" transform="rotate(15 12 24)" />
    <line x1="0" y1="8" x2="4" y2="24" stroke="#9CA3AF" strokeWidth="5" strokeLinecap="round" />
    <circle cx="0" cy="8" r="23" fill="url(#pinBase)" />
    <circle cx="-2" cy="-5" r="19.5" fill="url(#pinHead)" />
  </svg>
);

const BlueUlyssesButterfly: React.FC<{ x: number; y: number; frame: number }> = ({
  x,
  y,
  frame,
}) => {
  const flap = 0.34 + 0.66 * Math.abs(Math.cos(frame * 0.48));
  const tilt = -16 + Math.sin(frame * 0.16) * 6;
  return (
    <svg
      width="130"
      height="110"
      viewBox="-65 -55 130 110"
      style={{
        position: "absolute",
        left: x - 65,
        top: y - 55,
        transform: `rotate(${tilt.toFixed(1)}deg)`,
        pointerEvents: "none",
      }}
    >
      <defs>
        <linearGradient id="ulyssesWing" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="58%" stopColor="#1D4ED8" />
          <stop offset="100%" stopColor="#0F172A" />
        </linearGradient>
      </defs>
      <ellipse cx="10" cy="20" rx={22 * flap} ry="12" fill="rgba(0,0,0,0.16)" />
      <g transform={`scale(${flap.toFixed(3)}, 1)`}>
        <path d="M 0 -4 C 22 -46, 62 -36, 48 -2 C 38 12, 14 8, 0 4 Z" fill="url(#ulyssesWing)" />
        <path d="M 0 4 C 18 8, 42 22, 28 38 C 14 44, 4 24, 0 12 Z" fill="url(#ulyssesWing)" />
      </g>
      <g transform={`scale(${(-flap).toFixed(3)}, 1)`}>
        <path d="M 0 -4 C 22 -46, 62 -36, 48 -2 C 38 12, 14 8, 0 4 Z" fill="url(#ulyssesWing)" />
        <path d="M 0 4 C 18 8, 42 22, 28 38 C 14 44, 4 24, 0 12 Z" fill="url(#ulyssesWing)" />
      </g>
      <ellipse cx="0" cy="4" rx="3.4" ry="16" fill="#0F172A" />
    </svg>
  );
};

const SectionTagPill: React.FC<{
  top: number;
  code: string;
  label: string;
  dark: boolean;
}> = ({ top, code, label, dark }) => (
  <div
    style={{
      position: "absolute",
      top,
      left: 0,
      right: 0,
      display: "flex",
      justifyContent: "center",
      pointerEvents: "none",
    }}
  >
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 11,
        padding: "9px 24px",
        borderRadius: 999,
        background: dark ? "rgba(255,255,255,0.08)" : "rgba(18,18,20,0.06)",
        border: dark
          ? "1.5px solid rgba(255,255,255,0.18)"
          : "1.5px solid rgba(18,18,20,0.15)",
      }}
    >
      <span
        style={{
          width: 9,
          height: 9,
          borderRadius: "50%",
          background: RED,
          boxShadow: dark ? `0 0 12px ${NEON_RED}` : undefined,
        }}
      />
      <span
        style={{
          fontFamily: FONT_MONO,
          fontWeight: 700,
          fontSize: 19,
          letterSpacing: "0.08em",
          color: dark ? "rgba(255,255,255,0.88)" : "rgba(18,18,20,0.84)",
        }}
      >
        {code} • {label.toUpperCase()}
      </span>
    </div>
  </div>
);

const CutoutPropImage: React.FC<{
  cutout: CutoutAssetId;
  width: number;
  dark: boolean;
  glowColor?: string;
  rotateDeg?: number;
}> = ({ cutout, width, dark, glowColor, rotateDeg = 0 }) => (
  <Img
    src={staticFile(`cutouts/${cutout}.png`)}
    style={{
      width,
      height: "auto",
      objectFit: "contain",
      transform: rotateDeg ? `rotate(${rotateDeg.toFixed(2)}deg)` : undefined,
      filter: glowColor
        ? `drop-shadow(0 14px 34px ${glowColor}) drop-shadow(0 18px 28px rgba(0,0,0,0.45))`
        : dark
        ? "drop-shadow(0 22px 36px rgba(0,0,0,0.68))"
        : "drop-shadow(0 20px 30px rgba(18,18,22,0.22))",
    }}
  />
);

/** Optical Blur-to-Sharp & Crimson Neon Bloom Kinetic Word Block (exact Sequence-02 physics). */
const KineticWordBlock: React.FC<{
  beat: WordBeat | null;
  centerY: number;
  dark: boolean;
  baseSize?: number;
  maxWidth?: number;
  anchorX?: number;
}> = ({ beat, centerY, dark, baseSize = 86, maxWidth = 860, anchorX = 540 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!beat || !beat.lines.length) return null;

  return (
    <div
      style={{
        position: "absolute",
        left: anchorX - maxWidth / 2,
        width: maxWidth,
        top: centerY - 210,
        height: 420,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        pointerEvents: "none",
        zIndex: 25,
      }}
    >
      {beat.lines.map((line, lIdx) => {
        const lineChars = line.reduce((acc, tk) => acc + tk.word.length + 1, 0);
        const computedSize = Math.round(
          Math.min(
            baseSize * (tkCountScale(line.length)),
            (maxWidth / Math.max(8, lineChars * 0.56))
          )
        );
        const fontSize = Math.max(46, Math.min(112, computedSize));

        return (
          <div
            key={`kline-${lIdx}`}
            style={{
              display: "flex",
              flexWrap: "nowrap",
              alignItems: "baseline",
              justifyContent: "center",
              gap: Math.round(fontSize * 0.24),
              whiteSpace: "nowrap",
            }}
          >
            {line.map((tok, tIdx) => {
              const dtFrames = frame - tok.startFrame;
              if (dtFrames < -1) {
                return (
                  <span
                    key={`ktok-${lIdx}-${tIdx}`}
                    style={{
                      fontFamily: FONT_DISPLAY,
                      fontWeight: tok.isRed ? 800 : 700,
                      fontSize,
                      letterSpacing: "-0.042em",
                      lineHeight: 1.06,
                      opacity: 0,
                    }}
                  >
                    {tok.word}
                  </span>
                );
              }

              const revealP = Math.max(0, Math.min(1, (dtFrames + 1.5) / 7.5));
              const easeOut = 1 - Math.pow(1 - revealP, 3);
              const blurPx = (1 - Math.pow(revealP, 0.75)) * 13.5;
              const yOff = (1 - easeOut) * 24;
              const pop = spring({
                frame: Math.max(0, dtFrames + 1),
                fps,
                config: tok.isRed
                  ? { damping: 11, stiffness: 250, mass: 0.5 }
                  : { damping: 15, stiffness: 220, mass: 0.55 },
              });
              const scale = tok.isRed ? 0.88 + pop * 0.12 : 0.94 + pop * 0.06;

              const color = tok.isRed ? (dark ? NEON_RED : RED) : dark ? "#F7F7F9" : INK;
              const textShadow = tok.isRed
                ? dark
                  ? "0 0 42px rgba(255, 24, 36, 0.95), 0 0 18px rgba(255, 59, 66, 0.85)"
                  : "0 8px 22px rgba(227, 28, 36, 0.22)"
                : dark
                ? "0 0 18px rgba(255, 255, 255, 0.30)"
                : undefined;

              return (
                <span
                  key={`ktok-${lIdx}-${tIdx}`}
                  style={{
                    display: "inline-block",
                    fontFamily: FONT_DISPLAY,
                    fontWeight: 800,
                    fontSize,
                    letterSpacing: "-0.042em",
                    lineHeight: 1.06,
                    color,
                    textShadow,
                    opacity: easeOut,
                    transform: `translate3d(0, ${yOff.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`,
                    filter: blurPx > 0.45 ? `blur(${blurPx.toFixed(1)}px)` : undefined,
                  }}
                >
                  {tok.word}
                </span>
              );
            })}
          </div>
        );
      })}
    </div>
  );
};

function tkCountScale(wordCount: number): number {
  if (wordCount <= 1) return 1.14;
  if (wordCount === 2) return 1.02;
  if (wordCount === 3) return 0.9;
  return 0.78;
}

const YouTubeSubscribePill: React.FC<{ label?: string; compact?: boolean }> = ({
  label = "SUBSCRIBE",
  compact = false,
}) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: compact ? 10 : 14,
      padding: compact ? "10px 20px" : "16px 30px",
      borderRadius: 999,
      background: "#FF0033",
      boxShadow: "0 10px 28px rgba(255, 0, 51, 0.42)",
    }}
  >
    <div
      style={{
        width: compact ? 28 : 36,
        height: compact ? 20 : 26,
        borderRadius: 6,
        background: "#FFFFFF",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          width: 0,
          height: 0,
          borderTop: `${compact ? 5 : 7}px solid transparent`,
          borderBottom: `${compact ? 5 : 7}px solid transparent`,
          borderLeft: `${compact ? 9 : 11}px solid #FF0033`,
          marginLeft: 2,
        }}
      />
    </div>
    <span
      style={{
        fontFamily: FONT_DISPLAY,
        fontWeight: 800,
        fontSize: compact ? 19 : 26,
        letterSpacing: "0.04em",
        color: "#FFFFFF",
      }}
    >
      {label}
    </span>
  </div>
);

const FacebookFollowPill: React.FC<{ label?: string; compact?: boolean }> = ({
  label = "FOLLOW",
  compact = false,
}) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: compact ? 10 : 14,
      padding: compact ? "10px 20px" : "16px 30px",
      borderRadius: 999,
      background: FB_BLUE,
      boxShadow: "0 10px 28px rgba(24, 119, 242, 0.42)",
    }}
  >
    <div
      style={{
        width: compact ? 24 : 30,
        height: compact ? 24 : 30,
        borderRadius: "50%",
        background: "#FFFFFF",
        color: FB_BLUE,
        fontFamily: FONT_DISPLAY,
        fontWeight: 800,
        fontSize: compact ? 18 : 23,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      f
    </div>
    <span
      style={{
        fontFamily: FONT_DISPLAY,
        fontWeight: 800,
        fontSize: compact ? 19 : 26,
        letterSpacing: "0.04em",
        color: "#FFFFFF",
      }}
    >
      {label}
    </span>
  </div>
);

// ============================================================================
// INDIVIDUAL SEQUENCE-02 SCENE ARCHETYPE RENDERERS
// ============================================================================

interface StageProps {
  scene: StoryboardScene;
  sceneIdx: number;
  category: string;
  cutout: CutoutAssetId;
  archetype: EditorialArchetype;
  isDark: boolean;
  usesMedia: boolean;
  newsPhotoFile?: string;
  brollFile?: string;
  ctaQuestionFallback: string;
  ctaPollFallback?: CtaPoll | null;
  keyTakeaway?: string;
}

const EditorialSceneStage: React.FC<StageProps> = ({
  scene,
  sceneIdx,
  category,
  cutout,
  archetype,
  isDark,
  usesMedia,
  newsPhotoFile,
  brollFile,
  ctaQuestionFallback,
  ctaPollFallback,
  keyTakeaway,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const currentMs = (frame / fps) * 1000;

  const words = useMemo(() => normalizeSceneWordTimings(scene, fps), [scene, fps]);
  const beats = useMemo(
    () => buildWordBeats(words, scene, archetype === "halftone_hook" ? 2 : 3),
    [words, scene, archetype]
  );
  const activeBeatInfo = getActiveBeat(beats, currentMs);
  const activeBeat = activeBeatInfo?.beat || null;
  const beatIdx = activeBeatInfo?.index || 0;

  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 180, mass: 0.65 },
  });
  const cutZoom = interpolate(frame, [0, 8], [1.032, 1.0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const osd = scene.on_screen_data || { headline: "" };
  const rawPrimaryStat = String(osd.primary_stat || "").trim();
  const cleanPrimaryStat = /^(0|0\.0+|none|null|n\/a|-)$/i.test(rawPrimaryStat)
    ? ""
    : rawPrimaryStat;
  const sectionCode = String(sceneIdx + 1).padStart(2, "0");
  const catClean = category === "VISA_LAW" ? "VISA & LAW" : String(category || "AUSTRALIA");
  const floatY = Math.sin(frame * 0.08) * 12;

  const renderMediaOrCutout = (boxW: number, boxH: number, rounded = 22) => {
    const canUseBroll = usesMedia && Boolean(brollFile);
    const canUsePhoto = usesMedia && Boolean(newsPhotoFile);
    const kbScale = interpolate(frame, [0, Math.max(30, durationInFrames)], [1.02, 1.13], {
      extrapolateRight: "clamp",
    });

    if (canUseBroll) {
      return (
        <div
          style={{
            width: boxW,
            height: boxH,
            borderRadius: rounded,
            overflow: "hidden",
            boxShadow: isDark
              ? "0 24px 54px rgba(0,0,0,0.75), 0 0 38px rgba(227,28,36,0.22)"
              : "0 20px 44px rgba(18,18,22,0.20)",
          }}
        >
          <Loop durationInFrames={Math.round(fps * 8)}>
            <OffthreadVideo
              src={staticFile(brollFile!)}
              muted
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                transform: `scale(${kbScale.toFixed(3)})`,
              }}
            />
          </Loop>
        </div>
      );
    }
    if (canUsePhoto) {
      return (
        <div
          style={{
            width: boxW,
            height: boxH,
            borderRadius: rounded,
            overflow: "hidden",
            boxShadow: isDark
              ? "0 24px 54px rgba(0,0,0,0.75), 0 0 38px rgba(227,28,36,0.22)"
              : "0 20px 44px rgba(18,18,22,0.20)",
          }}
        >
          <Img
            src={staticFile(newsPhotoFile!)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `scale(${kbScale.toFixed(3)})`,
            }}
          />
        </div>
      );
    }
    return (
      <CutoutPropImage
        cutout={cutout}
        width={Math.min(boxW * 0.9, 640)}
        dark={isDark}
        glowColor={isDark ? "rgba(255,36,44,0.28)" : undefined}
        rotateDeg={Math.sin(frame * 0.05) * 1.8}
      />
    );
  };

  let body: React.ReactNode = null;

  switch (archetype) {
    // 1. Sequence-02 0:00 Homage: Left 3D Hero Prop + AE Grid Box + Barcode + Blue Butterfly
    case "hero_left_cutout": {
      const dimAmt = beatIdx >= 1 ? 0.22 : 0;
      const slideX = interpolate(enter, [0, 1], [-220, -65]);
      const bfProgress = frame / Math.max(1, durationInFrames);
      const bx = interpolate(bfProgress, [0, 1], [750, 875]) + Math.sin(frame * 0.12) * 24;
      const by = interpolate(bfProgress, [0, 1], [965, 760]) + Math.cos(frame * 0.15) * 18;

      body = (
        <AbsoluteFill>
          <EditorialCreamBackdrop showGrid dimAmount={dimAmt} />
          <BarcodeStamp top={215} left={675} />
          <AESelectionBox left={325} top={560} width={635} height={530} accentRed={beatIdx >= 1} />

          <div
            style={{
              position: "absolute",
              left: slideX,
              top: 710 + floatY,
              zIndex: 12,
              pointerEvents: "none",
            }}
          >
            <CutoutPropImage
              cutout={cutout}
              width={520}
              dark={false}
              rotateDeg={-8 + Math.sin(frame * 0.06) * 2.4}
            />
          </div>

          <KineticWordBlock
            beat={activeBeat}
            centerY={825}
            dark={false}
            baseSize={88}
            maxWidth={595}
            anchorX={642}
          />
          <BlueUlyssesButterfly x={bx} y={by} frame={frame} />
          <EditorialHDStamp top={1595} label={`OZ UNPACKED • ${catClean}`} />
        </AbsoluteFill>
      );
      break;
    }

    // 2. Sequence-02 0:02 Homage: Halftone Dotted Suit Figure + Glowing White Speech-Head Circle
    case "halftone_hook": {
      const headBeat = beats[0] || activeBeat;
      const bannerBeat = beats.length > 1 ? beats[1] : null;
      const showBanner = bannerBeat && currentMs >= bannerBeat.startMs - 55;
      const banPop = showBanner
        ? spring({
            frame: Math.max(0, frame - Math.floor((bannerBeat!.startMs / 1000) * fps)),
            fps,
            config: { damping: 13, stiffness: 220 },
          })
        : 0;

      body = (
        <AbsoluteFill>
          <PitchBlackNeonBackdrop glowY="34%" glowOpacity={0.22} />

          {/* Halftone Dotted Blazer Torso */}
          <svg
            width="920"
            height="920"
            viewBox="-460 -390 920 920"
            style={{
              position: "absolute",
              left: 80,
              top: 935,
              transform: `scale(${(0.92 + 0.08 * enter).toFixed(3)})`,
            }}
          >
            <defs>
              <pattern id="halftoneSuitDots" width="22" height="22" patternUnits="userSpaceOnUse">
                <circle cx="11" cy="11" r="3.6" fill="rgba(255,255,255,0.84)" />
              </pattern>
              <clipPath id="suitClip">
                <path d="M -145 -370 L 145 -370 Q 360 -330 410 -80 L 440 220 Q 430 310 320 310 L 290 480 L -290 480 L -320 310 Q -430 310 -440 220 L -410 -80 Q -360 -330 -145 -370 Z" />
              </clipPath>
            </defs>
            <g clipPath="url(#suitClip)">
              <rect x="-450" y="-380" width="900" height="880" fill="#0D0D10" />
              <rect x="-450" y="-380" width="900" height="880" fill="url(#halftoneSuitDots)" />
              <polygon points="-115,-370 115,-370 0,-55" fill="#FFFFFF" />
              <polygon points="-26,-355 26,-355 38,-110 0,-45 -38,-110" fill="#121216" />
              <path d="M -380 110 Q 0 20 360 175" stroke="#050507" strokeWidth="15" fill="none" />
              <path d="M 380 95 Q 0 185 -350 240" stroke="#050507" strokeWidth="15" fill="none" />
            </g>
          </svg>

          {/* Glowing White Circular Speech-Head */}
          <div
            style={{
              position: "absolute",
              left: 540 - 285,
              top: 615 - 285,
              width: 570,
              height: 570,
              borderRadius: "50%",
              background: "#FBFBF9",
              boxShadow: "0 0 64px rgba(255,255,255,0.42)",
              transform: `scale(${(0.86 + 0.14 * enter).toFixed(3)})`,
            }}
          />
          <KineticWordBlock
            beat={headBeat}
            centerY={618}
            dark={false}
            baseSize={82}
            maxWidth={465}
          />

          {showBanner && (
            <>
              <div
                style={{
                  position: "absolute",
                  left: 130,
                  top: 1385,
                  width: 820,
                  height: 195,
                  borderRadius: 30,
                  background: "rgba(8, 8, 12, 0.94)",
                  border: "2.5px solid rgba(255, 36, 44, 0.62)",
                  boxShadow: "0 20px 48px rgba(0,0,0,0.88), 0 0 32px rgba(255,36,44,0.22)",
                  transform: `scale(${(0.9 + 0.1 * banPop).toFixed(3)})`,
                  opacity: banPop,
                  zIndex: 20,
                }}
              />
              <KineticWordBlock
                beat={bannerBeat}
                centerY={1482}
                dark
                baseSize={78}
                maxWidth={745}
              />
            </>
          )}
        </AbsoluteFill>
      );
      break;
    }

    // 3. Sequence-02 0:03-0:04 Homage: Pure Dark Crimson Neon Optical Bloom + Radar Ring
    case "neon_kinetic_radar": {
      const ringScale = interpolate(frame, [0, Math.max(30, durationInFrames)], [0.92, 1.14]);
      body = (
        <AbsoluteFill>
          <PitchBlackNeonBackdrop glowY="48%" glowOpacity={0.25} />
          <SectionTagPill top={205} code={sectionCode} label={catClean} dark />
          <div
            style={{
              position: "absolute",
              left: 540 - 360,
              top: 910 - 360,
              width: 720,
              height: 720,
              borderRadius: "50%",
              border: "2px dashed rgba(255, 36, 44, 0.18)",
              transform: `scale(${ringScale.toFixed(3)}) rotate(${(frame * 0.25).toFixed(1)}deg)`,
            }}
          />
          {cleanPrimaryStat && (
            <div
              style={{
                position: "absolute",
                top: 345,
                left: 0,
                right: 0,
                textAlign: "center",
                fontFamily: FONT_DISPLAY,
                fontWeight: 800,
                fontSize: 42,
                letterSpacing: "-0.02em",
                color: "rgba(255,255,255,0.62)",
              }}
            >
              KEY FIGURE: <span style={{ color: NEON_RED }}>{cleanPrimaryStat}</span>
            </div>
          )}
          <KineticWordBlock beat={activeBeat} centerY={920} dark baseSize={104} maxWidth={860} />
        </AbsoluteFill>
      );
      break;
    }

    // 4. Sequence-02 0:05 Homage: Curved Grey S-Path Ribbon + AE Bounding Box + Big Stat
    case "curved_path_stat": {
      const pathDraw = interpolate(frame, [0, 22], [0, 1], { extrapolateRight: "clamp" });
      body = (
        <AbsoluteFill>
          <EditorialCreamBackdrop showGrid={false} />
          <CurvedSPathRibbon progress={pathDraw} />
          <EditorialHDStamp top={220} label={`${sectionCode} • ${catClean} DATA`} />
          <AESelectionBox left={125} top={580} width={830} height={620} accentRed />

          {cleanPrimaryStat && (
            <div
              style={{
                position: "absolute",
                top: 420,
                left: 0,
                right: 0,
                display: "flex",
                justifyContent: "center",
              }}
            >
              <div
                style={{
                  padding: "14px 36px",
                  borderRadius: 999,
                  background: RED,
                  color: "#FFFFFF",
                  fontFamily: FONT_DISPLAY,
                  fontWeight: 800,
                  fontSize: 48,
                  letterSpacing: "-0.03em",
                  boxShadow: "0 14px 32px rgba(227, 28, 36, 0.28)",
                  transform: `scale(${(0.85 + 0.15 * enter).toFixed(3)})`,
                }}
              >
                {cleanPrimaryStat}
              </div>
            </div>
          )}

          <KineticWordBlock beat={activeBeat} centerY={890} dark={false} baseSize={94} maxWidth={780} />
        </AbsoluteFill>
      );
      break;
    }

    // 5. Sequence-02 0:06 Homage: Dark 3D Perspective Wireframe Box + Real Media or 3D Cutout
    case "dark_wireframe_stage": {
      const topHeadline = osd.headline || catClean;
      body = (
        <AbsoluteFill>
          <PitchBlackNeonBackdrop glowY="50%" glowOpacity={0.24} />
          <SectionTagPill top={195} code={sectionCode} label={catClean} dark />

          <div
            style={{
              position: "absolute",
              top: 300,
              left: 90,
              right: 90,
              textAlign: "center",
              fontFamily: FONT_DISPLAY,
              fontWeight: 800,
              fontSize: 54,
              lineHeight: 1.08,
              letterSpacing: "-0.035em",
              color: "#FFFFFF",
            }}
          >
            {topHeadline}
          </div>

          <AESelectionBox left={160} top={555} width={760} height={510} dark perspective3D />
          <div
            style={{
              position: "absolute",
              left: 160,
              top: 555 + floatY,
              width: 760,
              height: 510,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transform: `scale(${(0.88 + 0.12 * enter).toFixed(3)})`,
            }}
          >
            {renderMediaOrCutout(700, 450, 22)}
          </div>

          <KineticWordBlock beat={activeBeat} centerY={1355} dark baseSize={80} maxWidth={850} />
        </AbsoluteFill>
      );
      break;
    }

    // 6. Sequence-02 0:08 Homage: Slate Card Pinned with Glossy 3D Red Pushpin over Curved Path
    case "pinned_checklist": {
      const checkItems: StoryboardDataItem[] =
        osd.items && osd.items.length >= 2
          ? osd.items.slice(0, 3)
          : [
              { label: osd.headline || "Key Shift", value: osd.primary_stat || "", numeric: 0, highlight: true },
              { label: keyTakeaway || osd.subtitle || "Direct household impact", value: "", numeric: 0, highlight: false },
            ];
      const tiltDeg = Math.sin(frame * 0.12) * Math.exp(-frame * 0.045) * 3.2;

      body = (
        <AbsoluteFill>
          <EditorialCreamBackdrop showGrid={false} />
          <CurvedSPathRibbon progress={1} />
          <SectionTagPill top={190} code={sectionCode} label={catClean} dark={false} />

          <div
            style={{
              position: "absolute",
              left: 165,
              top: 340,
              width: 750,
              height: 775,
              borderRadius: 14,
              background: "#8C8C8C",
              boxShadow: "14px 26px 46px rgba(0,0,0,0.26)",
              padding: "56px 52px 36px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              transform: `rotate(${tiltDeg.toFixed(2)}deg) scale(${(0.92 + 0.08 * enter).toFixed(3)})`,
              transformOrigin: "50% 0%",
            }}
          >
            <GlossyRedPushPin />
            <div
              style={{
                fontFamily: FONT_DISPLAY,
                fontWeight: 800,
                fontSize: 54,
                letterSpacing: "-0.035em",
                color: "#FFFFFF",
                textAlign: "center",
                paddingBottom: 18,
                borderBottom: "7px solid #FFFFFF",
                width: "100%",
                marginBottom: 30,
              }}
            >
              {cleanPrimaryStat || catClean}
            </div>

            <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 22 }}>
              {checkItems.map((it, idx) => {
                const rowPop = spring({
                  frame: Math.max(0, frame - 6 - idx * 12),
                  fps,
                  config: { damping: 14, stiffness: 210 },
                });
                const cleanVal = /^(0|0\.0+|none|null|n\/a|-)$/i.test(String(it.value || "").trim())
                  ? ""
                  : String(it.value || "").trim();
                const fullRow = cleanVal && cleanVal.length <= 16 ? `${it.label}: ${cleanVal}` : it.label;
                const rowText = fullRow.split(/\s+/).slice(0, 6).join(" ");
                return (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 18,
                      opacity: rowPop,
                      transform: `translate3d(0, ${((1 - rowPop) * 18).toFixed(1)}px, 0)`,
                    }}
                  >
                    <div
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: "50%",
                        background: "#141416",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                        <path
                          d="M5 12.5l4.5 4.5L19 7.5"
                          stroke="#FFFFFF"
                          strokeWidth="3.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </div>
                    <span
                      style={{
                        fontFamily: FONT_DISPLAY,
                        fontWeight: 700,
                        fontSize: 36,
                        lineHeight: 1.15,
                        color: "#F8F8F8",
                      }}
                    >
                      {rowText}
                    </span>
                  </div>
                );
              })}
            </div>

            <div style={{ marginTop: "auto", paddingTop: 12 }}>
              <CutoutPropImage cutout={cutout} width={330} dark />
            </div>
          </div>

          <KineticWordBlock beat={activeBeat} centerY={1375} dark={false} baseSize={76} maxWidth={850} />
        </AbsoluteFill>
      );
      break;
    }

    // 7. Coral Circle Wipe -> Warm Editorial Cream 3D Showcase
    case "coral_circle_wipe": {
      const wipeR = interpolate(frame, [0, 15], [8, 130], { extrapolateRight: "clamp" });
      body = (
        <AbsoluteFill style={{ backgroundColor: "#FBD5CE" }}>
          <AbsoluteFill style={{ clipPath: `circle(${wipeR.toFixed(1)}% at 50% 50%)` }}>
            <EditorialCreamBackdrop showGrid />
            <SectionTagPill top={195} code={sectionCode} label={catClean} dark={false} />
            <AESelectionBox left={150} top={430} width={780} height={500} accentRed />
            <div
              style={{
                position: "absolute",
                left: 150,
                top: 430 + floatY,
                width: 780,
                height: 500,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <CutoutPropImage
                cutout={cutout}
                width={560}
                dark={false}
                glowColor="rgba(227,58,28,0.28)"
              />
            </div>
            <KineticWordBlock beat={activeBeat} centerY={1255} dark={false} baseSize={86} maxWidth={850} />
            <BarcodeStamp top={1565} left={735} />
          </AbsoluteFill>
        </AbsoluteFill>
      );
      break;
    }

    // 8. Masking-Taped Polaroid Collage Frame (Real Article Photo / B-Roll or 3D Cutout)
    case "taped_polaroid": {
      body = (
        <AbsoluteFill>
          <EditorialCreamBackdrop showGrid />
          <EditorialHDStamp top={195} label={`${sectionCode} • OZ UNPACKED REPORT`} />

          <div
            style={{
              position: "absolute",
              left: 155,
              top: 380,
              width: 770,
              height: 560,
              borderRadius: 20,
              background: "#FFFFFF",
              padding: 22,
              boxShadow: "0 22px 46px rgba(18,18,22,0.16)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transform: `rotate(-2.1deg) scale(${(0.9 + 0.1 * enter).toFixed(3)})`,
            }}
          >
            {renderMediaOrCutout(726, 516, 14)}
          </div>
          <MaskingTapeStrip left={130} top={366} angleDeg={-28} />
          <MaskingTapeStrip left={780} top={906} angleDeg={-22} />

          <KineticWordBlock beat={activeBeat} centerY={1285} dark={false} baseSize={84} maxWidth={850} />
        </AbsoluteFill>
      );
      break;
    }

    // 9. Sequence-02 0:13 Homage: Dark Glassmorphic @OzUnpacked YouTube Shorts + Facebook Reels Card
    case "oz_channel_card": {
      const cardRows: StoryboardDataItem[] =
        osd.items && osd.items.length >= 2
          ? osd.items.slice(0, 2)
          : [
              {
                label: osd.headline || "KEY UPDATE",
                value: osd.primary_stat || "",
                subtext: osd.subtitle || keyTakeaway || "What this means across Australia",
                numeric: 0,
                highlight: true,
              },
              {
                label: "BOTTOM LINE",
                value: "",
                subtext: keyTakeaway || osd.subtitle || "Daily unpacked Australian stories",
                numeric: 0,
                highlight: false,
              },
            ];

      body = (
        <AbsoluteFill>
          <PitchBlackNeonBackdrop glowY="46%" glowOpacity={0.2} />

          <div
            style={{
              position: "absolute",
              left: 95,
              top: 250,
              width: 890,
              height: 820,
              borderRadius: 44,
              background: "linear-gradient(145deg, rgba(32,34,42,0.95), rgba(14,15,20,0.98))",
              border: "2.5px solid rgba(255,255,255,0.16)",
              boxShadow: "0 30px 70px rgba(0,0,0,0.92)",
              padding: "46px 50px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              transform: `scale(${(0.92 + 0.08 * enter).toFixed(3)})`,
            }}
          >
            {/* Top Bar: @OzUnpacked + Verified + SHORTS / REELS Badges */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span
                  style={{
                    fontFamily: FONT_DISPLAY,
                    fontWeight: 800,
                    fontSize: 38,
                    color: "#FFFFFF",
                  }}
                >
                  @OzUnpacked
                </span>
                <div
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: "50%",
                    background: FB_BLUE,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
                    <path d="M5 13l4 4L19 7" stroke="#FFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <YouTubeSubscribePill label="SHORTS" compact />
                <FacebookFollowPill label="REELS" compact />
              </div>
            </div>

            {/* Avatar + Channel Bio & Stats */}
            <div style={{ display: "flex", alignItems: "center", gap: 34 }}>
              <div
                style={{
                  width: 146,
                  height: 146,
                  borderRadius: "50%",
                  background: "#101116",
                  border: `6px solid ${NEON_RED}`,
                  boxShadow: "0 0 28px rgba(255,36,44,0.35)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontFamily: FONT_DISPLAY,
                  fontWeight: 900,
                  fontSize: 48,
                  color: "#FFFFFF",
                  flexShrink: 0,
                }}
              >
                OZ
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ fontFamily: FONT_DISPLAY, fontWeight: 800, fontSize: 34, color: "#FFF" }}>
                  Oz Unpacked • Australia News
                </div>
                <div style={{ display: "flex", gap: 36 }}>
                  {[
                    ["DAILY", "briefings"],
                    [catClean, "focus"],
                    ["100%", "unpacked"],
                  ].map(([n, l], idx) => (
                    <div key={idx} style={{ display: "flex", flexDirection: "column" }}>
                      <span style={{ fontFamily: FONT_DISPLAY, fontWeight: 800, fontSize: 28, color: "#FFF" }}>
                        {n}
                      </span>
                      <span style={{ fontFamily: FONT_DISPLAY, fontWeight: 600, fontSize: 21, color: "rgba(255,255,255,0.62)" }}>
                        {l}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Two Dynamic Highlight Rows */}
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              {cardRows.map((r, idx) => {
                const isHot = beatIdx === idx || (idx === cardRows.length - 1 && beatIdx >= idx);
                return (
                  <div
                    key={idx}
                    style={{
                      padding: "24px 30px",
                      borderRadius: 24,
                      background: isHot ? "rgba(227, 28, 36, 0.22)" : "rgba(255,255,255,0.05)",
                      border: isHot ? `2.5px solid ${NEON_RED}` : "1.5px solid rgba(255,255,255,0.12)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                      <span
                        style={{
                          fontFamily: FONT_MONO,
                          fontWeight: 800,
                          fontSize: 26,
                          color: isHot ? NEON_RED : "rgba(255,255,255,0.5)",
                        }}
                      >
                        0{idx + 1}
                      </span>
                      <span
                        style={{
                          fontFamily: FONT_DISPLAY,
                          fontWeight: 800,
                          fontSize: 33,
                          color: "#FFFFFF",
                        }}
                      >
                        {r.label.toUpperCase()} {r.value ? `• ${r.value}` : ""}
                      </span>
                    </div>
                    {r.subtext && (
                      <span
                        style={{
                          fontFamily: FONT_DISPLAY,
                          fontWeight: 600,
                          fontSize: 24,
                          color: "rgba(255,255,255,0.76)",
                        }}
                      >
                        {r.subtext}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <KineticWordBlock beat={activeBeat} centerY={1345} dark baseSize={78} maxWidth={860} />
        </AbsoluteFill>
      );
      break;
    }

    // 10. Rapid-Fire Dark Neon Stack Cards
    case "dark_trifecta_stack": {
      const stackItems: StoryboardDataItem[] =
        osd.items && osd.items.length >= 2
          ? osd.items.slice(0, 3)
          : [
              { label: osd.headline || "Key Fact", value: osd.primary_stat || "Update", numeric: 0, highlight: true },
              { label: osd.subtitle || keyTakeaway || "Direct Australian impact", value: "AUS", numeric: 0, highlight: false },
            ];

      body = (
        <AbsoluteFill>
          <PitchBlackNeonBackdrop glowY="44%" glowOpacity={0.24} />
          <EditorialHDStamp top={195} label={`${sectionCode} • KEY BREAKDOWN`} dark />

          <div
            style={{
              position: "absolute",
              top: 310,
              left: 110,
              width: 860,
              display: "flex",
              flexDirection: "column",
              gap: 26,
            }}
          >
            {stackItems.map((it, idx) => {
              const cardPop = spring({
                frame: Math.max(0, frame - idx * 14),
                fps,
                config: { damping: 13, stiffness: 210 },
              });
              const isHot = it.highlight || idx === stackItems.length - 1;
              return (
                <div
                  key={idx}
                  style={{
                    padding: "28px 34px",
                    borderRadius: 30,
                    background: isHot ? "rgba(28, 12, 16, 0.95)" : "rgba(18, 19, 24, 0.92)",
                    border: isHot ? `2.8px solid ${NEON_RED}` : "1.5px solid rgba(255,255,255,0.16)",
                    boxShadow: isHot ? "0 0 40px rgba(255,36,44,0.34)" : "0 16px 34px rgba(0,0,0,0.6)",
                    display: "flex",
                    alignItems: "center",
                    gap: 28,
                    opacity: cardPop,
                    transform: `scale(${(0.9 + 0.1 * cardPop).toFixed(3)})`,
                  }}
                >
                  <div
                    style={{
                      width: 96,
                      height: 108,
                      borderRadius: 20,
                      background: isHot ? NEON_RED : "rgba(255,255,255,0.12)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontFamily: FONT_DISPLAY,
                      fontWeight: 900,
                      fontSize: 44,
                      color: "#FFFFFF",
                      flexShrink: 0,
                    }}
                  >
                    0{idx + 1}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>
                    <span
                      style={{
                        fontFamily: FONT_DISPLAY,
                        fontWeight: 800,
                        fontSize: 40,
                        lineHeight: 1.1,
                        color: "#FFFFFF",
                      }}
                    >
                      {it.label}
                    </span>
                    {(it.value || it.subtext) && (
                      <span
                        style={{
                          fontFamily: FONT_DISPLAY,
                          fontWeight: 700,
                          fontSize: 28,
                          color: isHot ? "#FF6E74" : "rgba(255,255,255,0.7)",
                        }}
                      >
                        {it.value} {it.subtext ? `• ${it.subtext}` : ""}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <KineticWordBlock beat={activeBeat} centerY={1380} dark baseSize={76} maxWidth={860} />
        </AbsoluteFill>
      );
      break;
    }

    // 11. Sequence-02 0:10-0:12 Homage: Rose Circle -> Crisp White Camera Flash -> Pure Minimalist Cream
    case "rose_flash_manifesto": {
      const hasSecondBeat = beats.length > 1;
      const flashMs = hasSecondBeat ? beats[1].startMs : (durationInFrames / fps) * 520;
      const isPostFlash = currentMs >= flashMs - 40;
      const flashFrame = Math.floor((flashMs / 1000) * fps);
      const flashAlpha = isPostFlash
        ? Math.max(0, 1 - (frame - flashFrame + 1) / 8)
        : 0;

      body = isPostFlash ? (
        <AbsoluteFill>
          <EditorialCreamBackdrop showGrid={false} />
          <KineticWordBlock
            beat={hasSecondBeat ? beats[Math.min(beats.length - 1, Math.max(1, beatIdx))] : activeBeat}
            centerY={920}
            dark={false}
            baseSize={106}
            maxWidth={860}
          />
          {flashAlpha > 0 && (
            <AbsoluteFill style={{ backgroundColor: `rgba(255,255,255,${(flashAlpha * 0.96).toFixed(3)})`, zIndex: 50 }} />
          )}
        </AbsoluteFill>
      ) : (
        <AbsoluteFill style={{ backgroundColor: "#FCE1DB" }}>
          <div
            style={{
              position: "absolute",
              left: 540 - 580,
              top: 960 - 580,
              width: 1160,
              height: 1160,
              borderRadius: "50%",
              border: "28px solid #F38375",
            }}
          />
          <KineticWordBlock beat={beats[0] || activeBeat} centerY={930} dark={false} baseSize={88} maxWidth={820} />
        </AbsoluteFill>
      );
      break;
    }

    // 12. Sequence-02 0:15 Homage: Editorial Cream + Taped Bottom 3D Prop
    case "taped_bottom_prop": {
      const propY = interpolate(enter, [0, 1], [1680, 1270]);
      body = (
        <AbsoluteFill>
          <EditorialCreamBackdrop showGrid={false} />
          <EditorialHDStamp top={255} label="OZ UNPACKED • KEY TAKEAWAY" />
          <KineticWordBlock beat={activeBeat} centerY={740} dark={false} baseSize={94} maxWidth={850} />
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: propY + floatY * 0.6,
              display: "flex",
              justifyContent: "center",
            }}
          >
            <CutoutPropImage cutout={cutout} width={560} dark={false} rotateDeg={-8} />
          </div>
          <MaskingTapeStrip left={230} top={propY + 210} width={190} height={50} angleDeg={-30} />
        </AbsoluteFill>
      );
      break;
    }

    // 13. Final Scene: Dark Neon Follow/Subscribe Outro + Story Poll in Safe Zone
    case "dark_subscribe_outro":
    default: {
      const poll = osd.cta_poll || ctaPollFallback;
      const pulse = 1 + Math.sin(frame * 0.24) * 0.025;
      body = (
        <AbsoluteFill>
          <PitchBlackNeonBackdrop glowY="42%" glowOpacity={0.25} />

          <KineticWordBlock beat={activeBeat} centerY={650} dark baseSize={94} maxWidth={860} />

          {/* Optional Story-Specific A/B Debate Poll Chips */}
          {poll && poll.option_a && poll.option_b && (
            <div
              style={{
                position: "absolute",
                top: 935,
                left: 90,
                width: 900,
                display: "flex",
                justifyContent: "center",
                gap: 20,
                transform: `scale(${(0.9 + 0.1 * enter).toFixed(3)})`,
              }}
            >
              {([
                ["A", poll.option_a, true],
                ["B", poll.option_b, false],
              ] as Array<[string, string, boolean]>).map(([letter, text, hot], idx) => (
                <div
                  key={idx}
                  style={{
                    padding: "16px 28px",
                    borderRadius: 999,
                    background: hot ? "rgba(227,28,36,0.20)" : "rgba(255,255,255,0.07)",
                    border: hot ? `2px solid ${NEON_RED}` : "1.5px solid rgba(255,255,255,0.2)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 12,
                  }}
                >
                  <span
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: "50%",
                      background: hot ? NEON_RED : "rgba(255,255,255,0.18)",
                      color: "#FFF",
                      fontFamily: FONT_DISPLAY,
                      fontWeight: 800,
                      fontSize: 18,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {letter as string}
                  </span>
                  <span
                    style={{
                      fontFamily: FONT_DISPLAY,
                      fontWeight: 700,
                      fontSize: 25,
                      color: "#FFFFFF",
                    }}
                  >
                    {text as string}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Dual YouTube Shorts SUBSCRIBE + Facebook Reels FOLLOW Safe-Zone Card */}
          <div
            style={{
              position: "absolute",
              left: 150,
              top: 1090,
              width: 780,
              borderRadius: 34,
              background: "rgba(20, 22, 28, 0.94)",
              border: "2px solid rgba(255,255,255,0.16)",
              boxShadow: "0 24px 56px rgba(0,0,0,0.85)",
              padding: "32px 36px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 22,
              transform: `scale(${(0.88 + 0.12 * enter).toFixed(3)})`,
            }}
          >
            <div
              style={{
                fontFamily: FONT_DISPLAY,
                fontWeight: 800,
                fontSize: 30,
                color: "#FFFFFF",
                letterSpacing: "-0.01em",
              }}
            >
              Oz Unpacked • <span style={{ color: "rgba(255,255,255,0.68)" }}>@OzUnpacked</span>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 24,
                transform: `scale(${pulse.toFixed(3)})`,
              }}
            >
              <YouTubeSubscribePill label="SUBSCRIBE" />
              <FacebookFollowPill label="FOLLOW" />
            </div>
          </div>
        </AbsoluteFill>
      );
      break;
    }
  }

  return (
    <AbsoluteFill style={{ overflow: "hidden", backgroundColor: isDark ? DARK_BG : CREAM_BG }}>
      {scene.audioFile && <Audio src={staticFile(scene.audioFile)} volume={1.0} />}
      <AbsoluteFill style={{ transform: `scale(${cutZoom.toFixed(4)})` }}>{body}</AbsoluteFill>
    </AbsoluteFill>
  );
};

// ============================================================================
// TOP-LEVEL SEQUENCE-02 EDITORIAL STORYBOARD COMPOSITION FOR OZ UNPACKED REELS
// ============================================================================

export const SequenceEditorialComposition: React.FC<SequenceEditorialProps> = ({
  scenes,
  category,
  ctaQuestion,
  ctaPoll,
  keyTakeaway,
  newsPhotoFile,
  brollFile,
  visualMode,
  bgmFile,
  bgmPreDucked,
  sfxFiles,
  fallbackAudioFile,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const safeScenes = scenes || [];
  const sceneDurations = safeScenes.map((s) =>
    Math.max(75, Number(s.durationInFrames) || Math.ceil((Number(s.duration_sec) || 6) * fps))
  );

  const sceneStarts = useMemo(() => {
    const starts: number[] = [];
    let cursor = 0;
    for (let i = 0; i < sceneDurations.length; i++) {
      starts.push(cursor);
      cursor +=
        sceneDurations[i] -
        (i < sceneDurations.length - 1 ? STORYBOARD_TRANSITION_FRAMES : 0);
    }
    return starts;
  }, [sceneDurations]);

  let activeIdx = 0;
  for (let i = 0; i < sceneStarts.length; i++) {
    if (frame >= sceneStarts[i]) activeIdx = i;
  }

  const hasRealMedia =
    visualMode !== "editorial_typographic" &&
    (Boolean(newsPhotoFile) || Boolean(brollFile));

  const cutouts = useMemo(
    () => assignSceneCutouts(safeScenes, category),
    [safeScenes, category]
  );
  const archetypes = useMemo(
    () => assignSceneArchetypes(safeScenes, hasRealMedia),
    [safeScenes, hasRealMedia]
  );

  const activeIsDark = archetypes[activeIdx]?.isDark ?? true;

  const speechSegments = useMemo(() => {
    const raw: Array<{ start: number; end: number }> = [];
    for (let i = 0; i < safeScenes.length; i++) {
      const baseSec = (sceneStarts[i] || 0) / fps;
      for (const w of normalizeSceneWordTimings(safeScenes[i], fps)) {
        raw.push({
          start: Math.max(0, baseSec + w.startSec),
          end: Math.max(baseSec + w.startSec + 0.08, baseSec + w.endSec),
        });
      }
    }
    raw.sort((a, b) => a.start - b.start);
    const merged: Array<{ start: number; end: number }> = [];
    for (const seg of raw) {
      if (merged.length > 0 && seg.start - merged[merged.length - 1].end <= 0.45) {
        merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, seg.end);
      } else {
        merged.push({ ...seg });
      }
    }
    return merged;
  }, [safeScenes, sceneStarts, fps]);

  const progressPct = Math.min(100, Math.max(0, (frame / Math.max(1, durationInFrames - 1)) * 100));
  const catDisplay =
    category === "VISA_LAW" ? "VISA & LAW" : String(category || "AUSTRALIA").toUpperCase();

  return (
    <AbsoluteFill style={{ backgroundColor: DARK_BG }}>
      {fallbackAudioFile && !safeScenes.some((s) => s.audioFile) && (
        <Audio src={staticFile(fallbackAudioFile)} volume={1.0} />
      )}

      {/* Voice-Reactive Ambient Editorial Pulse Bed */}
      {bgmFile && (
        <Audio
          src={staticFile(bgmFile)}
          volume={(f) => {
            const fadeIn = interpolate(f, [0, 15], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });
            const fadeOut = interpolate(
              f,
              [Math.max(0, durationInFrames - 18), durationInFrames],
              [1, 0],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
            );
            if (bgmPreDucked) {
              return 0.11 * fadeIn * fadeOut;
            }
            const tSec = f / fps;
            const duckVol = 0.04;
            const idleVol = 0.12;
            let duckDepth = speechSegments.length === 0 ? 1 : 0;
            const attack = 0.18;
            const release = 0.36;
            for (const seg of speechSegments) {
              if (tSec >= seg.start && tSec <= seg.end) {
                duckDepth = 1;
                break;
              }
              if (tSec >= seg.start - attack && tSec < seg.start) {
                const u = (tSec - (seg.start - attack)) / attack;
                duckDepth = Math.max(duckDepth, u * u * (3 - 2 * u));
              } else if (tSec > seg.end && tSec <= seg.end + release) {
                const u = 1 - (tSec - seg.end) / release;
                duckDepth = Math.max(duckDepth, u * u * (3 - 2 * u));
              }
            }
            return (idleVol - (idleVol - duckVol) * duckDepth) * fadeIn * fadeOut;
          }}
        />
      )}

      {/* Frame-Synced Scene Transition Whooshes & Semantic Beat SFX */}
      <SceneTransitionSfxLayer
        scenes={safeScenes}
        sceneStarts={sceneStarts}
        transitionFrames={STORYBOARD_TRANSITION_FRAMES}
        sfxFiles={sfxFiles}
        gainScale={1.05}
      />

      {/* High-Contrast Editorial Cream <-> Pitch-Black Crimson Neon Scenes */}
      <TransitionSeries>
        {safeScenes.map((scene, idx) => {
          const info = archetypes[idx] || {
            archetype: "neon_kinetic_radar" as EditorialArchetype,
            isDark: true,
            usesMedia: false,
          };
          return (
            <React.Fragment key={`oz-ed-scene-${idx}`}>
              {idx > 0 && (
                <TransitionSeries.Transition
                  presentation={resolveTransitionPresentation(scene.transition_in, idx)}
                  timing={linearTiming({ durationInFrames: STORYBOARD_TRANSITION_FRAMES })}
                />
              )}
              <TransitionSeries.Sequence durationInFrames={sceneDurations[idx]}>
                <EditorialSceneStage
                  scene={scene}
                  sceneIdx={idx}
                  category={category}
                  cutout={cutouts[idx] || "lightbulb"}
                  archetype={info.archetype}
                  isDark={info.isDark}
                  usesMedia={info.usesMedia}
                  newsPhotoFile={newsPhotoFile}
                  brollFile={brollFile}
                  ctaQuestionFallback={ctaQuestion}
                  ctaPollFallback={ctaPoll}
                  keyTakeaway={keyTakeaway}
                />
              </TransitionSeries.Sequence>
            </React.Fragment>
          );
        })}
      </TransitionSeries>

      {/* Minimalist Top Oz Unpacked Editorial Brand Bar (Inside YT Shorts & FB Reels Top Safe Margin) */}
      <div
        style={{
          position: "absolute",
          top: 64,
          left: 84,
          right: 84,
          zIndex: 60,
          pointerEvents: "none",
        }}
      >
        {/* Thin Crimson Progress Line */}
        <div
          style={{
            width: "100%",
            height: 4,
            borderRadius: 999,
            background: activeIsDark ? "rgba(255,255,255,0.12)" : "rgba(18,18,20,0.10)",
            marginBottom: 16,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${progressPct.toFixed(2)}%`,
              height: "100%",
              background: RED,
            }}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div
              style={{
                padding: "5px 12px",
                borderRadius: 8,
                background: RED,
                color: "#FFFFFF",
                fontFamily: FONT_DISPLAY,
                fontWeight: 900,
                fontSize: 18,
                letterSpacing: "0.04em",
              }}
            >
              OZ
            </div>
            <span
              style={{
                fontFamily: FONT_DISPLAY,
                fontWeight: 800,
                fontSize: 20,
                letterSpacing: "0.06em",
                color: activeIsDark ? "rgba(255,255,255,0.82)" : "rgba(18,18,20,0.82)",
              }}
            >
              OZ UNPACKED
            </span>
          </div>

          <span
            style={{
              fontFamily: FONT_MONO,
              fontWeight: 700,
              fontSize: 17,
              letterSpacing: "0.08em",
              color: activeIsDark ? "rgba(255,255,255,0.56)" : "rgba(18,18,20,0.56)",
            }}
          >
            {catDisplay} • {String(activeIdx + 1).padStart(2, "0")}/{String(safeScenes.length).padStart(2, "0")}
          </span>
        </div>
      </div>
    </AbsoluteFill>
  );
};
