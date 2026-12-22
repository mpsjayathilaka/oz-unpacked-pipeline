import React from "react";
import { Composition } from "remotion";
import "@fontsource/montserrat/700.css";
import "@fontsource/montserrat/800.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import "flag-icons/css/flag-icons.min.css";

import { OzUnpackedComposition } from "./OzUnpackedComposition";
import { STORYBOARD_TRANSITION_FRAMES } from "./storyboard/types";
import { OzLongformComposition } from "./longform/OzLongformComposition";
import {
  LONGFORM_FPS,
  LONGFORM_HEIGHT,
  LONGFORM_TRANSITION_FRAMES,
  LONGFORM_WIDTH,
  OzLongformProps,
} from "./longform/types";
import { FPS, HEIGHT, OzUnpackedProps, WIDTH } from "./types";

const MAX_DURATION_SECONDS = 58;

const DEFAULT_PROPS: OzUnpackedProps = {
  article: {
    title: "RBA holds rates steady while Australian mortgage pressure continues",
    summary:
      "Homeowners across Sydney and Melbourne face another month of elevated repayments.",
    link: "",
    published: "Recent",
    source: "",
  },
  generated: {
    category: "FINANCE",
    hook: "RBA Holds Rates While Mortgages Surge",
    voiceover_script:
      "The Reserve Bank has kept Australia's cash rate on hold at four point three five per cent. Millions of mortgage holders across Sydney and Melbourne will wait longer for relief while household budgets stay tight. Follow Oz Unpacked for your daily Australian news.",
    key_takeaway: "Borrowers face high repayments until services inflation cools further.",
    broll_keywords: ["sydney skyline", "australian currency"],
    slides: [
      {
        title: "Cash Rate Held Steady",
        key_stat_or_point: "4.35% Reserve Bank Rate",
        subtext: "Board keeps rates unchanged amid sticky services inflation.",
        visual_type: "stat_counter",
        hero_scene: "news_photo_focus",
        trend_direction: "up",
        stat_value: "4.35%",
        countries: ["AU"],
        icon_keyword: "money",
        character_mood: "explaining",
      },
      {
        title: "Mortgage Squeeze Continues",
        key_stat_or_point: "Borrowers Wait For Relief",
        subtext: "Households pay thousands extra per year on variable loans.",
        visual_type: "trend_chart",
        hero_scene: "economy_chart",
        trend_direction: "up",
        stat_value: "$4,200",
        countries: ["AU"],
        icon_keyword: "house",
        character_mood: "thinking",
      },
      {
        title: "What Happens Next",
        key_stat_or_point: "Inflation Guides Next Move",
        subtext: "Economists now watch next quarter's CPI figures closely.",
        visual_type: "alert_badge",
        hero_scene: "city_breaking",
        trend_direction: "neutral",
        stat_value: "",
        countries: ["AU"],
        icon_keyword: "graph",
        character_mood: "explaining",
      },
    ],
    cta_question: "Should the RBA cut rates now?",
    fb_caption: "RBA holds cash rate steady at 4.35%. #OzUnpacked #AusFinance #Sydney #RBACashRate",
    yt_title: "RBA Holds Rates Steady at 4.35% #Shorts",
    yt_description: "What the RBA rate decision means for Australian borrowers. #OzUnpacked #AusFinance #Shorts",
  },
  audioDuration: 18,
  audioFile: "",
  newsPhotoFile: "",
  brollFile: "",
  brollTier: 3,
  templateId: "finance_data",
  cameraMotion: "zoom-in",
  category: "FINANCE",
  wordTimings: [],
  bgmFile: "",
  whooshFile: "",
  popFile: "",
  dateLabel: "18 DEC 2026",
};

const DEFAULT_LONGFORM_PROPS: OzLongformProps = {
  topic_id: "australian-power-bills-explained",
  category: "Cost of Living",
  topic_title: "Why Australian Power Bills Keep Climbing",
  theme_accent: "amber",
  scenes: [
    {
      role: "hook",
      chapter_label: "The Bill Shock",
      headline: "Why Aussie Power Bills Keep Jumping",
      subheadline: "Even with solar booming, household bills keep climbing across Australia.",
      narration: "Have you opened your latest electricity bill and wondered how it jumped again?",
      chart_type: "bar",
      chart_title: "Typical Annual Electricity Bill (AUD)",
      chart_items: [
        { label: "2021", value: 1450, display_value: "$1,450", highlight: false },
        { label: "2023", value: 1890, display_value: "$1,890", highlight: false },
        { label: "2026", value: 2350, display_value: "$2,350", highlight: true },
      ],
      key_stat_value: "$2,350",
      key_stat_label: "Typical Annual Bill",
      bullet_points: [
        "Network charges make up nearly half of your bill",
        "Retail default offers rose sharply over five years",
      ],
      badge_tags: ["ENERGY", "COST OF LIVING"],
      sam_mood: "shocked",
      sam_note: "Huge bill shock!",
      audioFile: "",
      durationSec: 25,
      durationInFrames: 750,
      wordTimings: [],
    },
  ],
  bgmFile: "",
  whooshFile: "",
  popFile: "",
  dateLabel: "17 DEC 2026",
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="OzUnpackedReel"
        component={OzUnpackedComposition}
        durationInFrames={FPS * 30}
        fps={FPS}
        width={WIDTH}
        height={HEIGHT}
        defaultProps={DEFAULT_PROPS}
        calculateMetadata={({ props }) => {
          const sbScenes = Array.isArray(props.storyboardScenes)
            ? props.storyboardScenes
            : [];
          if (sbScenes.length > 0) {
            const sumFrames = sbScenes.reduce(
              (acc, s) =>
                acc +
                Math.max(
                  30,
                  Number(s.durationInFrames) ||
                    Math.ceil((Number(s.duration_sec) || 8) * FPS)
                ),
              0
            );
            const overlap =
              Math.max(0, sbScenes.length - 1) * STORYBOARD_TRANSITION_FRAMES;
            const totalFrames = Math.min(
              MAX_DURATION_SECONDS * FPS,
              Math.max(150, sumFrames - overlap)
            );
            return {
              durationInFrames: totalFrames,
              fps: FPS,
              width: WIDTH,
              height: HEIGHT,
            };
          }

          const audioDur = Number(props.audioDuration) || 25;
          const clamped = Math.min(Math.max(audioDur + 2.0, 7), MAX_DURATION_SECONDS);
          return {
            durationInFrames: Math.ceil(clamped * FPS),
            fps: FPS,
            width: WIDTH,
            height: HEIGHT,
          };
        }}
      />
      <Composition
        id="OzLongformVideo"
        component={OzLongformComposition}
        durationInFrames={LONGFORM_FPS * 180}
        fps={LONGFORM_FPS}
        width={LONGFORM_WIDTH}
        height={LONGFORM_HEIGHT}
        defaultProps={DEFAULT_LONGFORM_PROPS}
        calculateMetadata={({ props }) => {
          const sbScenes = Array.isArray(props.storyboardScenes)
            ? props.storyboardScenes
            : [];
          const sceneList = sbScenes.length > 0 ? sbScenes : Array.isArray(props.scenes) ? props.scenes : [];
          const sumFrames = sceneList.reduce(
            (acc, s) =>
              acc +
              Math.max(
                60,
                Number(s.durationInFrames) ||
                  Math.ceil((Number((s as { duration_sec?: number }).duration_sec) || 20) * LONGFORM_FPS)
              ),
            0
          );
          const overlap = Math.max(0, sceneList.length - 1) * LONGFORM_TRANSITION_FRAMES;
          const totalFrames = Math.max(90, sumFrames - overlap);
          return {
            durationInFrames: totalFrames,
            fps: LONGFORM_FPS,
            width: LONGFORM_WIDTH,
            height: LONGFORM_HEIGHT,
          };
        }}
      />
    </>
  );
};
