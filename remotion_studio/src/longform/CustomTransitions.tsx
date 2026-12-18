import React from "react";
import { AbsoluteFill, interpolate } from "remotion";
import type {
  TransitionPresentation,
  TransitionPresentationComponentProps,
} from "@remotion/transitions";
import type { TransitionKind } from "../storyboard/types";

type EmptyProps = Record<string, never>;

/** 1. Circular Iris Reveal: incoming scene blooms radially from center (0% -> 150%). */
const CircularIrisComponent: React.FC<
  TransitionPresentationComponentProps<EmptyProps>
> = ({ children, presentationDirection, presentationProgress }) => {
  if (presentationDirection === "exiting") {
    const scale = interpolate(presentationProgress, [0, 1], [1, 1.06]);
    return (
      <AbsoluteFill style={{ transform: `scale(${scale.toFixed(4)})` }}>
        {children}
      </AbsoluteFill>
    );
  }
  const radius = interpolate(presentationProgress, [0, 1], [0, 125]);
  return (
    <AbsoluteFill
      style={{
        clipPath: `circle(${radius.toFixed(2)}% at 50% 50%)`,
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

export const circularIris = (): TransitionPresentation<EmptyProps> => ({
  component: CircularIrisComponent,
  props: {},
});

/** 2. Diagonal Slash Wipe: sharp editorial diagonal polygon sweeping left-to-right. */
const DiagonalSlashComponent: React.FC<
  TransitionPresentationComponentProps<EmptyProps>
> = ({ children, presentationDirection, presentationProgress }) => {
  if (presentationDirection === "exiting") {
    const tx = interpolate(presentationProgress, [0, 1], [0, -60]);
    return (
      <AbsoluteFill style={{ transform: `translate3d(${tx.toFixed(1)}px, 0, 0)` }}>
        {children}
      </AbsoluteFill>
    );
  }
  const edge = interpolate(presentationProgress, [0, 1], [-22, 125]);
  const topX = edge + 18;
  const botX = edge - 18;
  return (
    <AbsoluteFill
      style={{
        clipPath: `polygon(-20% 0%, ${topX.toFixed(1)}% 0%, ${botX.toFixed(1)}% 100%, -20% 100%)`,
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

export const diagonalSlash = (): TransitionPresentation<EmptyProps> => ({
  component: DiagonalSlashComponent,
  props: {},
});

/** 3. Morph Wipe: rounded editorial portal expanding smoothly from bottom-right/center. */
const MorphWipeComponent: React.FC<
  TransitionPresentationComponentProps<EmptyProps>
> = ({ children, presentationDirection, presentationProgress }) => {
  if (presentationDirection === "exiting") {
    const s = interpolate(presentationProgress, [0, 1], [1, 0.94]);
    return (
      <AbsoluteFill style={{ transform: `scale(${s.toFixed(4)})` }}>
        {children}
      </AbsoluteFill>
    );
  }
  const insetY = interpolate(presentationProgress, [0, 1], [48, 0]);
  const insetX = interpolate(presentationProgress, [0, 1], [38, 0]);
  const radius = interpolate(presentationProgress, [0, 0.85, 1], [240, 48, 0]);
  return (
    <AbsoluteFill
      style={{
        clipPath: `inset(${insetY.toFixed(1)}% ${insetX.toFixed(1)}% ${insetY.toFixed(
          1
        )}% ${insetX.toFixed(1)}% round ${radius.toFixed(0)}px)`,
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

export const morphWipe = (): TransitionPresentation<EmptyProps> => ({
  component: MorphWipeComponent,
  props: {},
});

/** 4. Camera Whip-Pan: high-energy horizontal whip-pan with motion-stretch blur feel. */
const WhipPanComponent: React.FC<
  TransitionPresentationComponentProps<EmptyProps>
> = ({ children, presentationDirection, presentationProgress }) => {
  const peakBlur = Math.sin(presentationProgress * Math.PI);
  const scaleX = 1 + peakBlur * 0.12;
  const blurPx = peakBlur * 6;

  if (presentationDirection === "exiting") {
    const tx = interpolate(presentationProgress, [0, 1], [0, -100]);
    return (
      <AbsoluteFill
        style={{
          transform: `translate3d(${tx.toFixed(2)}%, 0, 0) scaleX(${scaleX.toFixed(3)})`,
          filter: blurPx > 0.4 ? `blur(${blurPx.toFixed(1)}px)` : undefined,
        }}
      >
        {children}
      </AbsoluteFill>
    );
  }
  const tx = interpolate(presentationProgress, [0, 1], [100, 0]);
  return (
    <AbsoluteFill
      style={{
        transform: `translate3d(${tx.toFixed(2)}%, 0, 0) scaleX(${scaleX.toFixed(3)})`,
        filter: blurPx > 0.4 ? `blur(${blurPx.toFixed(1)}px)` : undefined,
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

export const whipPan = (): TransitionPresentation<EmptyProps> => ({
  component: WhipPanComponent,
  props: {},
});

/** 5. Zoom-Through: cinematic zoom punch through outgoing scene into incoming scene. */
const ZoomThroughComponent: React.FC<
  TransitionPresentationComponentProps<EmptyProps>
> = ({ children, presentationDirection, presentationProgress }) => {
  if (presentationDirection === "exiting") {
    const scale = interpolate(presentationProgress, [0, 1], [1, 1.38]);
    const opacity = interpolate(presentationProgress, [0, 0.7, 1], [1, 0.45, 0]);
    return (
      <AbsoluteFill
        style={{
          transform: `scale(${scale.toFixed(4)})`,
          opacity,
        }}
      >
        {children}
      </AbsoluteFill>
    );
  }
  const scale = interpolate(presentationProgress, [0, 1], [0.76, 1.0]);
  const opacity = interpolate(presentationProgress, [0, 0.35, 1], [0, 0.9, 1]);
  return (
    <AbsoluteFill
      style={{
        transform: `scale(${scale.toFixed(4)})`,
        opacity,
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

export const zoomThrough = (): TransitionPresentation<EmptyProps> => ({
  component: ZoomThroughComponent,
  props: {},
});

const ORDERED_TRANSITIONS: TransitionKind[] = [
  "diagonal_slash",
  "circular_iris",
  "whip_pan",
  "morph_wipe",
  "zoom_through",
];

export function resolveTransitionPresentation(
  requested: string | undefined,
  sceneIndex: number
): TransitionPresentation<EmptyProps> {
  const clean = String(requested || "").trim().toLowerCase() as TransitionKind;
  const pick: TransitionKind = ORDERED_TRANSITIONS.includes(clean)
    ? clean
    : ORDERED_TRANSITIONS[(sceneIndex - 1) % ORDERED_TRANSITIONS.length];

  switch (pick) {
    case "circular_iris":
      return circularIris();
    case "morph_wipe":
      return morphWipe();
    case "whip_pan":
      return whipPan();
    case "zoom_through":
      return zoomThrough();
    case "diagonal_slash":
    default:
      return diagonalSlash();
  }
}
