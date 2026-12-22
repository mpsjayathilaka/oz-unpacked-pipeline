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
  extractSceneStatCallout,
  FloatingPropCollage,
  InteractiveAusMap,
  LiveLineChart,
  PhysicsCoinGate,
  SplitTimeline,
  StatPopChip,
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
  buildIndexedCaptionChunks,
  findKeywordBeatFrame,
  getActiveWordIndex,
  isSpeechActiveAtMs,
  normalizeSceneWordTimings,
} from "./wordSync";
import {
  CtaPoll,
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
  ctaPoll?: CtaPoll | null;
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

/** Lower-third word-by-word subtitles driven by exact `word_timings` active word indices inside the Reels/Shorts safe zone. */
const SceneLowerThirdCaptions: React.FC<{
  scene: StoryboardScene;
  isLight: boolean;
  accent: string;
  accentFg: string;
}> = ({ scene, isLight, accent, accentFg }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentMs = (frame / fps) * 1000;

  const { words, chunks } = useMemo(() => {
    const normWords = normalizeSceneWordTimings(scene, fps);
    return {
      words: normWords,
      chunks: buildIndexedCaptionChunks(normWords, 4, 24),
    };
  }, [scene, fps]);

  const activeWordIdx = getActiveWordIndex(words, currentMs);
  if (activeWordIdx < 0 || chunks.length === 0) return null;

  const activeChunkIdx = chunks.findIndex((c) =>
    c.words.some((w) => w.globalIndex === activeWordIdx)
  );
  if (activeChunkIdx < 0) return null;

  const chunk = chunks[activeChunkIdx];
  const chunkStartFrame = Math.floor((chunk.start_ms / 1000) * fps);
  const pop = spring({
    frame: Math.max(0, frame - chunkStartFrame),
    fps,
    config: { damping: 14, stiffness: 250, mass: 0.5 },
  });

  return (
    <div
      style={{
        position: "absolute",
        left: 44,
        right: 124, // Safe of Reels/Shorts right-side icon stack
        top: 1340, // Safe lower-third zone directly below StatPopChip dock & 422px above bottom edge
        height: 158,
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
        {chunk.words.map((w) => {
          const isSpoken = w.globalIndex === activeWordIdx;
          const isPast = w.globalIndex < activeWordIdx;
          const wordPop = isSpoken
            ? spring({
                frame: Math.max(0, frame - w.startFrame),
                fps,
                config: { damping: 12, stiffness: 280, mass: 0.45 },
              })
            : 0;
          const baseColor = isLight
            ? isPast
              ? STYLE_GUIDE.navy
              : "rgba(15, 23, 42, 0.72)"
            : isPast
            ? "#FFFFFF"
            : "rgba(248, 250, 252, 0.75)";
          return (
            <span
              key={`cap-${activeChunkIdx}-${w.globalIndex}`}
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
                transform: isSpoken ? `scale(${(0.95 + wordPop * 0.08).toFixed(3)})` : undefined,
              }}
            >
              {w.word}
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
  category: string;
  newsPhotoFile?: string;
  brollFile?: string;
  visualMode?: VisualMode;
  keyTakeaway?: string;
  cameraMotion: CameraMotion;
  ctaQuestionFallback: string;
  ctaPollFallback?: CtaPoll | null;
  sfxFiles?: SfxFileMap;
}> = ({
  scene,
  sceneIdx,
  category,
  newsPhotoFile,
  brollFile,
  visualMode,
  keyTakeaway,
  cameraMotion,
  ctaQuestionFallback,
  ctaPollFallback,
  sfxFiles,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = getScenePalette(scene.bg_theme, scene.accent_color);
  const currentMs = (frame / fps) * 1000;
  const sceneWords = useMemo(() => normalizeSceneWordTimings(scene, fps), [scene, fps]);

  const isSpeaking = isSpeechActiveAtMs(
    sceneWords,
    currentMs,
    (scene.durationSec || scene.duration_sec || 6) * 1000
  );

  const advProps = {
    scene,
    palette,
    isSpeaking,
    topicTitle: keyTakeaway || scene.on_screen_data.headline || "Oz Unpacked",
    ctaQuestionFallback,
    sfxFiles,
    category,
  };

  const effectiveBrollFile = scene.brollFile || brollFile || "";
  const moduleProps = {
    scene,
    palette,
    isSpeaking,
    newsPhotoFile,
    brollFile: effectiveBrollFile,
    visualMode,
    keyTakeaway,
    cameraMotion,
    ctaQuestionFallback,
    ctaPollFallback,
    category,
    sfxFiles,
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
    (Boolean(newsPhotoFile) || Boolean(effectiveBrollFile));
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

  // Auto-detect up to 1 prominent floating numeric StatPopChip per beat (skip if MediaKenBurns already shows LIVE METRIC)
  const detectedStat = useMemo(() => {
    if (isPhotoScene && scene.on_screen_data?.primary_stat) return null;
    return extractSceneStatCallout(scene);
  }, [scene, isPhotoScene]);

  const statTriggerFrame = useMemo(() => {
    if (!detectedStat) return 10;
    return findKeywordBeatFrame(
      sceneWords,
      [detectedStat.rawText, detectedStat.label],
      10,
      { minFrame: 6, maxFrame: 48 }
    );
  }, [detectedStat, sceneWords]);

  return (
    <AbsoluteFill style={{ backgroundColor: palette.bg, overflow: "hidden" }}>
      {/* Scene Audio Track */}
      {scene.audioFile && <Audio src={staticFile(scene.audioFile)} volume={1.0} />}

      {/* Hybrid News Photo / B-Roll OR Advanced Motion Graphics inside responsive Virtual Camera + 3-Layer Parallax */}
      {isPhotoScene ? (
        <CameraStage
          palette={palette}
          cameraMove={cameraMove}
          backgroundMedia={content}
          isOpeningHook={sceneIdx === 0}
        >
          <div />
        </CameraStage>
      ) : (
        <CameraStage
          palette={palette}
          cameraMove={cameraMove}
          isOpeningHook={sceneIdx === 0}
        >
          {content}
        </CameraStage>
      )}

      {/* Auto-Detected Floating StatPopChip (max 1 per beat, safely above subtitles & 900px clear of SamRig) */}
      {detectedStat && (
        <div
          style={{
            position: "absolute",
            left: 44,
            right: 124,
            top: 1264,
            height: 66,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 44,
            pointerEvents: "none",
          }}
        >
          <StatPopChip
            callout={detectedStat}
            isLight={isPhotoScene ? false : palette.isLight}
            triggerFrame={statTriggerFrame}
          />
        </div>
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
  ctaPoll,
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
    Math.max(30, Number(s.durationInFrames) || Math.ceil((Number(s.duration_sec) || 6) * fps))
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
    (Boolean(newsPhotoFile) || Boolean(activeScene?.brollFile) || Boolean(brollFile));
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
      for (const w of normalizeSceneWordTimings(safeScenes[i], fps)) {
        raw.push({
          start: Math.max(0, baseSec + w.startSec),
          end: Math.max(baseSec + w.startSec + 0.08, baseSec + w.endSec),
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

  const resolveSceneIndicator = (
    sc: StoryboardScene | undefined,
    idx: number,
    total: number
  ): string => {
    if (idx === 0) return "HOOK";
    if (idx >= total - 1 || sc?.visual_module === "StampOutro") return "TAKEAWAY";
    const rawLbl = String(sc?.chapter_label || "").trim();
    const words = rawLbl.split(/\s+/).filter(Boolean);
    if (words.length >= 1 && words.length <= 2 && rawLbl.length <= 12) {
      return rawLbl.toUpperCase();
    }
    const middleCycle = ["FACTS", "IMPACT", "KEY DATA", "DETAILS", "OUTLOOK"];
    return middleCycle[(idx - 1) % middleCycle.length];
  };

  const activeSceneIndicator = resolveSceneIndicator(
    activeScene,
    activeIdx,
    safeScenes.length
  );
  const indicatorPop = spring({
    frame: Math.max(0, frame - (sceneStarts[activeIdx] || 0)),
    fps,
    config: { damping: 14, stiffness: 230, mass: 0.55 },
  });

  // Seamless loop-friendly fade/whip transition on the final 10 frames back toward #0F172A opening tone
  const loopFrames = 10;
  const loopStartFrame = Math.max(0, durationInFrames - loopFrames);
  const loopProgress = interpolate(
    frame,
    [loopStartFrame, Math.max(loopStartFrame + 1, durationInFrames - 1)],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );
  const loopEase = loopProgress * loopProgress;
  const openingPalette = getScenePalette(
    safeScenes[0]?.bg_theme || "navy",
    safeScenes[0]?.accent_color || "mint"
  );

  const catLabel =
    category === "VISA_LAW" ? "VISA & LAW" : String(category || "AUSTRALIA").toUpperCase();

  // First-2-second (frames 0-60) Category-Matched Hook Badge Pulse
  const rawCatUpper = String(category || "AUSTRALIA").toUpperCase();
  const hookBadgeLabel = rawCatUpper.includes("BREAKING")
    ? "BREAKING"
    : rawCatUpper.includes("WEATHER")
    ? "WEATHER ALERT"
    : rawCatUpper.includes("FINANCE") || rawCatUpper.includes("COST") || rawCatUpper.includes("TAX")
    ? "MONEY ALERT"
    : rawCatUpper.includes("VISA") || rawCatUpper.includes("LAW")
    ? "NEW RULE"
    : "KEY SHIFT";
  const isHookWindow = activeIdx === 0 && frame < 60;
  const hookPulseCycle = (frame % 26) / 26;
  const hookBadgeScale = isHookWindow
    ? 1 + 0.075 * Math.sin(Math.min(1, frame / 54) * Math.PI * 3) * (1 - frame / 60)
    : 1;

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
      <AbsoluteFill
        style={{
          transform:
            loopProgress > 0
              ? `scale(${(1 + loopEase * 0.055).toFixed(4)}) translate3d(${(-loopEase * 24).toFixed(1)}px, 0, 0)`
              : undefined,
          transformOrigin: "50% 48%",
        }}
      >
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
                  category={category}
                  newsPhotoFile={newsPhotoFile}
                  brollFile={brollFile}
                  visualMode={visualMode}
                  keyTakeaway={keyTakeaway}
                  cameraMotion={cameraMotion}
                  ctaQuestionFallback={ctaQuestion}
                  ctaPollFallback={ctaPoll}
                  sfxFiles={sfxFiles}
                />
              </TransitionSeries.Sequence>
            </React.Fragment>
          ))}
        </TransitionSeries>
      </AbsoluteFill>

      {/* Top Segmented Story Progress Bar (One Pill Per Scene, Filled With Active Scene Accent) */}
      <div
        style={{
          position: "absolute",
          top: 24,
          left: 44,
          right: 120,
          display: "flex",
          alignItems: "center",
          gap: 8,
          zIndex: 50,
          pointerEvents: "none",
        }}
      >
        {safeScenes.map((sc, idx) => {
          const segStart = sceneStarts[idx] || 0;
          const segEnd =
            idx < safeScenes.length - 1
              ? sceneStarts[idx + 1] || segStart + sceneDurations[idx]
              : durationInFrames;
          const segSpan = Math.max(1, segEnd - segStart);
          const fillRatio =
            frame >= segEnd
              ? 1
              : frame <= segStart
              ? 0
              : Math.max(0, Math.min(1, (frame - segStart) / segSpan));
          const segPalette = getScenePalette(sc.bg_theme, sc.accent_color);
          const isActiveSeg = idx === activeIdx;

          return (
            <div
              key={`seg-bar-${idx}`}
              style={{
                flex: 1,
                height: isActiveSeg ? 8 : 6.5,
                borderRadius: 999,
                background: isLightHeader
                  ? "rgba(15, 23, 42, 0.14)"
                  : "rgba(248, 250, 252, 0.22)",
                overflow: "hidden",
                boxShadow: isActiveSeg ? `0 0 12px ${activePalette.accentSoft}` : undefined,
              }}
            >
              <div
                style={{
                  width: `${(fillRatio * 100).toFixed(2)}%`,
                  height: "100%",
                  borderRadius: 999,
                  background: isActiveSeg ? activePalette.accent : segPalette.accent,
                  opacity: isActiveSeg ? 1 : 0.82,
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Minimal Adaptive Top Brand Header + Compact Scene Indicator (ZERO SOURCE/PHOTO overlays) */}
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
          <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
            {/* Concentric glowing pulse halo during the first-2s pattern-interrupt hook */}
            {isHookWindow && (
              <div
                style={{
                  position: "absolute",
                  inset: -4,
                  borderRadius: 999,
                  border: `2.5px solid ${activePalette.accent}`,
                  transform: `scale(${(1 + hookPulseCycle * 0.32).toFixed(3)})`,
                  opacity: Math.max(0, (1 - hookPulseCycle) * 0.85 * (1 - frame / 68)),
                  pointerEvents: "none",
                }}
              />
            )}
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "9px 18px",
                borderRadius: 999,
                background: activePalette.accent,
                color: activePalette.accentFg,
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 19,
                letterSpacing: "0.07em",
                boxShadow: isHookWindow
                  ? `0 0 22px ${activePalette.accent}, inset 0 1px 0 rgba(255,255,255,0.40)`
                  : "inset 0 1px 0 rgba(255,255,255,0.28)",
                transform: `scale(${hookBadgeScale.toFixed(4)})`,
              }}
            >
              {isHookWindow && (
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: "50%",
                    background: activePalette.accentFg,
                    opacity: 0.45 + 0.55 * Math.abs(Math.sin(frame * 0.35)),
                    display: "inline-block",
                  }}
                />
              )}
              {isHookWindow ? hookBadgeLabel : catLabel}
            </div>
          </div>

          {/* Compact 1-2 Word Scene Indicator (e.g., HOOK, FACTS, IMPACT, TAKEAWAY) */}
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              padding: "9px 15px",
              borderRadius: 999,
              background: isLightHeader
                ? "rgba(255, 255, 255, 0.92)"
                : "rgba(15, 23, 42, 0.84)",
              border: isLightHeader
                ? "1.5px solid rgba(15, 23, 42, 0.16)"
                : "1.5px solid rgba(248, 250, 252, 0.20)",
              boxShadow: isLightHeader
                ? "0 4px 14px rgba(15, 23, 42, 0.08)"
                : "0 6px 16px rgba(0, 0, 0, 0.32)",
              transform: `scale(${(0.92 + indicatorPop * 0.08).toFixed(3)})`,
            }}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                background: activePalette.accent,
                display: "inline-block",
              }}
            />
            <span
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 16,
                letterSpacing: "0.08em",
                color: isLightHeader ? STYLE_GUIDE.navy : "#F8FAFC",
              }}
            >
              {activeSceneIndicator}
            </span>
          </div>
        </div>
      </div>

      {/* Seamless Loop-Ready Outro Whip/Fade Back Toward #0F172A Opening Visual Tone (Final 10 Frames) */}
      {loopProgress > 0 && (
        <AbsoluteFill style={{ zIndex: 60, pointerEvents: "none", overflow: "hidden" }}>
          <AbsoluteFill
            style={{
              background: `radial-gradient(circle at 50% 35%, ${openingPalette.accentSoft} 0%, ${STYLE_GUIDE.navy} 68%, ${STYLE_GUIDE.navyDeep} 100%)`,
              opacity: loopEase * 0.92,
            }}
          />
          <div
            style={{
              position: "absolute",
              top: -160,
              bottom: -160,
              left: interpolate(loopProgress, [0, 1], [1180, -320]),
              width: 240,
              background: `linear-gradient(90deg, transparent, ${openingPalette.accent}, transparent)`,
              transform: "skewX(-20deg)",
              opacity: Math.sin(loopProgress * Math.PI) * 0.42,
            }}
          />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
