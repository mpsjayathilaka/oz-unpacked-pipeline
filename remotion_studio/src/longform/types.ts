import { CharacterMood, COLORS, VisualMode, WordTiming } from "../types";
import type { SfxFileMap, StoryboardScene } from "../storyboard/types";

export type LongformThemeAccent = "teal" | "amber" | "coral" | "sky" | "mint";
export type LongformChartType = "bar" | "ring" | "comparison" | "stat_cards";
export type LongformSceneRole =
  | "hook"
  | "context"
  | "breakdown_1"
  | "breakdown_2"
  | "breakdown_3"
  | "takeaway";

export interface LongformChartItem {
  label: string;
  value: number;
  display_value: string;
  highlight: boolean;
}

export interface LongformRenderedScene {
  role: LongformSceneRole;
  chapter_label: string;
  headline: string;
  subheadline: string;
  narration: string;
  chart_type: LongformChartType;
  chart_title: string;
  chart_items: LongformChartItem[];
  key_stat_value: string;
  key_stat_label: string;
  bullet_points: string[];
  badge_tags: string[];
  sam_mood: CharacterMood;
  sam_note: string;
  audioFile: string;
  durationSec: number;
  durationInFrames: number;
  wordTimings: WordTiming[];
}

export interface OzLongformProps extends Record<string, unknown> {
  topic_id: string;
  category: string;
  topic_title: string;
  theme_accent: LongformThemeAccent;
  scenes: LongformRenderedScene[];
  storyboardScenes?: StoryboardScene[];
  ctaQuestion?: string;
  mediaPhotoFile?: string;
  visualMode?: VisualMode;
  bgmFile?: string;
  bgmPreDucked?: boolean;
  whooshFile?: string;
  popFile?: string;
  sfxFiles?: SfxFileMap;
  dateLabel: string;
}

export const LONGFORM_WIDTH = 1920;
export const LONGFORM_HEIGHT = 1080;
export const LONGFORM_FPS = 30;
export const LONGFORM_TRANSITION_FRAMES = 12;

export interface ThemePalette {
  primary: string;
  primaryBright: string;
  primaryGlow: string;
  secondary: string;
  secondaryBright: string;
}

export function getThemePalette(accent: LongformThemeAccent): ThemePalette {
  switch (accent) {
    case "amber":
      return {
        primary: COLORS.amber,
        primaryBright: COLORS.amberBright,
        primaryGlow: COLORS.amberGlow,
        secondary: COLORS.teal,
        secondaryBright: COLORS.tealBright,
      };
    case "coral":
      return {
        primary: COLORS.coral,
        primaryBright: "#FB7185",
        primaryGlow: COLORS.coralGlow,
        secondary: COLORS.amber,
        secondaryBright: COLORS.amberBright,
      };
    case "sky":
      return {
        primary: COLORS.sky,
        primaryBright: "#7DD3FC",
        primaryGlow: "rgba(56, 189, 248, 0.36)",
        secondary: COLORS.amber,
        secondaryBright: COLORS.amberBright,
      };
    case "teal":
    default:
      return {
        primary: COLORS.teal,
        primaryBright: COLORS.tealBright,
        primaryGlow: COLORS.tealGlow,
        secondary: COLORS.amber,
        secondaryBright: COLORS.amberBright,
      };
  }
}

export function roleBadgeText(role: LongformSceneRole, index: number): string {
  switch (role) {
    case "hook":
      return "01 • THE HOOK";
    case "context":
      return "02 • THE CONTEXT";
    case "breakdown_1":
      return "03 • BREAKDOWN 1";
    case "breakdown_2":
      return "04 • BREAKDOWN 2";
    case "breakdown_3":
      return "05 • BREAKDOWN 3";
    case "takeaway":
      return "06 • ACTIONABLE TAKEAWAY";
    default:
      return `${String(index + 1).padStart(2, "0")} • UNPACKED`;
  }
}
