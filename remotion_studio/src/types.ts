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

export interface StickerCue {
  trigger_word: string;
  scene_type: CartoonSceneType;
  motion: StickerMotion;
}

export interface WordTiming {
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
  hook: string;
  voiceover_script: string;
  slides: InfographicSlide[];
  cta_question?: string;
  fb_caption: string;
  yt_title: string;
  yt_description: string;
}

export interface OzUnpackedProps extends Record<string, unknown> {
  article: ArticleInfo;
  generated: GeneratedPayload;
  audioDuration: number;
  audioFile: string;
  newsPhotoFile?: string;
  wordTimings: WordTiming[];
  bgmFile?: string;
  whooshFile: string;
  popFile: string;
  dateLabel: string;
}

export const COLORS = {
  bgNavy: "#0F172A",
  bgDeep: "#070C18",
  surfaceSlate: "#1E293B",
  surfaceCard: "rgba(30, 41, 59, 0.88)",
  surfaceDark: "rgba(15, 23, 42, 0.92)",
  borderSlate: "rgba(148, 163, 184, 0.26)",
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
export const INTRO_FRAMES = 45; // 1.5s pattern-interrupt hook
export const OUTRO_FRAMES = 60; // 2.0s engagement CTA outro
export const TRANSITION_FRAMES = 10; // 0.33s snappy viral transition
