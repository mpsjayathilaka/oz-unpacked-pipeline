import React from "react";
import {
  AbsoluteFill,
  Audio,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { slide as slideTransition } from "@remotion/transitions/slide";
import { wipe as wipeTransition } from "@remotion/transitions/wipe";
import { COLORS, FONTS } from "../types";
import type { StoryboardScene } from "../storyboard/types";
import { LongformSceneView } from "./LongformSceneView";
import { WidescreenStoryboardComposition } from "./WidescreenStoryboardComposition";
import {
  getThemePalette,
  LONGFORM_TRANSITION_FRAMES,
  OzLongformProps,
} from "./types";

export const OzLongformComposition: React.FC<OzLongformProps> = (props) => {
  const sbFromProp = Array.isArray(props.storyboardScenes)
    ? props.storyboardScenes
    : [];
  const sbFromScenes =
    sbFromProp.length === 0 &&
    Array.isArray(props.scenes) &&
    props.scenes.some((s) => Boolean((s as unknown as StoryboardScene)?.visual_module))
      ? (props.scenes as unknown as StoryboardScene[])
      : [];

  const activeStoryboard = sbFromProp.length > 0 ? sbFromProp : sbFromScenes;

  if (activeStoryboard.length > 0) {
    return (
      <WidescreenStoryboardComposition
        scenes={activeStoryboard}
        category={props.category || "Australia"}
        topicTitle={props.topic_title || "Oz Unpacked Explainer"}
        ctaQuestion={props.ctaQuestion || "What is your take on this?"}
        mediaPhotoFile={props.mediaPhotoFile}
        visualMode={props.visualMode}
        bgmFile={props.bgmFile}
        bgmPreDucked={props.bgmPreDucked}
        sfxFiles={
          props.sfxFiles ||
          (props.whooshFile || props.popFile
            ? { whoosh: props.whooshFile, pop: props.popFile }
            : undefined)
        }
        dateLabel={props.dateLabel || ""}
      />
    );
  }

  return <LegacyLongformComposition {...props} />;
};

const LegacyLongformComposition: React.FC<OzLongformProps> = ({
  category,
  theme_accent,
  scenes,
  bgmFile,
  whooshFile,
  dateLabel,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const theme = getThemePalette(theme_accent || "teal");

  const safeScenes = scenes || [];
  const sceneStarts: number[] = [];
  let cursor = 0;
  for (let i = 0; i < safeScenes.length; i++) {
    sceneStarts.push(cursor);
    cursor += safeScenes[i].durationInFrames - (i < safeScenes.length - 1 ? LONGFORM_TRANSITION_FRAMES : 0);
  }

  const speechSegments = React.useMemo(() => {
    const raw: Array<{ start: number; end: number }> = [];
    for (let i = 0; i < safeScenes.length; i++) {
      const baseSec = sceneStarts[i] / fps;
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

  let activeIdx = 0;
  for (let i = 0; i < sceneStarts.length; i++) {
    if (frame >= sceneStarts[i]) activeIdx = i;
  }

  const progressPct = Math.min(100, Math.max(0, (frame / Math.max(1, durationInFrames - 1)) * 100));
  const driftX = (frame * 0.35) % 80;
  const driftY = (frame * 0.2) % 80;

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bgNavy }}>
      {/* Living 16:9 Studio Grid + Ambient Glows */}
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(circle at 18% 18%, rgba(20, 184, 166, 0.16) 0%, transparent 45%), radial-gradient(circle at 84% 78%, rgba(245, 158, 11, 0.14) 0%, transparent 45%), linear-gradient(160deg, #070C18 0%, #0F172A 55%, #0B1325 100%)",
        }}
      />
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(rgba(148, 163, 184, 0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(148, 163, 184, 0.06) 1px, transparent 1px)",
          backgroundSize: "80px 80px",
          backgroundPosition: `${driftX}px ${driftY}px`,
        }}
      />

      {/* Voice-Reactive Ambient BGM Bed (ducks smoothly to 4% during narration, swells gently to 10.5% during chapter pauses) */}
      {bgmFile && (
        <Audio
          src={staticFile(bgmFile)}
          volume={(f) => {
            const fadeIn = interpolate(f, [0, 20], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
            const fadeOut = interpolate(f, [Math.max(0, durationInFrames - 25), durationInFrames], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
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

      {/* Transition Whoosh SFX between scenes */}
      {whooshFile &&
        sceneStarts.slice(1).map((startF, i) => (
          <Sequence key={`lf-whoosh-${i}`} from={Math.max(0, startF - 2)} durationInFrames={20}>
            <Audio src={staticFile(whooshFile)} volume={0.18} />
          </Sequence>
        ))}

      {/* 6 Frame-Synced Scenes with Per-Scene Audio */}
      <TransitionSeries>
        {safeScenes.map((scene, idx) => (
          <React.Fragment key={`lf-scene-${idx}`}>
            {idx > 0 &&
              (idx % 2 === 1 ? (
                <TransitionSeries.Transition
                  presentation={slideTransition({ direction: "from-right" })}
                  timing={linearTiming({ durationInFrames: LONGFORM_TRANSITION_FRAMES })}
                />
              ) : (
                <TransitionSeries.Transition
                  presentation={wipeTransition({ direction: "from-left" })}
                  timing={linearTiming({ durationInFrames: LONGFORM_TRANSITION_FRAMES })}
                />
              ))}
            <TransitionSeries.Sequence durationInFrames={scene.durationInFrames}>
              {scene.audioFile && <Audio src={staticFile(scene.audioFile)} volume={1.0} />}
              <LongformSceneView scene={scene} sceneIndex={idx} theme={theme} />
            </TransitionSeries.Sequence>
          </React.Fragment>
        ))}
      </TransitionSeries>

      {/* Top Overall Progress Bar */}
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 8, background: "rgba(30, 41, 59, 0.8)", zIndex: 50 }}>
        <div
          style={{
            width: `${progressPct}%`,
            height: "100%",
            background: `linear-gradient(90deg, ${theme.primaryBright}, ${theme.secondaryBright})`,
          }}
        />
      </div>

      {/* Top Broadcast Header + 6-Chapter Pill Strip */}
      <div
        style={{
          position: "absolute",
          top: 26,
          left: 72,
          right: 72,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 20,
          zIndex: 45,
          pointerEvents: "none",
        }}
      >
        {/* Brand + Category */}
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "8px 18px",
              borderRadius: 999,
              background: "rgba(15, 23, 42, 0.94)",
              border: `2px solid ${theme.primaryBright}`,
            }}
          >
            <div style={{ width: 10, height: 10, borderRadius: "50%", background: theme.secondary }} />
            <span style={{ fontFamily: FONTS.display, fontWeight: 800, fontSize: 20, color: COLORS.white, letterSpacing: "0.06em" }}>
              OZ UNPACKED
            </span>
          </div>
          <div
            style={{
              padding: "8px 16px",
              borderRadius: 999,
              background: "rgba(30, 41, 59, 0.88)",
              border: `1.5px solid ${COLORS.borderSlate}`,
              fontFamily: FONTS.display,
              fontWeight: 700,
              fontSize: 17,
              color: theme.secondaryBright,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
            }}
          >
            {category}
          </div>
        </div>

        {/* 6-Chapter Live Progress Pills */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {safeScenes.map((s, i) => {
            const isCurrent = i === activeIdx;
            const isDone = i < activeIdx;
            return (
              <div
                key={i}
                style={{
                  padding: "6px 12px",
                  borderRadius: 999,
                  background: isCurrent
                    ? theme.secondary
                    : isDone
                    ? "rgba(20, 184, 166, 0.22)"
                    : "rgba(15, 23, 42, 0.72)",
                  border: `1.5px solid ${isCurrent ? COLORS.white : isDone ? theme.primaryBright : COLORS.borderSlate}`,
                  fontFamily: FONTS.display,
                  fontWeight: 800,
                  fontSize: 14,
                  color: isCurrent ? COLORS.bgNavy : isDone ? theme.primaryBright : COLORS.muted,
                  whiteSpace: "nowrap",
                }}
              >
                {i + 1}. {s.chapter_label.slice(0, 16)}
              </div>
            );
          })}
          <span style={{ fontFamily: FONTS.display, fontWeight: 700, fontSize: 15, color: COLORS.muted, marginLeft: 8 }}>
            {dateLabel}
          </span>
        </div>
      </div>
    </AbsoluteFill>
  );
};
