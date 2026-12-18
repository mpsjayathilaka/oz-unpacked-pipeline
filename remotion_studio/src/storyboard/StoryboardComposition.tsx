import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Audio,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import {
  AnimatedBarRace,
  CardFanDeck,
  FloatingPropCollage,
  InteractiveAusMap,
  LiveLineChart,
  PhysicsCoinGate,
  SplitTimeline,
} from "../longform/AdvancedModules";
import { CameraStage } from "../longform/CameraStage";
import { resolveTransitionPresentation } from "../longform/CustomTransitions";
import { CameraMotion, VisualMode, WordTiming } from "../types";
import {
  ChecklistBoosters,
  ComparisonBars,
  FlippingCards,
  HookGate,
  LeaderboardMeter,
  MediaKenBurns,
  StampOutro,
} from "./LegoModules";
import { SceneTransitionSfxLayer } from "./SfxTriggers";
import {
  getScenePalette,
  SfxFileMap,
  STORYBOARD_TRANSITION_FRAMES,
  StoryboardScene,
  STYLE_GUIDE,
} from "./types";

interface StoryboardCompositionProps {
  scenes: StoryboardScene[];
  category: string;
  ctaQuestion: string;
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

interface CaptionChunk {
  words: WordTiming[];
  start: number;
  end: number;
}

function buildChunks(words: WordTiming[]): CaptionChunk[] {
  const chunks: CaptionChunk[] = [];
  let cur: WordTiming[] = [];
  let chars = 0;
  for (const w of words) {
    const nextChars = chars + w.text.length + (cur.length ? 1 : 0);
    if (cur.length >= 4 || (cur.length >= 3 && nextChars > 24)) {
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
    if (chunks[i + 1].start - chunks[i].end < 0.3) {
      chunks[i].end = chunks[i + 1].start;
    }
  }
  return chunks;
}

/** Lower-third word-by-word subtitles strictly inside the Reels/Shorts safe zone. */
const SceneLowerThirdCaptions: React.FC<{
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
              const dur = Math.max(2, scene.durationSec || scene.duration_sec || 6);
              const per = dur / Math.max(1, arr.length);
              return { text, start: idx * per, end: (idx + 1) * per };
            });
    return buildChunks(words);
  }, [scene]);

  const activeIdx = chunks.findIndex(
    (c) => localTime >= c.start - 0.04 && localTime <= c.end + 0.12
  );
  if (activeIdx < 0) return null;

  const chunk = chunks[activeIdx];
  const chunkStartFrame = Math.floor(chunk.start * fps);
  const pop = spring({
    frame: Math.max(0, frame - chunkStartFrame),
    fps,
    config: { damping: 14, stiffness: 250, mass: 0.5 },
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
        left: 44,
        right: 124, // Safe of Reels/Shorts right-side icon stack
        top: 1320, // Safe lower-third zone well above Reels/Shorts bottom UI
        height: 165,
        display: "flex",
        alignItems: "center",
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
          gap: "6px 12px",
          padding: "16px 28px",
          borderRadius: 22,
          background: isLight
            ? "rgba(255, 255, 255, 0.96)"
            : "rgba(7, 13, 27, 0.92)",
          border: `2.5px solid ${accent}`,
          boxShadow: isLight
            ? "0 14px 34px rgba(15, 23, 42, 0.14)"
            : "0 16px 38px rgba(0, 0, 0, 0.58)",
          transform: `scale(${0.93 + pop * 0.07})`,
          maxWidth: 904,
        }}
      >
        {chunk.words.map((w, idx) => {
          const isSpoken = idx === spokenIdx;
          const isPast = idx < spokenIdx;
          const baseColor = isLight
            ? isPast
              ? STYLE_GUIDE.navy
              : "rgba(15, 23, 42, 0.72)"
            : isPast
            ? "#FFFFFF"
            : "rgba(248, 250, 252, 0.75)";
          return (
            <span
              key={`${activeIdx}-${idx}`}
              style={{
                fontFamily: STYLE_GUIDE.fontBody,
                fontWeight: 700,
                fontSize: 40,
                lineHeight: 1.12,
                padding: isSpoken ? "4px 14px" : "4px 4px",
                borderRadius: 12,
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

/** Single 9:16 scene wrapped inside responsive Virtual Camera + 3-Layer Depth Parallax (`CameraStage`). */
const StoryboardSceneCanvas: React.FC<{
  scene: StoryboardScene;
  sceneIdx: number;
  newsPhotoFile?: string;
  brollFile?: string;
  visualMode?: VisualMode;
  keyTakeaway?: string;
  cameraMotion: CameraMotion;
  ctaQuestionFallback: string;
  sfxFiles?: SfxFileMap;
}> = ({
  scene,
  sceneIdx,
  newsPhotoFile,
  brollFile,
  visualMode,
  keyTakeaway,
  cameraMotion,
  ctaQuestionFallback,
  sfxFiles,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = getScenePalette(scene.bg_theme, scene.accent_color);
  const localSec = frame / fps;

  const isSpeaking =
    scene.wordTimings && scene.wordTimings.length > 0
      ? scene.wordTimings.some(
          (w) => localSec >= w.start - 0.05 && localSec <= w.end + 0.08
        )
      : localSec < (scene.durationSec || scene.duration_sec || 6);

  const advProps = {
    scene,
    palette,
    isSpeaking,
    topicTitle: keyTakeaway || scene.on_screen_data.headline || "Oz Unpacked",
    ctaQuestionFallback,
    sfxFiles,
  };

  const moduleProps = {
    scene,
    palette,
    isSpeaking,
    newsPhotoFile,
    brollFile,
    visualMode,
    keyTakeaway,
    cameraMotion,
    ctaQuestionFallback,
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
      content = <HookGate {...moduleProps} />;
      break;
    case "ComparisonBars":
      content = <ComparisonBars {...moduleProps} />;
      break;
    case "FlippingCards":
      content = <FlippingCards {...moduleProps} />;
      break;
    case "ChecklistBoosters":
      content = <ChecklistBoosters {...moduleProps} />;
      break;
    case "LeaderboardMeter":
      content = <LeaderboardMeter {...moduleProps} />;
      break;
    case "MediaKenBurns":
      content = <MediaKenBurns {...moduleProps} />;
      break;
    case "StampOutro":
    default:
      content = <StampOutro {...moduleProps} />;
      break;
  }

  const hasPhotoOrVideo =
    visualMode !== "editorial_typographic" &&
    (Boolean(newsPhotoFile) || Boolean(brollFile));
  const isPhotoScene = scene.visual_module === "MediaKenBurns" && hasPhotoOrVideo;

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
      {/* Scene Audio Track */}
      {scene.audioFile && <Audio src={staticFile(scene.audioFile)} volume={1.0} />}

      {/* Hybrid News Photo / B-Roll OR Advanced Motion Graphics inside responsive Virtual Camera + 3-Layer Parallax */}
      {isPhotoScene ? (
        <CameraStage palette={palette} cameraMove={cameraMove} backgroundMedia={content}>
          <div />
        </CameraStage>
      ) : (
        <CameraStage palette={palette} cameraMove={cameraMove}>
          {content}
        </CameraStage>
      )}

      {/* Bold Word-by-Word Highlighted Lower-Third Subtitles inside Safe Zone */}
      <SceneLowerThirdCaptions
        scene={scene}
        isLight={isPhotoScene ? false : palette.isLight}
        accent={palette.accent}
        accentFg={palette.accentFg}
      />
    </AbsoluteFill>
  );
};

export const StoryboardComposition: React.FC<StoryboardCompositionProps> = ({
  scenes,
  category,
  ctaQuestion,
  keyTakeaway,
  newsPhotoFile,
  brollFile,
  visualMode,
  cameraMotion,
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

  const activeScene = safeScenes[activeIdx];
  const hasAnyMedia =
    visualMode !== "editorial_typographic" &&
    (Boolean(newsPhotoFile) || Boolean(brollFile));
  const isLightHeader =
    activeScene?.bg_theme === "alabaster" &&
    !(activeScene?.visual_module === "MediaKenBurns" && hasAnyMedia);
  const activePalette = getScenePalette(
    activeScene?.bg_theme || "navy",
    activeScene?.accent_color || "mint"
  );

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
    Math.max(2, (frame / Math.max(1, durationInFrames - 1)) * 100)
  );

  const catLabel =
    category === "VISA_LAW" ? "VISA & LAW" : String(category || "AUSTRALIA").toUpperCase();

  return (
    <AbsoluteFill style={{ backgroundColor: STYLE_GUIDE.navy }}>
      {/* Optional Legacy Single Audio Fallback */}
      {fallbackAudioFile && !safeScenes.some((s) => s.audioFile) && (
        <Audio src={staticFile(fallbackAudioFile)} volume={1.0} />
      )}

      {/* Voice-Reactive Ducked Ambient News BGM Bed (pre-ducked via FFmpeg sidechaincompress or live envelope fallback) */}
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
            const gain = idleVol - (idleVol - duckVol) * duckDepth;
            return gain * fadeIn * fadeOut;
          }}
        />
      )}

      {/* Frame-Synced Transition Whoosh & Per-Scene Semantic SFX Hits */}
      <SceneTransitionSfxLayer
        scenes={safeScenes}
        sceneStarts={sceneStarts}
        transitionFrames={STORYBOARD_TRANSITION_FRAMES}
        sfxFiles={sfxFiles}
        gainScale={1.0}
      />

      {/* Fast-Paced Alternating Scenes with 5 Non-Repeating Beat-Driven Custom Transitions */}
      <TransitionSeries>
        {safeScenes.map((scene, idx) => (
          <React.Fragment key={`sb-scene-${idx}`}>
            {idx > 0 && (
              <TransitionSeries.Transition
                presentation={resolveTransitionPresentation(scene.transition_in, idx)}
                timing={linearTiming({ durationInFrames: STORYBOARD_TRANSITION_FRAMES })}
              />
            )}
            <TransitionSeries.Sequence durationInFrames={sceneDurations[idx]}>
              <StoryboardSceneCanvas
                scene={scene}
                sceneIdx={idx}
                newsPhotoFile={newsPhotoFile}
                brollFile={brollFile}
                visualMode={visualMode}
                keyTakeaway={keyTakeaway}
                cameraMotion={cameraMotion}
                ctaQuestionFallback={ctaQuestion}
                sfxFiles={sfxFiles}
              />
            </TransitionSeries.Sequence>
          </React.Fragment>
        ))}
      </TransitionSeries>

      {/* Minimal Adaptive Top Brand Header (ZERO SOURCE/PHOTO overlays) */}
      <div
        style={{
          position: "absolute",
          top: 56,
          left: 44,
          right: 120,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          zIndex: 48,
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 11,
            padding: "10px 22px",
            borderRadius: 999,
            background: isLightHeader ? "#FFFFFF" : "rgba(15, 23, 42, 0.90)",
            border: `2px solid ${activePalette.accent}`,
            boxShadow: isLightHeader
              ? "0 6px 18px rgba(15, 23, 42, 0.10)"
              : "0 8px 22px rgba(0, 0, 0, 0.42)",
          }}
        >
          <div style={{ width: 11, height: 11, borderRadius: "50%", background: activePalette.accent }} />
          <span
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 22,
              letterSpacing: "0.06em",
              color: isLightHeader ? STYLE_GUIDE.navy : "#FFFFFF",
            }}
          >
            OZ UNPACKED
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div
            style={{
              padding: "9px 18px",
              borderRadius: 999,
              background: activePalette.accent,
              color: activePalette.accentFg,
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 19,
              letterSpacing: "0.07em",
            }}
          >
            {catLabel}
          </div>
          <div
            style={{
              padding: "9px 14px",
              borderRadius: 999,
              background: isLightHeader
                ? "rgba(15, 23, 42, 0.08)"
                : "rgba(15, 23, 42, 0.78)",
              border: isLightHeader
                ? "1.5px solid rgba(15, 23, 42, 0.16)"
                : "1.5px solid rgba(248, 250, 252, 0.18)",
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 18,
              color: isLightHeader ? STYLE_GUIDE.navy : "#E2E8F0",
            }}
          >
            {String(activeIdx + 1).padStart(2, "0")}/{String(safeScenes.length).padStart(2, "0")}
          </div>
        </div>
      </div>

      {/* Slim Bottom Safe-Zone Progress Bar */}
      <div
        style={{
          position: "absolute",
          left: 44,
          right: 124,
          top: 1512,
          zIndex: 48,
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            height: 8,
            borderRadius: 999,
            background: isLightHeader
              ? "rgba(15, 23, 42, 0.14)"
              : "rgba(248, 250, 252, 0.18)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${progressPct}%`,
              height: "100%",
              borderRadius: 999,
              background: activePalette.accent,
            }}
          />
        </div>
      </div>
    </AbsoluteFill>
  );
};
