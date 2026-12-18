import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Audio,
  interpolate,
  Sequence,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import {
  getScenePalette,
  SfxFileMap,
  StoryboardScene,
  STYLE_GUIDE,
} from "../storyboard/types";
import { VisualMode, WordTiming } from "../types";
import {
  AnimatedBarRace,
  CardFanDeck,
  FloatingPropCollage,
  InteractiveAusMap,
  LiveLineChart,
  PhysicsCoinGate,
  SplitTimeline,
} from "./AdvancedModules";
import { CameraStage } from "./CameraStage";
import { resolveTransitionPresentation } from "./CustomTransitions";
import { LONGFORM_TRANSITION_FRAMES } from "./types";
import {
  ChecklistBoosters16x9,
  ComparisonBars16x9,
  FlippingCards16x9,
  HookGate16x9,
  LeaderboardMeter16x9,
  MediaKenBurns16x9,
  StampOutro16x9,
} from "./WidescreenLegoModules";

export interface WidescreenStoryboardProps {
  scenes: StoryboardScene[];
  category: string;
  topicTitle: string;
  ctaQuestion: string;
  mediaPhotoFile?: string;
  visualMode?: VisualMode;
  bgmFile?: string;
  sfxFiles?: SfxFileMap;
  dateLabel: string;
}

interface CaptionChunk {
  words: WordTiming[];
  start: number;
  end: number;
}

function buildWidescreenChunks(words: WordTiming[]): CaptionChunk[] {
  const chunks: CaptionChunk[] = [];
  let cur: WordTiming[] = [];
  let chars = 0;
  for (const w of words) {
    const nextChars = chars + w.text.length + (cur.length ? 1 : 0);
    if (cur.length >= 7 || (cur.length >= 5 && nextChars > 46)) {
      chunks.push({ words: cur, start: cur[0].start, end: cur[cur.length - 1].end });
      cur = [w];
      chars = w.text.length;
    } else {
      cur.push(w);
      chars = nextChars;
    }
  }
  if (cur.length) {
    chunks.push({ words: cur, start: cur[0].start, end: cur[cur.length - 1].end });
  }
  for (let i = 0; i < chunks.length - 1; i++) {
    if (chunks[i + 1].start - chunks[i].end < 0.35) {
      chunks[i].end = chunks[i + 1].start;
    }
  }
  return chunks;
}

/** Crisp, subtle widescreen lower-third word-by-word captions adapted to Navy or Alabaster scenes. */
const WidescreenLowerThirdCaptions: React.FC<{
  scene: StoryboardScene;
  isLight: boolean;
  accent: string;
  accentFg: string;
}> = ({ scene, isLight, accent, accentFg }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const localTime = frame / fps;

  const chunks = useMemo(() => {
    const words =
      scene.wordTimings && scene.wordTimings.length > 0
        ? scene.wordTimings
        : scene.voiceover_text
            .split(/\s+/)
            .filter(Boolean)
            .map((text, idx, arr) => {
              const dur = Math.max(3, scene.durationSec || scene.duration_sec || 18);
              const per = dur / Math.max(1, arr.length);
              return { text, start: idx * per, end: (idx + 1) * per };
            });
    return buildWidescreenChunks(words);
  }, [scene]);

  const activeIdx = chunks.findIndex(
    (c) => localTime >= c.start - 0.04 && localTime <= c.end + 0.14
  );
  if (activeIdx < 0) return null;

  const chunk = chunks[activeIdx];
  const startF = Math.floor(chunk.start * fps);
  const pop = spring({
    frame: Math.max(0, frame - startF),
    fps,
    config: { damping: 16, stiffness: 240, mass: 0.5 },
  });

  let spokenIdx = 0;
  for (let i = 0; i < chunk.words.length; i++) {
    if (localTime >= chunk.words[i].start - 0.02) {
      spokenIdx = i;
    }
  }

  return (
    <div
      style={{
        position: "absolute",
        left: 140,
        right: 140,
        bottom: 24,
        display: "flex",
        justifyContent: "center",
        zIndex: 42,
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          display: "inline-flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "center",
          gap: "4px 10px",
          padding: "11px 26px",
          borderRadius: 18,
          background: isLight
            ? "rgba(255, 255, 255, 0.95)"
            : "rgba(7, 13, 27, 0.90)",
          border: `2px solid ${isLight ? "rgba(15, 23, 42, 0.16)" : accent}`,
          boxShadow: isLight
            ? "0 10px 28px rgba(15, 23, 42, 0.12)"
            : "0 12px 32px rgba(0, 0, 0, 0.50)",
          transform: `scale(${0.95 + pop * 0.05})`,
        }}
      >
        {chunk.words.map((w, idx) => {
          const isSpoken = idx === spokenIdx;
          const isPast = idx < spokenIdx;
          const baseColor = isLight
            ? isPast
              ? STYLE_GUIDE.navy
              : "rgba(15, 23, 42, 0.68)"
            : isPast
            ? "#FFFFFF"
            : "rgba(248, 250, 252, 0.74)";
          return (
            <span
              key={`${activeIdx}-${idx}`}
              style={{
                fontFamily: STYLE_GUIDE.fontBody,
                fontWeight: 600,
                fontSize: 29,
                lineHeight: 1.15,
                padding: isSpoken ? "3px 11px" : "3px 3px",
                borderRadius: 10,
                background: isSpoken ? accent : "transparent",
                color: isSpoken ? accentFg : baseColor,
                display: "inline-block",
              }}
            >
              {w.text}
            </span>
          );
        })}
      </div>
    </div>
  );
};

/** Single 16:9 scene wrapped inside Virtual Camera & 3-Layer Depth Parallax Rig (`CameraStage`). */
const WidescreenSceneCanvas: React.FC<{
  scene: StoryboardScene;
  sceneIdx: number;
  mediaPhotoFile?: string;
  visualMode?: VisualMode;
  ctaQuestionFallback: string;
  topicTitle: string;
}> = ({ scene, sceneIdx, mediaPhotoFile, visualMode, ctaQuestionFallback, topicTitle }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = getScenePalette(scene.bg_theme, scene.accent_color);
  const localSec = frame / fps;

  const isSpeaking =
    scene.wordTimings && scene.wordTimings.length > 0
      ? scene.wordTimings.some(
          (w) => localSec >= w.start - 0.05 && localSec <= w.end + 0.08
        )
      : localSec < (scene.durationSec || scene.duration_sec || 18);

  const advProps = {
    scene,
    palette,
    isSpeaking,
    topicTitle,
    ctaQuestionFallback,
  };

  const legacyProps = {
    scene,
    palette,
    isSpeaking,
    mediaPhotoFile,
    visualMode,
    ctaQuestionFallback,
    topicTitle,
  };

  let content: React.ReactNode;
  switch (scene.visual_module) {
    case "PhysicsCoinGate":
      content = <PhysicsCoinGate {...advProps} />;
      break;
    case "InteractiveAusMap":
      content = <InteractiveAusMap {...advProps} />;
      break;
    case "LiveLineChart":
      content = <LiveLineChart {...advProps} />;
      break;
    case "AnimatedBarRace":
      content = <AnimatedBarRace {...advProps} />;
      break;
    case "CardFanDeck":
      content = <CardFanDeck {...advProps} />;
      break;
    case "FloatingPropCollage":
      content = <FloatingPropCollage {...advProps} />;
      break;
    case "SplitTimeline":
      content = <SplitTimeline {...advProps} />;
      break;
    case "HookGate":
      content = <HookGate16x9 {...legacyProps} />;
      break;
    case "LeaderboardMeter":
      content = <LeaderboardMeter16x9 {...legacyProps} />;
      break;
    case "ComparisonBars":
      content = <ComparisonBars16x9 {...legacyProps} />;
      break;
    case "FlippingCards":
      content = <FlippingCards16x9 {...legacyProps} />;
      break;
    case "ChecklistBoosters":
      content = <ChecklistBoosters16x9 {...legacyProps} />;
      break;
    case "MediaKenBurns":
      content = <MediaKenBurns16x9 {...legacyProps} />;
      break;
    case "StampOutro":
    default:
      content = <StampOutro16x9 {...legacyProps} />;
      break;
  }

  const hasPhoto = Boolean(mediaPhotoFile) && visualMode !== "editorial_typographic";
  const isPhotoScene = scene.visual_module === "MediaKenBurns" && hasPhoto;

  const defaultCamMoves = [
    "zoom_into_data",
    "map_flyin",
    "pan_across",
    "pull_back_reveal",
    "orbit_focus",
  ];
  const cameraMove =
    scene.camera_move ||
    (scene.visual_module === "InteractiveAusMap"
      ? "map_flyin"
      : scene.visual_module === "SplitTimeline"
      ? "pan_across"
      : defaultCamMoves[sceneIdx % defaultCamMoves.length]);

  return (
    <AbsoluteFill style={{ backgroundColor: palette.bg, overflow: "hidden" }}>
      {/* Scene Voiceover Audio */}
      {scene.audioFile && <Audio src={staticFile(scene.audioFile)} volume={1.0} />}

      {isPhotoScene ? (
        <AbsoluteFill style={{ zIndex: 10 }}>{content}</AbsoluteFill>
      ) : (
        <CameraStage palette={palette} cameraMove={cameraMove}>
          {content}
        </CameraStage>
      )}

      {/* Lower-Third Word-by-Word Captions anchored outside camera zoom for rock-steady legibility */}
      <WidescreenLowerThirdCaptions
        scene={scene}
        isLight={isPhotoScene ? false : palette.isLight}
        accent={palette.accent}
        accentFg={palette.accentFg}
      />
    </AbsoluteFill>
  );
};

export const WidescreenStoryboardComposition: React.FC<WidescreenStoryboardProps> = ({
  scenes,
  category,
  topicTitle,
  ctaQuestion,
  mediaPhotoFile,
  visualMode,
  bgmFile,
  sfxFiles,
  dateLabel,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const safeScenes = scenes || [];

  const sceneDurations = safeScenes.map((s) =>
    Math.max(90, Number(s.durationInFrames) || Math.ceil((Number(s.duration_sec) || 20) * fps))
  );

  const sceneStarts = useMemo(() => {
    const starts: number[] = [];
    let cursor = 0;
    for (let i = 0; i < sceneDurations.length; i++) {
      starts.push(cursor);
      cursor +=
        sceneDurations[i] -
        (i < sceneDurations.length - 1 ? LONGFORM_TRANSITION_FRAMES : 0);
    }
    return starts;
  }, [sceneDurations]);

  let activeIdx = 0;
  for (let i = 0; i < sceneStarts.length; i++) {
    if (frame >= sceneStarts[i]) activeIdx = i;
  }

  const activeScene = safeScenes[activeIdx];
  const hasPhoto = Boolean(mediaPhotoFile) && visualMode !== "editorial_typographic";
  const isLightHeader =
    activeScene?.bg_theme === "alabaster" &&
    !(activeScene?.visual_module === "MediaKenBurns" && hasPhoto);
  const activePalette = getScenePalette(
    activeScene?.bg_theme || "navy",
    activeScene?.accent_color || "mint"
  );

  // Voice-reactive BGM ducking across scenes
  const speechSegments = useMemo(() => {
    const raw: Array<{ start: number; end: number }> = [];
    for (let i = 0; i < safeScenes.length; i++) {
      const baseSec = (sceneStarts[i] || 0) / fps;
      for (const w of safeScenes[i].wordTimings || []) {
        raw.push({
          start: Math.max(0, baseSec + w.start),
          end: Math.max(baseSec + w.start + 0.08, baseSec + w.end),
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

  const progressPct = Math.min(
    100,
    Math.max(1, (frame / Math.max(1, durationInFrames - 1)) * 100)
  );

  return (
    <AbsoluteFill style={{ backgroundColor: STYLE_GUIDE.navy }}>
      {/* Voice-Reactive Ducked Ambient BGM Bed */}
      {bgmFile && (
        <Audio
          src={staticFile(bgmFile)}
          volume={(f) => {
            const fadeIn = interpolate(f, [0, 20], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });
            const fadeOut = interpolate(
              f,
              [Math.max(0, durationInFrames - 25), durationInFrames],
              [1, 0],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
            );
            const tSec = f / fps;
            const duckVol = 0.04;
            const idleVol = 0.105;
            let duckDepth = speechSegments.length === 0 ? 1 : 0;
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
            const targetVol = idleVol - (idleVol - duckVol) * duckDepth;
            return targetVol * fadeIn * fadeOut;
          }}
        />
      )}

      {/* Optional Per-Scene SFX Cues (gracefully skipped if audio file is missing) */}
      {sfxFiles &&
        safeScenes.map((scene, idx) => {
          const sfxPath = sfxFiles[scene.sfx] || sfxFiles.whoosh || "";
          if (!sfxPath) return null;
          const startFrame = Math.max(0, (sceneStarts[idx] || 0) + (idx === 0 ? 1 : -2));
          return (
            <Sequence key={`lf-sfx-${idx}`} from={startFrame} durationInFrames={22}>
              <Audio
                src={staticFile(sfxPath)}
                volume={scene.sfx === "stamp" ? 0.24 : 0.16}
              />
            </Sequence>
          );
        })}

      {/* 6-8 Dynamic Scenes with Rotating Non-Repeating Beat-Driven Custom Transitions */}
      <TransitionSeries>
        {safeScenes.map((scene, idx) => (
          <React.Fragment key={`ws-scene-${idx}`}>
            {idx > 0 && (
              <TransitionSeries.Transition
                presentation={resolveTransitionPresentation(scene.transition_in, idx)}
                timing={linearTiming({ durationInFrames: LONGFORM_TRANSITION_FRAMES })}
              />
            )}
            <TransitionSeries.Sequence durationInFrames={sceneDurations[idx]}>
              <WidescreenSceneCanvas
                scene={scene}
                sceneIdx={idx}
                mediaPhotoFile={mediaPhotoFile}
                visualMode={visualMode}
                ctaQuestionFallback={ctaQuestion}
                topicTitle={topicTitle}
              />
            </TransitionSeries.Sequence>
          </React.Fragment>
        ))}
      </TransitionSeries>

      {/* Top Overall Progress Rail */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 7,
          background: isLightHeader
            ? "rgba(15, 23, 42, 0.12)"
            : "rgba(30, 41, 59, 0.80)",
          zIndex: 52,
        }}
      >
        <div
          style={{
            width: `${progressPct}%`,
            height: "100%",
            background: activePalette.accent,
          }}
        />
      </div>

      {/* Adaptive Top Broadcast Header + Live Chapter Strip */}
      <div
        style={{
          position: "absolute",
          top: 24,
          left: 78,
          right: 78,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 20,
          zIndex: 50,
          pointerEvents: "none",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "9px 20px",
              borderRadius: 999,
              background: isLightHeader ? "#FFFFFF" : "rgba(15, 23, 42, 0.92)",
              border: `2px solid ${activePalette.accent}`,
              boxShadow: isLightHeader
                ? "0 6px 16px rgba(15, 23, 42, 0.08)"
                : "0 8px 20px rgba(0, 0, 0, 0.36)",
            }}
          >
            <div
              style={{
                width: 10,
                height: 10,
                borderRadius: "50%",
                background: activePalette.accent,
              }}
            />
            <span
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 20,
                letterSpacing: "0.06em",
                color: isLightHeader ? STYLE_GUIDE.navy : "#FFFFFF",
              }}
            >
              OZ UNPACKED
            </span>
          </div>

          <div
            style={{
              padding: "9px 18px",
              borderRadius: 999,
              background: activePalette.accent,
              color: activePalette.accentFg,
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 17,
              letterSpacing: "0.07em",
              textTransform: "uppercase",
            }}
          >
            {category}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {safeScenes.map((s, i) => {
            const isCurrent = i === activeIdx;
            const isDone = i < activeIdx;
            const chLabel = (s.chapter_label || s.on_screen_data?.headline || `Part ${i + 1}`).slice(
              0,
              18
            );
            return (
              <div
                key={i}
                style={{
                  padding: "6px 13px",
                  borderRadius: 999,
                  background: isCurrent
                    ? activePalette.accent
                    : isDone
                    ? activePalette.accentSoft
                    : isLightHeader
                    ? "rgba(15, 23, 42, 0.06)"
                    : "rgba(15, 23, 42, 0.72)",
                  border: `1.5px solid ${
                    isCurrent || isDone
                      ? activePalette.accent
                      : isLightHeader
                      ? "rgba(15, 23, 42, 0.14)"
                      : "rgba(148, 163, 184, 0.24)"
                  }`,
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: 13,
                  color: isCurrent
                    ? activePalette.accentFg
                    : isDone
                    ? activePalette.accent
                    : isLightHeader
                    ? STYLE_GUIDE.inkMutedLight
                    : STYLE_GUIDE.inkMutedDark,
                  whiteSpace: "nowrap",
                }}
              >
                {i + 1}. {chLabel}
              </div>
            );
          })}
          {dateLabel && (
            <span
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 700,
                fontSize: 14,
                color: isLightHeader ? STYLE_GUIDE.inkMutedLight : STYLE_GUIDE.inkMutedDark,
                marginLeft: 8,
              }}
            >
              {dateLabel}
            </span>
          )}
        </div>
      </div>
    </AbsoluteFill>
  );
};
