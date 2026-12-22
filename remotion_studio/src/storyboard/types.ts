import { WordTiming } from "../types";

export type BgTheme = "navy" | "alabaster";
export type AccentColorKey = "mint" | "coral" | "amber";
export type VisualModuleId =
  | "HookGate"
  | "ComparisonBars"
  | "FlippingCards"
  | "ChecklistBoosters"
  | "LeaderboardMeter"
  | "MediaKenBurns"
  | "StampOutro"
  | "LiveLineChart"
  | "AnimatedBarRace"
  | "InteractiveAusMap"
  | "PhysicsCoinGate"
  | "CardFanDeck"
  | "FloatingPropCollage"
  | "SplitTimeline";
export type SamPose =
  | "idle"
  | "surprised"
  | "idea"
  | "happy"
  | "pointing"
  | "walking_in"
  | "pointing_at_graph"
  | "surprised_jump"
  | "thinking_tilt"
  | "celebrating";
export type SfxName =
  | "whoosh"
  | "chime"
  | "coin_chime"
  | "pop"
  | "stamp"
  | "stamp_thud"
  | "data_tick"
  | "ding";
export type TransitionKind =
  | "morph_wipe"
  | "circular_iris"
  | "diagonal_slash"
  | "whip_pan"
  | "zoom_through";
export type MotionStyle =
  | "kinetic_zoom"
  | "parallax_pan"
  | "stat_counter_pop"
  | "split_reveal"
  | "headline_wipe";
export type PropFocusKind =
  | "passport_stamp"
  | "spinning_coin"
  | "ticking_clock"
  | "aeroplane"
  | "gavel";

export interface StoryboardDataItem {
  label: string;
  value: string;
  numeric: number;
  highlight: boolean;
  subtext?: string;
}

export interface CtaPoll {
  question: string;
  option_a: string;
  option_b: string;
}

export interface StoryboardOnScreenData {
  headline: string;
  subtitle?: string;
  primary_stat?: string;
  secondary_stat?: string;
  items?: StoryboardDataItem[];
  threshold_label?: string;
  threshold_value?: number;
  cta_question?: string;
  cta_poll?: CtaPoll | null;
  sam_note?: string;
  map_cities?: string[];
  prop_focus?: PropFocusKind | string;
}

export interface StoryboardScene {
  scene_index?: number;
  beat_role?: string;
  chapter_label?: string;
  narration_text?: string;
  visual_meaning_query?: string;
  target_duration_sec?: number;
  preferred_framing?: string;
  motion_style?: MotionStyle | string;
  highlight_words?: string[];
  forbidden_keywords?: string[];
  brollFile?: string;
  asset_id?: string;
  asset_source?: string;
  relevance_score?: number;
  fallback_used?: boolean;
  fallback_reason?: string;
  duration_sec: number;
  durationInFrames?: number;
  bg_theme: BgTheme;
  accent_color: AccentColorKey;
  visual_module: VisualModuleId;
  on_screen_data: StoryboardOnScreenData;
  sam_pose: SamPose;
  sfx: SfxName;
  camera_move?: string;
  transition_in?: TransitionKind | string;
  voiceover_text: string;
  audioFile?: string;
  durationSec?: number;
  word_timings?: Array<{ word: string; start_ms: number; end_ms: number }>;
  wordTimings?: WordTiming[];
}

export interface SfxFileMap {
  whoosh?: string;
  pop?: string;
  coin_chime?: string;
  chime?: string;
  stamp_thud?: string;
  stamp?: string;
  data_tick?: string;
  ding?: string;
}

export const STORYBOARD_TRANSITION_FRAMES = 8;

export const STYLE_GUIDE = {
  navy: "#0F172A",
  navyDeep: "#070D1B",
  navyCard: "#1E293B",
  alabaster: "#F8FAFC",
  alabasterCard: "#FFFFFF",
  alabasterTint: "#E2E8F0",
  mint: "#10B981",
  coral: "#F43F5E",
  amber: "#F59E0B",
  inkDark: "#0F172A",
  inkMutedLight: "#475569",
  inkMutedDark: "#94A3B8",
  white: "#FFFFFF",
  fontHeading: '"Montserrat", "Space Grotesk", Arial, sans-serif',
  fontBody: '"Inter", "Plus Jakarta Sans", Arial, sans-serif',
} as const;

export interface ScenePalette {
  isLight: boolean;
  bg: string;
  bgSubtle: string;
  cardBg: string;
  cardBorder: string;
  cardShadow: string;
  textPrimary: string;
  textSecondary: string;
  accent: string;
  accentFg: string;
  accentSoft: string;
  gridLine: string;
}

export function getScenePalette(
  bgTheme: BgTheme | string,
  accentKey: AccentColorKey | string
): ScenePalette {
  const isLight = String(bgTheme || "").toLowerCase() === "alabaster";
  const aKey = String(accentKey || "mint").toLowerCase();

  const accent =
    aKey === "coral"
      ? STYLE_GUIDE.coral
      : aKey === "amber"
      ? STYLE_GUIDE.amber
      : STYLE_GUIDE.mint;

  const accentFg = aKey === "amber" ? STYLE_GUIDE.navy : "#FFFFFF";
  const accentSoft =
    aKey === "coral"
      ? "rgba(244, 63, 94, 0.16)"
      : aKey === "amber"
      ? "rgba(245, 158, 11, 0.18)"
      : "rgba(16, 185, 129, 0.16)";

  if (isLight) {
    return {
      isLight: true,
      bg: STYLE_GUIDE.alabaster,
      bgSubtle: "#EFF4F9",
      cardBg: STYLE_GUIDE.alabasterCard,
      cardBorder: "rgba(15, 23, 42, 0.14)",
      cardShadow: "0 14px 36px rgba(15, 23, 42, 0.09)",
      textPrimary: STYLE_GUIDE.navy,
      textSecondary: STYLE_GUIDE.inkMutedLight,
      accent,
      accentFg,
      accentSoft,
      gridLine: "rgba(15, 23, 42, 0.055)",
    };
  }

  return {
    isLight: false,
    bg: STYLE_GUIDE.navy,
    bgSubtle: STYLE_GUIDE.navyDeep,
    cardBg: "rgba(30, 41, 59, 0.88)",
    cardBorder: "rgba(148, 163, 184, 0.22)",
    cardShadow: "0 18px 44px rgba(0, 0, 0, 0.48)",
    textPrimary: STYLE_GUIDE.alabaster,
    textSecondary: "#CBD5E1",
    accent,
    accentFg,
    accentSoft,
    gridLine: "rgba(148, 163, 184, 0.075)",
  };
}
