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
import { resolveTransitionPresentation } from "../longform/CustomTransitions";
import { CameraMotion, VisualMode, WordTiming } from "../types";
import { KineticMotionBeat } from "./KineticMotionBeat";
import { SceneTransitionSfxLayer } from "./SfxTriggers";
import { normalizeSceneWordTimings } from "./wordSync";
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

/** Animated diagonal accent sweep bar synced to each beat transition. */
const TransitionAccentSweep: React.FC<{
  sceneStarts: number[];
  accent: string;
}> = ({ sceneStarts, accent }) => {
  const frame = useCurrentFrame();

  let nearestDelta = 999;
  for (let i = 1; i < sceneStarts.length; i++) {
    const d = frame - sceneStarts[i];
    if (Math.abs(d) < Math.abs(nearestDelta)) {
      nearestDelta = d;
    }
  }
  if (Math.abs(nearestDelta) > 8) return null;

  const progress = interpolate(nearestDelta, [-8, 8], [-25, 125], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const opacity = interpolate(Math.abs(nearestDelta), [0, 8], [0.75, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill style={{ pointerEvents: "none", zIndex: 46, overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          top: "-10%",
          left: `${progress.toFixed(1)}%`,
          width: 44,
          height: "120%",
          background: `linear-gradient(180deg, transparent 0%, ${accent} 35%, #FFFFFF 50%, ${accent} 65%, transparent 100%)`,
          transform: "skewX(-16deg)",
          opacity,
          boxShadow: `0 0 36px ${accent}`,
        }}
      />
    </AbsoluteFill>
  );
};

export const StoryboardComposition: React.FC<StoryboardCompositionProps> = ({
  scenes,
  category,
  ctaQuestion,
  ctaPoll,
  newsPhotoFile,
  brollFile,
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

  const catLabel =
    category === "VISA_LAW" ? "VISA & LAW" : String(category || "AUSTRALIA").toUpperCase();
  const badgePop = spring({
    frame: Math.max(0, frame - (sceneStarts[activeIdx] || 0)),
    fps,
    config: { damping: 14, stiffness: 230, mass: 0.55 },
  });

  return (
    <AbsoluteFill style={{ backgroundColor: "#060B17" }}>
      {/* Optional Legacy Single Audio Fallback */}
      {fallbackAudioFile && !safeScenes.some((s) => s.audioFile) && (
        <Audio src={staticFile(fallbackAudioFile)} volume={1.0} />
      )}

      {/* Voice-Reactive Ducked Ambient News BGM Bed */}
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

      {/* Frame-Synced Transition Whoosh & Per-Beat Semantic SFX Hits */}
      <SceneTransitionSfxLayer
        scenes={safeScenes}
        sceneStarts={sceneStarts}
        transitionFrames={STORYBOARD_TRANSITION_FRAMES}
        sfxFiles={sfxFiles}
        gainScale={1.0}
      />

      {/* Full-Bleed 1080x1920 Kinetic Motion Graphics Beats with Directional Transitions */}
      <TransitionSeries>
        {safeScenes.map((scene, idx) => (
          <React.Fragment key={`kmg-beat-${idx}`}>
            {idx > 0 && (
              <TransitionSeries.Transition
                presentation={resolveTransitionPresentation(scene.transition_in, idx)}
                timing={linearTiming({ durationInFrames: STORYBOARD_TRANSITION_FRAMES })}
              />
            )}
            <TransitionSeries.Sequence durationInFrames={sceneDurations[idx]}>
              <AbsoluteFill>
                {scene.audioFile && <Audio src={staticFile(scene.audioFile)} volume={1.0} />}
                <KineticMotionBeat
                  scene={scene}
                  sceneIdx={idx}
                  totalScenes={safeScenes.length}
                  newsPhotoFile={newsPhotoFile}
                  brollFile={scene.brollFile || brollFile}
                  ctaQuestionFallback={ctaQuestion}
                  ctaPollFallback={ctaPoll}
                />
              </AbsoluteFill>
            </TransitionSeries.Sequence>
          </React.Fragment>
        ))}
      </TransitionSeries>

      {/* Animated Diagonal Accent Sweep Synced to Beat Transitions */}
      <TransitionAccentSweep sceneStarts={sceneStarts} accent={activePalette.accent} />

      {/* Top Segmented Kinetic Progress Bar */}
      <div
        style={{
          position: "absolute",
          top: 28,
          left: 48,
          right: 112,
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
              key={`kbar-${idx}`}
              style={{
                flex: 1,
                height: isActiveSeg ? 7 : 5,
                borderRadius: 999,
                background: "rgba(255, 255, 255, 0.22)",
                overflow: "hidden",
                boxShadow: isActiveSeg ? `0 0 12px ${activePalette.accent}` : undefined,
              }}
            >
              <div
                style={{
                  width: `${(fillRatio * 100).toFixed(2)}%`,
                  height: "100%",
                  borderRadius: 999,
                  background: isActiveSeg ? activePalette.accent : segPalette.accent,
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Minimal Floating Top Brand Watermark + Category Tag (NO heavy boxed header) */}
      <div
        style={{
          position: "absolute",
          top: 56,
          left: 48,
          right: 112,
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
            gap: 10,
            textShadow: "0 4px 16px rgba(0,0,0,0.85)",
          }}
        >
          <div
            style={{
              width: 11,
              height: 11,
              borderRadius: "50%",
              background: activePalette.accent,
              boxShadow: `0 0 14px ${activePalette.accent}`,
            }}
          />
          <span
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 900,
              fontSize: 24,
              letterSpacing: "0.09em",
              color: "#FFFFFF",
            }}
          >
            OZ UNPACKED
          </span>
        </div>

        <div
          style={{
            padding: "6px 16px",
            borderRadius: 999,
            background: activePalette.accent,
            color: activePalette.accentFg,
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 18,
            letterSpacing: "0.08em",
            boxShadow: `0 6px 20px ${activePalette.accent}66`,
            transform: `scale(${(0.92 + badgePop * 0.08).toFixed(3)})`,
          }}
        >
          {catLabel}
        </div>
      </div>
    </AbsoluteFill>
  );
};
