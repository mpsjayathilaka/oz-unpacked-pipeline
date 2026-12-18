import React from "react";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { ScenePalette, STYLE_GUIDE } from "../storyboard/types";

export type CameraMovePreset =
  | "zoom_into_data"
  | "pan_across"
  | "pull_back_reveal"
  | "map_flyin"
  | "orbit_focus";

interface CameraStageProps {
  palette: ScenePalette;
  cameraMove?: CameraMovePreset | string;
  children: React.ReactNode;
}

/**
 * Virtual Camera & 3-Layer Depth Parallax Rig for 1920x1080 Widescreen Scenes:
 * - Background (0.2x parallax): animated dot-grid, subtle SVG film grain, drifting geometric shapes
 * - Midground (1.0x): main infographics, charts, maps, articulated Sam rig
 * - Foreground (1.25x parallax): subtle floating particles, gold glints, soft diagonal light sweeps
 */
export const CameraStage: React.FC<CameraStageProps> = ({
  palette,
  cameraMove = "zoom_into_data",
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const p = frame / Math.max(1, durationInFrames - 1);

  const settle = spring({
    frame,
    fps,
    config: { damping: 18, stiffness: 80, mass: 1.0 },
  });

  // Compute smooth Virtual Camera rig coordinates (scale, tx, ty, subtle rotate)
  let scale = 1.0;
  let tx = 0;
  let ty = 0;
  let rot = 0;

  switch (cameraMove) {
    case "pan_across": {
      scale = interpolate(p, [0, 0.5, 1], [1.03, 1.055, 1.02]);
      tx = interpolate(p, [0, 1], [28, -28]);
      ty = Math.sin(p * Math.PI) * -6;
      rot = interpolate(p, [0, 1], [0.22, -0.22]);
      break;
    }
    case "pull_back_reveal": {
      scale = interpolate(p, [0, 0.28, 1], [1.075, 1.025, 0.995]);
      tx = interpolate(p, [0, 1], [-12, 8]);
      ty = interpolate(p, [0, 1], [-10, 4]);
      rot = interpolate(p, [0, 1], [-0.25, 0.12]);
      break;
    }
    case "map_flyin": {
      scale = interpolate(p, [0, 0.35, 0.85, 1], [1.0, 1.04, 1.06, 1.02]);
      tx = interpolate(p, [0, 0.5, 1], [16, -18, 6]);
      ty = interpolate(p, [0, 0.5, 1], [10, -14, -4]);
      rot = Math.sin(p * Math.PI * 1.5) * 0.25;
      break;
    }
    case "orbit_focus": {
      scale = 1.015 + Math.sin(p * Math.PI) * 0.032;
      tx = Math.sin(p * Math.PI * 2) * 16;
      ty = Math.cos(p * Math.PI * 2) * 8;
      rot = Math.sin(p * Math.PI * 2) * 0.25;
      break;
    }
    case "zoom_into_data":
    default: {
      scale = interpolate(p, [0, 0.72, 1], [0.995, 1.048, 1.025]);
      tx = interpolate(p, [0, 0.72, 1], [8, -16, -6]);
      ty = interpolate(p, [0, 1], [6, -10]);
      rot = interpolate(p, [0, 1], [-0.15, 0.2]);
      break;
    }
  }

  // Smooth entry settle damping so frame 0 transitions cleanly
  const camScale = 1 + (scale - 1) * settle;
  const camTx = tx * settle;
  const camTy = ty * settle;
  const camRot = rot * settle;

  // Parallax multipliers
  const bgTx = camTx * 0.2;
  const bgTy = camTy * 0.2;
  const fgTx = camTx * 1.25;
  const fgTy = camTy * 1.25;

  // Background drifting coordinates
  const dotShiftX = (frame * 0.35) % 48;
  const dotShiftY = (frame * 0.22) % 48;
  const lightSweepX = interpolate(frame % 180, [0, 180], [-520, 2440]);

  const shapeStroke = palette.isLight
    ? "rgba(15, 23, 42, 0.075)"
    : "rgba(248, 250, 252, 0.07)";
  const dotColor = palette.isLight
    ? "rgba(15, 23, 42, 0.10)"
    : "rgba(148, 163, 184, 0.15)";

  return (
    <AbsoluteFill style={{ backgroundColor: palette.bg, overflow: "hidden" }}>
      {/* ==================== LAYER 1: BACKGROUND (0.2x Parallax) ==================== */}
      <AbsoluteFill
        style={{
          zIndex: 0,
          transform: `translate3d(${bgTx.toFixed(2)}px, ${bgTy.toFixed(2)}px, 0) scale(${(
            1.04 +
            (camScale - 1) * 0.2
          ).toFixed(4)})`,
          background: palette.isLight
            ? `radial-gradient(circle at 84% 16%, ${palette.accentSoft} 0%, transparent 46%), radial-gradient(circle at 12% 84%, rgba(15, 23, 42, 0.06) 0%, transparent 48%), linear-gradient(180deg, ${STYLE_GUIDE.alabaster} 0%, #E9EEF5 100%)`
            : `radial-gradient(circle at 18% 18%, ${palette.accentSoft} 0%, transparent 46%), radial-gradient(circle at 84% 82%, rgba(245, 158, 11, 0.13) 0%, transparent 48%), linear-gradient(155deg, ${STYLE_GUIDE.navy} 0%, ${STYLE_GUIDE.navyDeep} 100%)`,
        }}
      />

      {/* Animated Architectural Dot-Grid (0.2x Parallax) */}
      <AbsoluteFill
        style={{
          zIndex: 1,
          transform: `translate3d(${bgTx.toFixed(2)}px, ${bgTy.toFixed(2)}px, 0)`,
          backgroundImage: `radial-gradient(${dotColor} 1.6px, transparent 1.6px)`,
          backgroundSize: "48px 48px",
          backgroundPosition: `${dotShiftX.toFixed(1)}px ${dotShiftY.toFixed(1)}px`,
        }}
      />

      {/* Subtle Drifting Geometric Shapes + Editorial Film Grain (0.2x Parallax) */}
      <AbsoluteFill
        style={{
          zIndex: 2,
          pointerEvents: "none",
          transform: `translate3d(${(bgTx * 1.1).toFixed(2)}px, ${(bgTy * 1.1).toFixed(2)}px, 0)`,
        }}
      >
        <svg width="1920" height="1080" viewBox="0 0 1920 1080" fill="none">
          <defs>
            <filter id="oz-grain">
              <feTurbulence
                type="fractalNoise"
                baseFrequency="0.85"
                numOctaves="2"
                stitchTiles="stitch"
              />
              <feColorMatrix type="saturate" values="0" />
            </filter>
          </defs>
          {/* Drifting giant geometric wireframe rings & editorial crosses */}
          <circle
            cx={1680 + Math.sin(frame / 55) * 28}
            cy={210 + Math.cos(frame / 65) * 20}
            r={230}
            stroke={shapeStroke}
            strokeWidth="2"
            strokeDasharray="12 10"
          />
          <circle
            cx={220 + Math.cos(frame / 70) * 26}
            cy={890 + Math.sin(frame / 60) * 22}
            r={180}
            stroke={palette.accent}
            strokeOpacity={palette.isLight ? 0.13 : 0.15}
            strokeWidth="2"
          />
          <rect
            x={1450 + Math.cos(frame / 80) * 22}
            y={740 + Math.sin(frame / 75) * 18}
            width="130"
            height="130"
            rx="24"
            stroke={shapeStroke}
            strokeWidth="2"
            transform={`rotate(${12 + frame * 0.08} 1515 805)`}
          />
          {/* Subtle fine grain film overlay */}
          <rect
            width="1920"
            height="1080"
            filter="url(#oz-grain)"
            opacity={palette.isLight ? 0.025 : 0.035}
          />
        </svg>
      </AbsoluteFill>

      {/* ==================== LAYER 2: MIDGROUND (1.0x Virtual Camera) ==================== */}
      <AbsoluteFill
        style={{
          zIndex: 10,
          transform: `translate3d(${camTx.toFixed(2)}px, ${camTy.toFixed(2)}px, 0) scale(${camScale.toFixed(
            4
          )}) rotate(${camRot.toFixed(3)}deg)`,
          transformOrigin: "50% 50%",
        }}
      >
        {children}
      </AbsoluteFill>

      {/* ==================== LAYER 3: FOREGROUND (1.25x Parallax) ==================== */}
      <AbsoluteFill
        style={{
          zIndex: 25,
          pointerEvents: "none",
          transform: `translate3d(${fgTx.toFixed(2)}px, ${fgTy.toFixed(2)}px, 0)`,
        }}
      >
        {/* Subtle Diagonal Studio Light Sweep */}
        <div
          style={{
            position: "absolute",
            top: -120,
            left: lightSweepX,
            width: 340,
            height: 1320,
            background: palette.isLight
              ? `linear-gradient(90deg, transparent, rgba(255,255,255,0.42), transparent)`
              : `linear-gradient(90deg, transparent, ${palette.accentSoft}, transparent)`,
            transform: "skewX(-20deg)",
            opacity: palette.isLight ? 0.45 : 0.35,
          }}
        />

        {/* Floating Foreground Depth Particles & Glints (1.25x depth speed) */}
        <svg width="1920" height="1080" viewBox="0 0 1920 1080" fill="none">
          {[
            { bx: 120, by: 190, r: 6, speed: 0.7, phase: 0 },
            { bx: 1810, by: 310, r: 8, speed: 0.9, phase: 1.4 },
            { bx: 960, by: 148, r: 5, speed: 0.6, phase: 2.3 },
            { bx: 1740, by: 860, r: 7, speed: 0.85, phase: 3.7 },
            { bx: 165, by: 840, r: 6, speed: 0.75, phase: 4.5 },
          ].map((pt, i) => {
            const x = pt.bx + Math.sin(frame / (28 / pt.speed) + pt.phase) * 26;
            const y = pt.by + Math.cos(frame / (34 / pt.speed) + pt.phase) * 20;
            const pulse = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(frame / 14 + pt.phase));
            return (
              <g key={i} opacity={pulse}>
                <circle cx={x} cy={y} r={pt.r} fill={palette.accent} />
                <circle
                  cx={x}
                  cy={y}
                  r={pt.r * 2.3}
                  stroke={palette.accent}
                  strokeWidth="1.5"
                  strokeOpacity="0.45"
                />
              </g>
            );
          })}
        </svg>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
