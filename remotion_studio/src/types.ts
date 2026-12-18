import type { CtaPoll, SfxFileMap, StoryboardScene } from "./storyboard/types";

export type VisualType =
  | "stat_counter"
  | "trend_chart"
  | "flag_comparison"
  | "map_callout"
  | "alert_badge"
  | "character_explainer";

export type TrendDirection = "up" | "down" | "neutral";

export type IconKeyword =
  | "money"
  | "house"
  | "police"
  | "plane"
  | "warning"
  | "fuel"
  | "law"
  | "graph"
  | "health"
  | "energy"
  | "globe"
  | "news";

export type CharacterMood = "explaining" | "shocked" | "thinking" | "happy";

export type CartoonSceneType =
  | "news_photo_focus"
  | "cricket_sports"
  | "bus_driving"
  | "car_driving"
  | "rain_falling"
  | "storm_weather"
  | "plane_flying"
  | "money_rain"
  | "economy_chart"
  | "police_flash"
  | "house_price"
  | "fire_alert"
  | "court_law"
  | "city_breaking";

export type StickerMotion =
  | "drive_across"
  | "fly_across"
  | "fall_down"
  | "bounce_pop"
  | "shake_alert";

export type BrandCategory =
  | "BREAKING"
  | "FINANCE"
  | "VISA_LAW"
  | "WEATHER"
  | "AUSTRALIA";

export type ReelTemplateId =
  | "breaking_desk"
  | "finance_data"
  | "paper_collage"
  | "modern_split";

export type CameraMotion =
  | "zoom-in"
  | "zoom-out"
  | "pan-left"
  | "pan-right"
  | "wipe-up";

export type VisualMode =
  | "reference_image"
  | "stock_visual"
  | "editorial_typographic";

export interface StickerCue {
  trigger_word: string;
  scene_type: CartoonSceneType;
  motion: StickerMotion;
}

export interface WordTiming {
  word?: string;
  start_ms?: number;
  end_ms?: number;
  text: string;
  start: number;
  end: number;
}

export interface InfographicSlide {
  title: string;
  key_stat_or_point: string;
  subtext: string;
  visual_type: VisualType;
  hero_scene?: CartoonSceneType;
  trend_direction: TrendDirection;
  stat_value: string;
  countries: string[];
  icon_keyword: IconKeyword;
  character_mood: CharacterMood;
  sam_reaction?: string;
  floating_tags?: string[];
  sticker_cues?: StickerCue[];
}

export interface ArticleInfo {
  title: string;
  summary: string;
  link: string;
  published: string;
  source: string;
  image_url?: string;
}

export interface GeneratedPayload {
  category?: BrandCategory | string;
  hook: string;
  voiceover_script: string;
  key_takeaway?: string;
  broll_keywords?: string[];
  slides: InfographicSlide[];
  cta_question?: string;
  cta_poll?: CtaPoll | null;
  fb_caption: string;
  yt_title: string;
  yt_description: string;
  hashtags?: string[];
}

export interface OzUnpackedProps extends Record<string, unknown> {
  article: ArticleInfo;
  generated: GeneratedPayload;
  storyboardScenes?: StoryboardScene[];
  audioDuration: number;
  audioFile: string;
  newsPhotoFile?: string;
  brollFile?: string;
  brollTier?: number;
  visualMode?: VisualMode;
  templateId?: ReelTemplateId;
  cameraMotion?: CameraMotion;
  category?: BrandCategory | string;
  word_timings?: Array<{ word: string; start_ms: number; end_ms: number }>;
  wordTimings: WordTiming[];
  bgmFile?: string;
  bgmPreDucked?: boolean;
  whooshFile: string;
  popFile: string;
  sfxFiles?: SfxFileMap;
  dateLabel: string;
}

export const COLORS = {
  obsidian: "#070709",
  bgNavy: "#0F172A",
  bgDeep: "#070C18",
  paperLight: "#F4F1EA",
  inkBlack: "#0F172A",
  surfaceSlate: "#1E293B",
  surfaceCard: "rgba(30, 41, 59, 0.88)",
  surfaceDark: "rgba(15, 23, 42, 0.92)",
  borderSlate: "rgba(148, 163, 184, 0.26)",
  breakingRed: "#E50914",
  financeGold: "#D4AF37",
  financeGoldBright: "#F3D77A",
  visaBlue: "#2563EB",
  visaBlueBright: "#60A5FA",
  champagne: "#F7E7CE",
  teal: "#14B8A6",
  tealBright: "#2DD4BF",
  tealGlow: "rgba(20, 184, 166, 0.36)",
  amber: "#F59E0B",
  amberBright: "#FBBF24",
  amberGlow: "rgba(245, 158, 11, 0.38)",
  coral: "#F43F5E",
  coralGlow: "rgba(244, 63, 94, 0.36)",
  sky: "#38BDF8",
  white: "#F8FAFC",
  muted: "#94A3B8",
} as const;

export const FONTS = {
  display: '"Space Grotesk", "Segoe UI", Arial, sans-serif',
  body: '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif',
} as const;

export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
export const HOOK_PHOTO_FRAMES = 120; // 0-4.0s real article photo hook
export const INTRO_FRAMES = 45; // 1.5s kinetic headline slam
export const OUTRO_FRAMES = 60; // 2.0s engagement CTA outro
export const TRANSITION_FRAMES = 10; // 0.33s snappy transition
