import React, { useMemo } from "react";
import { OzUnpackedProps } from "./types";
import { SequenceEditorialComposition } from "./storyboard/SequenceEditorialComposition";
import { StoryboardScene } from "./storyboard/types";

/** Synthesize Sequence-02 storyboard scenes automatically if legacy slide props are passed without `storyboardScenes`. */
function buildFallbackScenesFromSlides(props: OzUnpackedProps): StoryboardScene[] {
  const slides = props.generated?.slides || [];
  const totalDur = Math.max(12, Math.min(56, Number(props.audioDuration) || 24));
  const totalBeats = Math.max(4, slides.length + 2);
  const perBeat = Number((totalDur / totalBeats).toFixed(2));
  const words = (props.generated?.voiceover_script || props.generated?.hook || "Oz Unpacked Australia update.")
    .split(/\s+/)
    .filter(Boolean);
  const chunkLen = Math.max(4, Math.ceil(words.length / totalBeats));

  const scenes: StoryboardScene[] = [];
  for (let i = 0; i < totalBeats; i++) {
    const isLast = i === totalBeats - 1;
    const slide = slides[Math.max(0, Math.min(slides.length - 1, i - 1))];
    const voSlice = words.slice(i * chunkLen, (i + 1) * chunkLen).join(" ");
    scenes.push({
      scene_index: i,
      duration_sec: perBeat,
      bg_theme: i % 2 === 0 ? "alabaster" : "navy",
      accent_color: "coral",
      visual_module: isLast ? "StampOutro" : i === 0 ? "HookGate" : "FloatingPropCollage",
      on_screen_data: {
        headline: i === 0
          ? props.generated?.hook || "Australia Update"
          : isLast
          ? "OZ UNPACKED"
          : slide?.title || props.generated?.hook || "Key Fact",
        subtitle: slide?.subtext || props.generated?.key_takeaway || "",
        primary_stat: slide?.stat_value || "",
        cta_question: props.generated?.cta_question || "What do you make of this?",
        cta_poll: props.generated?.cta_poll || null,
      },
      sam_pose: isLast ? "celebrating" : "pointing_at_graph",
      sfx: isLast ? "stamp" : i === 0 ? "pop" : "whoosh",
      voiceover_text: voSlice || props.generated?.hook || "Follow Oz Unpacked.",
    });
  }
  return scenes;
}

export const OzUnpackedComposition: React.FC<OzUnpackedProps> = (props) => {
  const scenes = useMemo(() => {
    if (Array.isArray(props.storyboardScenes) && props.storyboardScenes.length > 0) {
      return props.storyboardScenes;
    }
    return buildFallbackScenesFromSlides(props);
  }, [props]);

  return (
    <SequenceEditorialComposition
      scenes={scenes}
      category={String(props.category || props.generated.category || "AUSTRALIA")}
      ctaQuestion={props.generated.cta_question || "What do you make of this?"}
      ctaPoll={props.generated.cta_poll}
      keyTakeaway={props.generated.key_takeaway || ""}
      newsPhotoFile={props.newsPhotoFile}
      brollFile={props.brollFile}
      visualMode={props.visualMode}
      cameraMotion={props.cameraMotion || "zoom-in"}
      bgmFile={props.bgmFile}
      bgmPreDucked={props.bgmPreDucked}
      sfxFiles={
        props.sfxFiles || {
          whoosh: props.whooshFile,
          pop: props.popFile,
        }
      }
      fallbackAudioFile={props.audioFile}
      fallbackWordTimings={props.wordTimings}
    />
  );
};
