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
  /** Optional full-bleed photo/B-roll layer rendered behind midground overlays inside the Virtual Camera. */
  backgroundMedia?: React.ReactNode;
  /** Enables the first-1.5s 9:16 pattern-interrupt hook (elastic zoom-punch, impact micro-shake, accent slash). */
  isOpeningHook?: boolean;
  children: React.ReactNode;
}

/**
 * Responsive Virtual Camera & 3-Layer Depth Parallax Rig (supports BOTH 1920x1080 16:9 and 1080x1920 9:16):
 * - Background (0.2x parallax): animated dot-grid, subtle SVG film grain, drifting wireframe geometry (or hybrid photo/B-roll)
 * - Midground (1.0x): main infographics, maps, charts, props, articulated Sam rig
 * - Foreground (1.25x parallax): floating depth glints & diagonal studio light sweeps
 */
export const CameraStage: React.FC<CameraStageProps> = ({
  palette,
  cameraMove = "zoom_into_data",
  backgroundMedia,
  isOpeningHook = false,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const isVertical = height > width;
  const p = frame / Math.max(1, durationInFrames - 1);

  // Snappier settle for fast 3-6s 9:16 Reel beats
  const settle = spring({
    frame,
    fps,
    config: isVertical
      ? { damping: 15, stiffness: 130, mass: 0.8 }
      : { damping: 18, stiffness: 80, mass: 1.0 },
  });

  // Compute Virtual Camera coordinates (scale, tx, ty, subtle rotate)
  let scale = 1.0;
  let tx = 0;
  let ty = 0;
  let rot = 0;

  switch (cameraMove) {
    case "pan_across": {
      scale = interpolate(p, [0, 0.5, 1], [1.025, 1.052, 1.02]);
      tx = interpolate(p, [0, 1], [isVertical ? 18 : 28, isVertical ? -18 : -28]);
      ty = Math.sin(p * Math.PI) * -6;
      rot = interpolate(p, [0, 1], [0.22, -0.22]);
      break;
    }
    case "pull_back_reveal": {
      scale = interpolate(p, [0, 0.3, 1], [1.072, 1.024, 0.996]);
      tx = interpolate(p, [0, 1], [isVertical ? -8 : -12, isVertical ? 6 : 8]);
      ty = interpolate(p, [0, 1], [-10, 4]);
      rot = interpolate(p, [0, 1], [-0.24, 0.12]);
      break;
    }
    case "map_flyin": {
      scale = interpolate(p, [0, 0.35, 0.85, 1], [1.0, 1.038, 1.058, 1.02]);
      tx = interpolate(p, [0, 0.5, 1], [12, isVertical ? -12 : -18, 4]);
      ty = interpolate(p, [0, 0.5, 1], [10, -14, -4]);
      rot = Math.sin(p * Math.PI * 1.5) * 0.24;
      break;
    }
    case "orbit_focus": {
      scale = 1.015 + Math.sin(p * Math.PI) * 0.032;
      tx = Math.sin(p * Math.PI * 2) * (isVertical ? 10 : 16);
      ty = Math.cos(p * Math.PI * 2) * 8;
      rot = Math.sin(p * Math.PI * 2) * 0.24;
      break;
    }
    case "zoom_into_data":
    default: {
      scale = interpolate(p, [0, 0.72, 1], [0.995, 1.046, 1.022]);
      tx = interpolate(p, [0, 0.72, 1], [6, isVertical ? -10 : -16, -4]);
      ty = interpolate(p, [0, 1], [6, -10]);
      rot = interpolate(p, [0, 1], [-0.15, 0.18]);
      break;
    }
  }

  // First-1.5s (frames 0-45) 9:16 Pattern-Interrupt Hook:
  // Elastic zoom-punch (1.18 -> 1.0), 2-3px headline slam micro-shake, and fast accent slash/flash sweep
  const activeHook = Boolean(isOpeningHook && isVertical);
  const hookPunchSpring = activeHook
    ? spring({
        frame,
        fps,
        config: { damping: 11, stiffness: 215, mass: 0.65 },
      })
    : 1;
  const hookZoomFactor =
    activeHook && frame <= 45 ? 1 + 0.18 * (1 - hookPunchSpring) : 1;
  const hookShakeAmp = activeHook
    ? interpolate(frame, [3, 6, 16], [0, 2.8, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 0;
  const hookShakeX = hookShakeAmp > 0 ? Math.sin(frame * 2.9) * hookShakeAmp : 0;
  const hookShakeY = hookShakeAmp > 0 ? Math.cos(frame * 3.5) * (hookShakeAmp * 0.78) : 0;
  const hookSlashActive = activeHook && frame <= 32;
  const hookSlashX = hookSlashActive
    ? interpolate(frame, [1, 24], [-360, width + 360], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : -500;
  const hookFlashOpacity = hookSlashActive
    ? interpolate(frame, [0, 5, 14, 28], [0.10, 0.24, 0.08, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 0;

  const camScale = (1 + (scale - 1) * settle) * hookZoomFactor;
  const camTx = tx * settle + hookShakeX;
  const camTy = ty * settle + hookShakeY;
  const camRot = rot * settle;

  // 3-layer depth parallax offsets
  const bgTx = camTx * 0.2;
  const bgTy = camTy * 0.2;
  const fgTx = camTx * 1.25;
  const fgTy = camTy * 1.25;

  const dotShiftX = (frame * 0.38) % 48;
  const dotShiftY = (frame * 0.24) % 48;
  const sweepPeriod = isVertical ? 120 : 180;
  const lightSweepX = interpolate(frame % sweepPeriod, [0, sweepPeriod], [-460, width + 460]);

  // Smooth drifting radial lighting sweep coordinates (CSS-only, zero WebGL overhead)
  const orb1X = 18 + Math.sin(frame / 44) * 14 + p * 18;
  const orb1Y = 20 + Math.cos(frame / 52) * 10;
  const orb2X = 82 - Math.cos(frame / 48) * 14 - p * 14;
  const orb2Y = 76 + Math.sin(frame / 40) * 12;
  const radialSweepX = interpolate(frame % (sweepPeriod + 40), [0, sweepPeriod + 40], [-15, 115]);

  // Pre-encoded lightweight 120x120 SVG stipple grain tile (cached once by Chromium -> fast CPU renders)
  const svgGrainDataUri =
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'%3E%3Cg fill='%23ffffff' fill-opacity='0.55'%3E%3Ccircle cx='9' cy='14' r='0.9'/%3E%3Ccircle cx='37' cy='8' r='0.8'/%3E%3Ccircle cx='71' cy='19' r='1.0'/%3E%3Ccircle cx='106' cy='11' r='0.8'/%3E%3Ccircle cx='22' cy='43' r='0.9'/%3E%3Ccircle cx='58' cy='38' r='0.8'/%3E%3Ccircle cx='91' cy='49' r='1.0'/%3E%3Ccircle cx='114' cy='39' r='0.7'/%3E%3Ccircle cx='14' cy='76' r='0.8'/%3E%3Ccircle cx='49' cy='68' r='1.0'/%3E%3Ccircle cx='82' cy='81' r='0.8'/%3E%3Ccircle cx='103' cy='72' r='0.9'/%3E%3Ccircle cx='28' cy='104' r='1.0'/%3E%3Ccircle cx='66' cy='111' r='0.8'/%3E%3Ccircle cx='97' cy='102' r='0.9'/%3E%3C/g%3E%3Cg fill='%230f172a' fill-opacity='0.45'%3E%3Ccircle cx='18' cy='26' r='0.8'/%3E%3Ccircle cx='51' cy='22' r='0.9'/%3E%3Ccircle cx='88' cy='31' r='0.8'/%3E%3Ccircle cx='33' cy='57' r='0.9'/%3E%3Ccircle cx='74' cy='61' r='0.8'/%3E%3Ccircle cx='109' cy='55' r='0.9'/%3E%3Ccircle cx='11' cy='94' r='0.9'/%3E%3Ccircle cx='44' cy='91' r='0.8'/%3E%3Ccircle cx='84' cy='96' r='0.9'/%3E%3C/g%3E%3C/svg%3E\")";

  const shapeStroke = palette.isLight
    ? "rgba(15, 23, 42, 0.075)"
    : "rgba(248, 250, 252, 0.075)";
  const dotColor = palette.isLight
    ? "rgba(15, 23, 42, 0.10)"
    : "rgba(148, 163, 184, 0.15)";

  // Responsive wireframe geometry & foreground particle positions
  const ring1 = { cx: width * 0.87, cy: height * 0.19, r: isVertical ? 165 : 230 };
  const ring2 = { cx: width * 0.12, cy: height * 0.80, r: isVertical ? 140 : 180 };
  const rect1 = { x: width * 0.74, y: height * 0.68, size: isVertical ? 104 : 130 };

  const particles = isVertical
    ? [
        { bx: 88, by: 220, r: 5.5, speed: 0.8, phase: 0 },
        { bx: 940, by: 360, r: 7, speed: 0.95, phase: 1.4 },
        { bx: 540, by: 165, r: 4.5, speed: 0.7, phase: 2.3 },
        { bx: 910, by: 1240, r: 6.5, speed: 0.85, phase: 3.7 },
        { bx: 110, by: 1180, r: 5.5, speed: 0.75, phase: 4.5 },
      ]
    : [
        { bx: 120, by: 190, r: 6, speed: 0.7, phase: 0 },
        { bx: 1810, by: 310, r: 8, speed: 0.9, phase: 1.4 },
        { bx: 960, by: 148, r: 5, speed: 0.6, phase: 2.3 },
        { bx: 1740, by: 860, r: 7, speed: 0.85, phase: 3.7 },
        { bx: 165, by: 840, r: 6, speed: 0.75, phase: 4.5 },
      ];

  return (
    <AbsoluteFill style={{ backgroundColor: palette.bg, overflow: "hidden" }}>
      {/* ==================== LAYER 1: BACKGROUND (0.2x Parallax) ==================== */}
      {backgroundMedia ? (
        <AbsoluteFill
          style={{
            zIndex: 0,
            transform: `translate3d(${(bgTx + hookShakeX * 0.85).toFixed(2)}px, ${(
              bgTy + hookShakeY * 0.85
            ).toFixed(2)}px, 0) scale(${(
              (1.02 + (scale - 1) * settle * 0.45) *
              hookZoomFactor
            ).toFixed(4)})`,
            transformOrigin: "50% 48%",
          }}
        >
          {backgroundMedia}
        </AbsoluteFill>
      ) : (
        <>
          <AbsoluteFill
            style={{
              zIndex: 0,
              transform: `translate3d(${bgTx.toFixed(2)}px, ${bgTy.toFixed(2)}px, 0) scale(${(
                1.04 +
                (camScale - 1) * 0.2
              ).toFixed(4)})`,
              background: palette.isLight
                ? `radial-gradient(circle at ${orb1X.toFixed(1)}% ${orb1Y.toFixed(1)}%, ${palette.accentSoft} 0%, transparent 46%), radial-gradient(circle at ${orb2X.toFixed(1)}% ${orb2Y.toFixed(1)}%, rgba(15, 23, 42, 0.065) 0%, transparent 48%), linear-gradient(180deg, ${STYLE_GUIDE.alabaster} 0%, #E9EEF5 100%)`
                : `radial-gradient(circle at ${orb1X.toFixed(1)}% ${orb1Y.toFixed(1)}%, ${palette.accentSoft} 0%, transparent 48%), radial-gradient(circle at ${orb2X.toFixed(1)}% ${orb2Y.toFixed(1)}%, rgba(245, 158, 11, 0.14) 0%, transparent 48%), linear-gradient(155deg, ${STYLE_GUIDE.navy} 0%, ${STYLE_GUIDE.navyDeep} 100%)`,
            }}
          />

          {/* Subtle Animated Radial Lighting Sweep (2.5D Studio Key Light) */}
          <AbsoluteFill
            style={{
              zIndex: 1,
              pointerEvents: "none",
              background: palette.isLight
                ? `radial-gradient(ellipse 46% 36% at ${radialSweepX.toFixed(1)}% 24%, rgba(255, 255, 255, 0.55) 0%, transparent 72%)`
                : `radial-gradient(ellipse 48% 38% at ${radialSweepX.toFixed(1)}% 22%, ${palette.accentSoft} 0%, rgba(248, 250, 252, 0.04) 42%, transparent 74%)`,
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

          {/* Subtle Drifting Wireframe Geometry (0.2x Parallax) */}
          <AbsoluteFill
            style={{
              zIndex: 2,
              pointerEvents: "none",
              transform: `translate3d(${(bgTx * 1.1).toFixed(2)}px, ${(bgTy * 1.1).toFixed(2)}px, 0)`,
            }}
          >
            <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none">
              <circle
                cx={ring1.cx + Math.sin(frame / 50) * 24}
                cy={ring1.cy + Math.cos(frame / 60) * 18}
                r={ring1.r}
                stroke={shapeStroke}
                strokeWidth="2"
                strokeDasharray="12 10"
              />
              <circle
                cx={ring2.cx + Math.cos(frame / 65) * 22}
                cy={ring2.cy + Math.sin(frame / 55) * 18}
                r={ring2.r}
                stroke={palette.accent}
                strokeOpacity={palette.isLight ? 0.13 : 0.15}
                strokeWidth="2"
              />
              <rect
                x={rect1.x + Math.cos(frame / 75) * 18}
                y={rect1.y + Math.sin(frame / 70) * 16}
                width={rect1.size}
                height={rect1.size}
                rx="22"
                stroke={shapeStroke}
                strokeWidth="2"
                transform={`rotate(${12 + frame * 0.08} ${rect1.x + rect1.size / 2} ${
                  rect1.y + rect1.size / 2
                })`}
              />
            </svg>
          </AbsoluteFill>
        </>
      )}

      {/* ==================== LAYER 2: MIDGROUND (1.0x Virtual Camera) ==================== */}
      <AbsoluteFill
        style={{
          zIndex: 10,
          transform: `translate3d(${camTx.toFixed(2)}px, ${camTy.toFixed(2)}px, 0) scale(${camScale.toFixed(
            4
          )}) rotate(${camRot.toFixed(3)}deg)`,
          transformOrigin: "50% 48%",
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
            top: -140,
            left: lightSweepX,
            width: isVertical ? 260 : 340,
            height: height + 280,
            background:
              palette.isLight && !backgroundMedia
                ? `linear-gradient(90deg, transparent, rgba(255,255,255,0.42), transparent)`
                : `linear-gradient(90deg, transparent, ${palette.accentSoft}, transparent)`,
            transform: "skewX(-20deg)",
            opacity: palette.isLight && !backgroundMedia ? 0.44 : 0.34,
          }}
        />

        {/* Floating Foreground Depth Particles & Glints (1.25x depth speed) */}
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none">
          {particles.map((pt, i) => {
            const x = pt.bx + Math.sin(frame / (26 / pt.speed) + pt.phase) * 22;
            const y = pt.by + Math.cos(frame / (32 / pt.speed) + pt.phase) * 18;
            const pulse = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(frame / 13 + pt.phase));
            return (
              <g key={i} opacity={pulse}>
                <circle cx={x} cy={y} r={pt.r} fill={palette.accent} />
                <circle
                  cx={x}
                  cy={y}
                  r={pt.r * 2.2}
                  stroke={palette.accent}
                  strokeWidth="1.5"
                  strokeOpacity="0.45"
                />
              </g>
            );
          })}
        </svg>
      </AbsoluteFill>

      {/* ==================== LAYER 3.5: SCENE 1 PATTERN-INTERRUPT ACCENT SLASH & FLASH (Frames 0-32) ==================== */}
      {hookSlashActive && (
        <AbsoluteFill style={{ zIndex: 27, pointerEvents: "none", overflow: "hidden" }}>
          {/* Brief radial accent flash bloom (never obscures frame-0 headline legibility) */}
          <AbsoluteFill
            style={{
              background: `radial-gradient(ellipse 72% 46% at 50% 28%, ${palette.accent} 0%, transparent 72%)`,
              opacity: hookFlashOpacity,
            }}
          />
          {/* High-speed diagonal accent slash ribbon */}
          <div
            style={{
              position: "absolute",
              top: -180,
              left: hookSlashX,
              width: 190,
              height: height + 360,
              background: `linear-gradient(90deg, transparent 0%, ${palette.accent} 34%, rgba(255, 255, 255, 0.92) 50%, ${palette.accent} 66%, transparent 100%)`,
              transform: "skewX(-22deg)",
              opacity: interpolate(frame, [1, 6, 20, 26], [0, 0.72, 0.45, 0], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
              }),
            }}
          />
        </AbsoluteFill>
      )}

      {/* ==================== LAYER 4: SOFT BROADCAST VIGNETTE + SVG GRAIN ==================== */}
      <AbsoluteFill
        style={{
          zIndex: 28,
          pointerEvents: "none",
          background:
            palette.isLight && !backgroundMedia
              ? "radial-gradient(ellipse at 50% 48%, transparent 58%, rgba(15, 23, 42, 0.085) 100%)"
              : "radial-gradient(ellipse at 50% 46%, transparent 52%, rgba(7, 13, 27, 0.40) 100%)",
        }}
      />
      <AbsoluteFill
        style={{
          zIndex: 29,
          pointerEvents: "none",
          opacity: palette.isLight && !backgroundMedia ? 0.09 : 0.075,
          backgroundImage: svgGrainDataUri,
          backgroundSize: "120px 120px",
          backgroundRepeat: "repeat",
        }}
      />
    </AbsoluteFill>
  );
};
