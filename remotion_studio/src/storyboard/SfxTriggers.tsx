import React from "react";
import { Audio, Sequence, staticFile, useVideoConfig } from "remotion";
import { SfxFileMap, SfxName, StoryboardScene } from "./types";

/**
 * Resolve an SFX cue name to a relative path under `remotion_studio/public/`,
 * handling aliases (`chime` <-> `coin_chime`, `stamp` <-> `stamp_thud`) and
 * gracefully returning `""` when the asset is absent so Remotion skips it cleanly.
 */
export function resolveSfxPath(
  sfxFiles: SfxFileMap | undefined,
  cue: SfxName | string | undefined
): string {
  if (!sfxFiles || !cue) return "";
  const key = String(cue).trim().toLowerCase();
  switch (key) {
    case "whoosh":
      return sfxFiles.whoosh || "";
    case "pop":
      return sfxFiles.pop || "";
    case "coin_chime":
    case "chime":
      return sfxFiles.coin_chime || sfxFiles.chime || "";
    case "stamp_thud":
    case "stamp":
      return sfxFiles.stamp_thud || sfxFiles.stamp || "";
    case "data_tick":
    case "tick":
      return sfxFiles.data_tick || sfxFiles.pop || "";
    case "ding":
      return sfxFiles.ding || sfxFiles.coin_chime || sfxFiles.chime || "";
    default:
      return sfxFiles.whoosh || "";
  }
}

export interface SfxTriggerProps {
  /** Frame index (relative to the current Sequence/Composition) to trigger the sound. */
  from: number;
  /** Canonical SFX cue key (e.g. "whoosh", "pop", "coin_chime", "stamp_thud", "data_tick", "ding"). */
  cue: SfxName | string;
  /** Map of available SFX paths from props (`sfxFiles`). Missing entries gracefully no-op. */
  sfxFiles?: SfxFileMap;
  /** Gain in [0, 1]; kept subtle so narration stays 100% dominant. */
  volume?: number;
  /** Playback window in frames (default 20). */
  durationInFrames?: number;
}

/**
 * Frame-synced `<Audio>` SFX trigger helper for both scenes and motion modules.
 * Automatically clamps to the active Sequence duration and returns `null` if missing.
 */
export const SfxTrigger: React.FC<SfxTriggerProps> = ({
  from,
  cue,
  sfxFiles,
  volume = 0.16,
  durationInFrames: clipFrames = 20,
}) => {
  const { durationInFrames } = useVideoConfig();
  const sfxPath = resolveSfxPath(sfxFiles, cue);
  if (!sfxPath) return null;

  const startFrame = Math.max(0, Math.round(from));
  const remaining = durationInFrames - startFrame;
  if (remaining < 3) return null;

  const safeDur = Math.max(3, Math.min(Math.round(clipFrames), remaining));
  const safeVol = Math.max(0, Math.min(1, volume));

  return (
    <Sequence from={startFrame} durationInFrames={safeDur} layout="none">
      <Audio src={staticFile(sfxPath)} volume={safeVol} />
    </Sequence>
  );
};

interface SceneTransitionSfxLayerProps {
  scenes: StoryboardScene[];
  sceneStarts: number[];
  transitionFrames: number;
  sfxFiles?: SfxFileMap;
  /** Base volume multiplier for scene/transition hits (default 1.0). */
  gainScale?: number;
}

/**
 * Fires two tightly synced SFX cues across a storyboard TransitionSeries:
 * 1. Transition `whoosh` right at each cut/wipe transition midpoint (`idx > 0`).
 * 2. Scene's own semantic `scene.sfx` cue (`coin_chime`, `stamp_thud`, `pop`, `ding`, `data_tick`)
 *    synced to scene entrance (skipping redundant double-whoosh when `scene.sfx === "whoosh"`).
 */
export const SceneTransitionSfxLayer: React.FC<SceneTransitionSfxLayerProps> = ({
  scenes,
  sceneStarts,
  transitionFrames,
  sfxFiles,
  gainScale = 1.0,
}) => {
  if (!sfxFiles || !scenes || scenes.length === 0) return null;
  const halfTrans = Math.max(1, Math.floor(transitionFrames / 2));

  return (
    <>
      {scenes.map((scene, idx) => {
        const sceneStart = sceneStarts[idx] || 0;
        const rawCue = String(scene.sfx || "whoosh").toLowerCase();
        const isStamp = rawCue === "stamp" || rawCue === "stamp_thud";
        const isWhoosh = rawCue === "whoosh";
        const cueVol = (isStamp ? 0.22 : 0.16) * gainScale;

        return (
          <React.Fragment key={`scene-sfx-group-${idx}`}>
            {/* Synced transition whoosh right across every TransitionSeries boundary */}
            {idx > 0 && (
              <SfxTrigger
                from={Math.max(0, sceneStart - halfTrans)}
                cue="whoosh"
                sfxFiles={sfxFiles}
                volume={0.14 * gainScale}
                durationInFrames={18}
              />
            )}

            {/* Scene semantic SFX cue synced to scene beat entrance */}
            {!(idx > 0 && isWhoosh) && (
              <SfxTrigger
                from={Math.max(0, sceneStart + (idx === 0 ? 1 : 2))}
                cue={rawCue}
                sfxFiles={sfxFiles}
                volume={cueVol}
                durationInFrames={22}
              />
            )}
          </React.Fragment>
        );
      })}
    </>
  );
};
