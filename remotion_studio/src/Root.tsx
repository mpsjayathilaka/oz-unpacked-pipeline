import React from "react";
import { Composition } from "remotion";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import "flag-icons/css/flag-icons.min.css";

import { OzUnpackedComposition } from "./OzUnpackedComposition";
import { OzLongformComposition } from "./longform/OzLongformComposition";
import {
  LONGFORM_FPS,
  LONGFORM_HEIGHT,
  LONGFORM_TRANSITION_FRAMES,
  LONGFORM_WIDTH,
  OzLongformProps,
} from "./longform/types";
import { FPS, HEIGHT, OzUnpackedProps, WIDTH } from "./types";

const MAX_DURATION_SECONDS = 54;

const DEFAULT_PROPS: OzUnpackedProps = {
  article: {
    title: "Carey's keeping elevates Australia in Adelaide",
    summary:
      "Alex Carey shines behind the stumps as Australia pushes back in the Adelaide Test.",
    link: "https://www.abc.net.au/news/",
    published: "Recent",
    source: "ABC News Australia",
  },
  generated: {
    hook: "Carey saves Australia in Adelaide Test",
    voiceover_script:
      "Alex Carey stepped up with a brilliant keeping display in Adelaide to lift Australia when the bowling struggled. Follow Oz Unpacked for your daily Australian news.",
    slides: [
      {
        title: "Adelaide Test Battle",
        key_stat_or_point: "Tough day for bowlers",
        subtext: "Australia worked hard for breakthroughs on day one.",
        visual_type: "map_callout",
        hero_scene: "news_photo_focus",
        trend_direction: "neutral",
        stat_value: "",
        countries: ["AU"],
        icon_keyword: "news",
        character_mood: "thinking",
        sam_reaction: "Tough grind!",
        floating_tags: ["ADELAIDE", "TEST", "BOWLING"],
        sticker_cues: [
          {
            trigger_word: "Adelaide",
            scene_type: "news_photo_focus",
            motion: "bounce_pop",
          },
        ],
      },
      {
        title: "Carey Steps Up",
        key_stat_or_point: "Clutch keeping lifts Australia",
        subtext: "Brilliant glovework turned the tide behind the stumps.",
        visual_type: "trend_chart",
        hero_scene: "cricket_sports",
        trend_direction: "up",
        stat_value: "",
        countries: ["AU"],
        icon_keyword: "graph",
        character_mood: "happy",
        sam_reaction: "Huge save!",
        floating_tags: ["KEEPER", "CLUTCH", "CAREY"],
        sticker_cues: [
          {
            trigger_word: "Carey",
            scene_type: "cricket_sports",
            motion: "fly_across",
          },
        ],
      },
      {
        title: "Match Momentum Shift",
        key_stat_or_point: "Australia back in control",
        subtext: "Wicketkeepers can change a Test when bowling stalls.",
        visual_type: "character_explainer",
        hero_scene: "city_breaking",
        trend_direction: "up",
        stat_value: "",
        countries: ["AU"],
        icon_keyword: "news",
        character_mood: "explaining",
        sam_reaction: "Game changer!",
        floating_tags: ["MOMENTUM", "CRICKET", "AUSTRALIA"],
        sticker_cues: [
          {
            trigger_word: "Australia",
            scene_type: "city_breaking",
            motion: "bounce_pop",
          },
        ],
      },
    ],
    cta_question: "Can Carey win the Test for Australia?",
    fb_caption: "Alex Carey shines in Adelaide. #OzUnpacked",
    yt_title: "Carey Saves Australia in Adelaide #Shorts",
    yt_description: "Source: ABC News Australia #Shorts",
  },
  audioDuration: 15,
  audioFile: "",
  newsPhotoFile: "",
  wordTimings: [],
  bgmFile: "",
  whooshFile: "",
  popFile: "",
  dateLabel: "17 DEC 2026",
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
          const sceneList = Array.isArray(props.scenes) ? props.scenes : [];
          const sumFrames = sceneList.reduce(
            (acc, s) => acc + Math.max(60, Number(s.durationInFrames) || 300),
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
