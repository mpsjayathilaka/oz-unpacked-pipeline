import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Audio,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  CameraMotion,
  COLORS,
  HOOK_PHOTO_FRAMES,
  OUTRO_FRAMES,
  OzUnpackedProps,
  ReelTemplateId,
} from "./types";
import { KineticCaptions } from "./components/KineticCaptions";
import { StoryboardComposition } from "./storyboard/StoryboardComposition";
import {
  ReelTemplateStage,
  resolveCategoryTheme,
} from "./templates/ReelTemplates";

export const OzUnpackedComposition: React.FC<OzUnpackedProps> = (props) => {
  // Primary mode: Dynamic Scene-by-Scene Storyboard Engine (4-5 alternating Navy/Alabaster LEGO scenes)
  if (Array.isArray(props.storyboardScenes) && props.storyboardScenes.length > 0) {
    return (
      <StoryboardComposition
        scenes={props.storyboardScenes}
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
  }
  return <LegacyTemplateComposition {...props} />;
};

const LegacyTemplateComposition: React.FC<OzUnpackedProps> = ({
  generated,
  audioDuration,
  audioFile,
  newsPhotoFile,
  brollFile,
  templateId = "breaking_desk",
  cameraMotion = "zoom-in",
  category,
  wordTimings,
  bgmFile,
  whooshFile,
  popFile,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const slides = generated.slides || [];
  const resolvedCategory = category || generated.category || "AUSTRALIA";
  const categoryTheme = resolveCategoryTheme(String(resolvedCategory));
  const activeTemplate: ReelTemplateId = templateId || "breaking_desk";
  const activeMotion: CameraMotion = cameraMotion || "zoom-in";

  // Timing layout: 0..4s authentic photo hook, followed by body facts, ending in 2.0s CTA outro
  const outroStartFrame = Math.max(
    HOOK_PHOTO_FRAMES + 30,
    durationInFrames - OUTRO_FRAMES
  );
  const bodyFrames = Math.max(60, outroStartFrame);
  const numSlides = Math.max(1, slides.length);
  const perSlideFrames = Math.max(45, Math.floor(bodyFrames / numSlides));

  const slideStarts = useMemo(() => {
    const starts: number[] = [];
    for (let i = 0; i < numSlides; i++) {
      starts.push(i * perSlideFrames);
    }
    return starts;
  }, [numSlides, perSlideFrames]);

  const isOutroPhase = frame >= outroStartFrame;
  const isHookPhase = frame < HOOK_PHOTO_FRAMES;

  let activeSlideIndex = 0;
  for (let i = 0; i < slideStarts.length; i++) {
    if (frame >= slideStarts[i]) {
      activeSlideIndex = i;
    }
  }
  const slideLocalFrame = Math.max(0, frame - (slideStarts[activeSlideIndex] || 0));

  // Merge active spoken word segments for smooth voice-reactive BGM ducking
  const speechSegments = useMemo(() => {
    const merged: Array<{ start: number; end: number }> = [];
    const sorted = [...(wordTimings || [])].sort((a, b) => a.start - b.start);
    for (const w of sorted) {
      const start = Math.max(0, w.start);
      const end = Math.max(start + 0.08, w.end);
      if (merged.length > 0 && start - merged[merged.length - 1].end <= 0.45) {
        merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, end);
      } else {
        merged.push({ start, end });
      }
    }
    return merged;
  }, [wordTimings]);

  const progressPct = Math.min(
    100,
    Math.max(0, (frame / Math.max(1, durationInFrames - 1)) * 100)
  );

  const captionAccent =
    activeTemplate === "finance_data"
      ? COLORS.financeGold
      : activeTemplate === "paper_collage"
      ? COLORS.visaBlue
      : activeTemplate === "breaking_desk"
      ? categoryTheme.accent
      : COLORS.amber;

  return (
    <AbsoluteFill
      style={{
        backgroundColor:
          activeTemplate === "paper_collage" ? COLORS.paperLight : COLORS.obsidian,
      }}
    >
      {/* Main Crisp Voiceover Audio Track */}
      {audioFile && <Audio src={staticFile(audioFile)} volume={1.0} />}

      {/* Voice-Reactive Ambient News/Tech BGM Bed (smoothly ducks during active speech, swells on pauses & Outro) */}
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
              [Math.max(0, durationInFrames - 16), durationInFrames],
              [1, 0],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
            );
            const tSec = f / fps;
            const duckVol = 0.042;
            const idleVol = interpolate(
              f,
              [outroStartFrame - 8, outroStartFrame + 10],
              [0.125, 0.15],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
            );

            let duckDepth = 0;
            if (speechSegments.length > 0) {
              const attack = 0.18;
              const release = 0.38;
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
            } else {
              duckDepth = tSec <= audioDuration ? 1 : 0;
            }

            const targetVol = idleVol - (idleVol - duckVol) * duckDepth;
            return targetVol * fadeIn * fadeOut;
          }}
        />
      )}

      {/* Subtle Opening Impact Pop */}
      {popFile && (
        <Sequence from={1} durationInFrames={14}>
          <Audio src={staticFile(popFile)} volume={0.14} />
        </Sequence>
      )}

      {/* Subtle Whoosh SFX on Fact Transitions & Outro */}
      {whooshFile &&
        [...slideStarts.slice(1), outroStartFrame].map((startF, idx) => (
          <Sequence
            key={`whoosh-${idx}`}
            from={Math.max(0, startF - 2)}
            durationInFrames={20}
          >
            <Audio src={staticFile(whooshFile)} volume={0.18} />
          </Sequence>
        ))}

      {/* Active Full-Bleed Rotating Editorial Template (Zero Sam Avatar, Zero SOURCE/PHOTO Overlays) */}
      <ReelTemplateStage
        templateId={activeTemplate}
        cameraMotion={activeMotion}
        categoryTheme={categoryTheme}
        hook={generated.hook}
        keyTakeaway={generated.key_takeaway || ""}
        ctaQuestion={generated.cta_question || "What do you make of this?"}
        slides={slides}
        activeSlideIndex={activeSlideIndex}
        slideLocalFrame={slideLocalFrame}
        isHookPhase={isHookPhase}
        isOutroPhase={isOutroPhase}
        newsPhotoFile={newsPhotoFile}
        brollFile={brollFile}
        progressPct={progressPct}
      />

      {/* Bold Word-by-Word Highlighted Subtitles in Safe Lower-Third Zone */}
      {!isOutroPhase && (
        <KineticCaptions
          wordTimings={wordTimings}
          scriptFallback={generated.voiceover_script}
          audioDuration={audioDuration}
          templateId={activeTemplate}
          accentColor={captionAccent}
        />
      )}
    </AbsoluteFill>
  );
};
